"use strict";

// Deliberately small YAML subset for Guardrail declarations. It accepts the
// mapping + string-list shape documented in SPEC.md without pulling a parser
// into every client installation. JSON is valid YAML, but this keeps authored
// Markdown pleasant to read and rejects unsupported YAML instead of guessing.

const ACTIONS = new Set(["block", "warn"]);
const SEVERITIES = new Set(["low", "medium", "high", "critical"]);

function unquote(value) {
  const text = String(value || "").trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    try { return text.startsWith('"') ? JSON.parse(text) : text.slice(1, -1).replace(/''/g, "'"); } catch { return text; }
  }
  return text;
}

function yamlError(id, message) {
  return `SR-E-153 ${id}: ${message}`;
}

function parseInlineList(value) {
  const text = String(value || "").trim();
  if (!text.startsWith("[") || !text.endsWith("]")) return null;
  const inner = text.slice(1, -1).trim();
  return inner ? inner.split(",").map((item) => unquote(item)).filter(Boolean) : [];
}

function parseEnforcementYaml(source, id = "GR-???") {
  const lines = String(source || "").replace(/\r/g, "").split("\n");
  const value = { match: { paths: [], diff: [], symbols: [] }, evidence: [] };
  let section = null;
  let sawMatch = false;
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    if (!raw.trim() || /^\s*#/.test(raw)) continue;
    const top = raw.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (top) {
      const [, key, rawValue] = top;
      const inline = parseInlineList(rawValue);
      if (key === "match") {
        if (rawValue.trim()) throw new Error(yamlError(id, "match must contain paths, diff, and/or symbols."));
        section = "match";
        sawMatch = true;
      } else if (key === "evidence") {
        if (inline) value.evidence = inline;
        else if (rawValue.trim()) value.evidence = [unquote(rawValue)];
        else section = "evidence";
      } else if (["on_violation", "severity"].includes(key)) {
        if (!rawValue.trim()) throw new Error(yamlError(id, `${key} requires a scalar value.`));
        value[key] = unquote(rawValue);
        section = null;
      } else {
        throw new Error(yamlError(id, `unsupported enforcement field: ${key}`));
      }
      continue;
    }
    const nested = raw.match(/^  ([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (nested && (section === "match" || /^match\./.test(section || ""))) {
      const [, key, rawValue] = nested;
      if (!Object.hasOwn(value.match, key)) throw new Error(yamlError(id, `match.${key} is not supported.`));
      const inline = parseInlineList(rawValue);
      if (inline) value.match[key] = inline;
      else if (rawValue.trim()) value.match[key] = [unquote(rawValue)];
      else section = `match.${key}`;
      continue;
    }
    const list = raw.match(/^\s{2,}-\s+(.+)$/);
    if (list && (section === "evidence" || /^match\.(paths|diff|symbols)$/.test(section || ""))) {
      const target = section === "evidence" ? value.evidence : value.match[section.slice("match.".length)];
      target.push(unquote(list[1]));
      continue;
    }
    throw new Error(yamlError(id, `malformed YAML line ${index + 1}.`));
  }
  if (!sawMatch) throw new Error(yamlError(id, "enforcement requires a match mapping."));
  if (!value.on_violation || !ACTIONS.has(value.on_violation)) throw new Error(yamlError(id, "on_violation must be block or warn."));
  if (!value.severity) value.severity = "high";
  if (!SEVERITIES.has(value.severity)) throw new Error(yamlError(id, "severity must be low, medium, high, or critical."));
  if (!value.match.paths.length && !value.match.diff.length && !value.match.symbols.length) throw new Error(yamlError(id, "match requires paths, diff, or symbols."));
  return value;
}

function enforcementBlock(markdown, id) {
  const source = String(markdown || "");
  const named = source.match(/```ya?ml\s+enforcement\s*\n([\s\S]*?)```/i);
  const nested = source.match(/```ya?ml\s*\n\s*enforcement:\s*\n([\s\S]*?)```/i);
  const body = named ? named[1] : nested ? nested[1].split("\n").map((line) => line.replace(/^  /, "")).join("\n") : null;
  if (body === null) return { value: null, errors: [] };
  try { return { value: parseEnforcementYaml(body, id), errors: [] }; }
  catch (error) { return { value: null, errors: [error.message] }; }
}

function regex(value) {
  const source = String(value || "").trim();
  const slash = source.match(/^\/(.*)\/([gimsuy]*)$/);
  try { return slash ? new RegExp(slash[1], slash[2].replace("g", "")) : new RegExp(source); }
  catch { return null; }
}

function globRegex(pattern) {
  let out = "^";
  const source = String(pattern || "").replace(/\\/g, "/");
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === "*") {
      if (source[index + 1] === "*") {
        if (source[index + 2] === "/") { out += "(?:.*/)?"; index += 2; }
        else { out += ".*"; index++; }
      }
      else out += "[^/]*";
    } else if (character === "?") out += "[^/]";
    else out += character.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
  }
  return new RegExp(`${out}$`);
}

function matchPath(pattern, candidate) {
  const text = String(candidate || "").replace(/\\/g, "/");
  const rule = String(pattern || "").trim();
  if (!rule) return false;
  if (rule.startsWith("regex:")) { const expression = regex(rule.slice(6)); return Boolean(expression && expression.test(text)); }
  if (/^\/.+\/[gimsuy]*$/.test(rule)) { const expression = regex(rule); return Boolean(expression && expression.test(text)); }
  if (rule.startsWith("ext:")) return text.endsWith(rule.slice(4));
  if (rule.startsWith(".")) return text.endsWith(rule);
  return globRegex(rule.replace(/^glob:/, "")).test(text);
}

function matchDiff(pattern, diff) {
  const rule = String(pattern || "").trim();
  const expression = regex(rule.startsWith("regex:") ? rule.slice(6) : rule);
  return expression ? expression.test(String(diff || "")) : String(diff || "").includes(rule);
}

function symbols(changeSet) {
  return (changeSet.symbols || []).map((item) => typeof item === "string" ? item : item && (item.name || item.symbol)).filter(Boolean);
}

function effectiveAction(rule, config = {}) {
  // Configuration may only make a rule stricter; explicit policy always wins.
  return rule.on_violation === "block" || config.on_violation === "block" ? "block" : "warn";
}

function evaluate(rules, changeSet = {}, options = {}) {
  const paths = [...new Set([...(changeSet.paths || []), ...(changeSet.files || [])])];
  const diff = changeSet.diff || "";
  const knownSymbols = symbols(changeSet);
  const result = { passed: [], blocked: [], warnings: [] };
  for (const rule of rules || []) {
    if (!rule || !rule.enforcement_rule) continue;
    const matcher = rule.enforcement_rule.match;
    const matchedPaths = paths.filter((item) => matcher.paths.some((pattern) => matchPath(pattern, item)));
    const matchedDiff = matcher.diff.filter((pattern) => matchDiff(pattern, diff));
    const matchedSymbols = matcher.symbols.filter((pattern) => knownSymbols.some((item) => matchPath(pattern, item) || item === pattern));
    const evidence = [...matchedPaths, ...matchedDiff, ...matchedSymbols];
    if (!evidence.length) {
      result.passed.push({ guardrail: rule.id, severity: rule.enforcement_rule.severity, evidence: rule.enforcement_rule.evidence || [] });
      continue;
    }
    const finding = {
      guardrail: rule.id,
      severity: rule.enforcement_rule.severity,
      code: "DECLARATIVE_GUARDRAIL_MATCH",
      message: `${rule.id} matched declarative enforcement.`,
      evidence: [...new Set(evidence)],
      declared_evidence: rule.enforcement_rule.evidence || []
    };
    if (effectiveAction(rule.enforcement_rule, options.config) === "block") result.blocked.push(finding);
    else result.warnings.push(finding);
  }
  return result;
}

module.exports = { ACTIONS, SEVERITIES, enforcementBlock, evaluate, parseEnforcementYaml };
