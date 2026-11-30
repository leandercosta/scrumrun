"use strict";

const { addPlanArtifact, amendPlanArtifact } = require("../runtime/orchestrator");
const { createMemory } = require("../memory/service");

const REGISTRY = Object.freeze({
  "plan.task.add": {
    describe: "Create a Task (optionally as backlog or fix).",
    handler: (projectRoot, payload) => {
      requireString(payload, "title");
      return addPlanArtifact(projectRoot, "task", payload.title, {
        type: payload.type || null,
        status: payload.status || null
      });
    }
  },
  "plan.feature.add": {
    describe: "Create a Feature.",
    handler: (projectRoot, payload) => {
      requireString(payload, "title");
      return addPlanArtifact(projectRoot, "feature", payload.title, {});
    }
  },
  "plan.sprint.add": {
    describe: "Create a Sprint.",
    handler: (projectRoot, payload) => {
      requireString(payload, "title");
      return addPlanArtifact(projectRoot, "sprint", payload.title, {});
    }
  },
  "plan.task.amend": {
    describe: "Amend an existing Task's title/sections/type/feature/sprint.",
    handler: (projectRoot, payload) => {
      requireString(payload, "id");
      return amendPlanArtifact(projectRoot, "task", payload.id, payload);
    }
  },
  "knowledge.fact.add": {
    describe: "Create a Knowledge (K-NNN) candidate.",
    handler: (projectRoot, payload) => {
      requireString(payload, "title");
      return createMemory(projectRoot, "knowledge", payload);
    }
  },
  "knowledge.decision.add": {
    describe: "Create a Decision (DEC-NNN) candidate.",
    handler: (projectRoot, payload) => {
      requireString(payload, "title");
      return createMemory(projectRoot, "decision", payload);
    }
  },
  "knowledge.insight.propose": {
    describe: "Propose an Insight (INS-NNN) candidate.",
    handler: (projectRoot, payload) => {
      requireString(payload, "title");
      return createMemory(projectRoot, "insight", payload);
    }
  }
});

function requireString(payload, field) {
  if (!payload || typeof payload[field] !== "string" || !payload[field].trim()) {
    throw new Error(`payload.${field} must be a non-empty string`);
  }
}

function listActions() {
  return Object.entries(REGISTRY).map(([name, { describe }]) => ({ name, describe }));
}

function executeAction(name, projectRoot, payload) {
  const entry = REGISTRY[name];
  if (!entry) {
    const known = Object.keys(REGISTRY).sort().join(", ");
    throw new Error(`Unknown action "${name}". Known actions: ${known}`);
  }
  const normalizedPayload = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
  return entry.handler(projectRoot, normalizedPayload);
}

module.exports = { REGISTRY, executeAction, listActions };
