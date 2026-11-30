# Declarative migrations

Migrations that operate on `.scrumrun/` (or the project root) live in this folder as Markdown files named `<from>-to-<to>.md`. Each file is executed by `lib/migrate/run.js` — no imperative script needed.

## File shape

```markdown
# Human-readable title

## Steps

​```yaml steps
- op: <op_name>
  <op-specific args...>
- op: <op_name>
  ...
​```

## Verify

​```yaml verify
- op: assert_hash
  file: some/relative/path
  sha256: <hex>
​```

## Rollback

​```yaml rollback
- op: rename_path
  from: .backup/foo
  to: foo
​```
```

Blocks must be fenced with `​```yaml steps`, `​```yaml verify`, `​```yaml rollback`. `steps` and `verify` are required; `rollback` is optional.

## Supported ops

| op | Purpose | Required args | Optional args |
|---|---|---|---|
| `create_backup` | Copy a file into a backup directory before mutating. | `file` | `backup_dir` (default `.backup`) |
| `rename_path` | Rename/move a file or directory. | `from`, `to` | `if_missing: skip` |
| `bump_schema` | Bump a numeric field in `method.json` (`schemas.<field>`). | `field`, `to` | `file` (default `method.json`), `from` (asserted equality) |
| `move_frontmatter_field` | Rename a YAML frontmatter key in a Markdown file. | `file`, `from`, `to` | `if_missing: skip` |
| `assert_hash` | Fail if the file SHA-256 does not match. | `file`, `sha256` | — |

All paths must be relative and inside the project root. Absolute paths and paths escaping the root are rejected.

## Runner

```js
const { runMigration, listMigrations, parseMigration } = require("scrumrun/lib/migrate/run");

runMigration(projectRoot, "migrations/1.x-to-2.0.md", { dryRun: true });
runMigration(projectRoot, "migrations/1.x-to-2.0.md");
```

Return shape:

- `{ status: "dry-run", planned_steps, planned_verify, planned_rollback }` — no writes performed.
- `{ status: "applied", steps: [...], journal: [...] }` — all steps + verify succeeded.
- `{ status: "failed", steps: [...], error, journal }` — halted; the journal lists what was applied so `rollback` can restore.
