# Project Rules - {{PROJECT_NAME}}

This is the owner-editable operating map for this project. Read it after
`guardrails.md` and before planning or executing a Task. It explains where
things belong and how this project is validated; it does not weaken or replace
Guardrails.

Keep it short, factual, and scoped. Remove the examples once the project map is
known.

## Directory map

- `src/` — application source. Replace with the actual module boundaries.
- `tests/` — automated verification. Record the relevant command below.
- `docs/` — human-facing documentation and contracts.

## Sources of truth

- Project configuration: `package.json` and documented environment examples.
- Architecture decisions: `.scrumrun/memory/decisions/`.
- Reusable project facts: `.scrumrun/memory/knowledge/`.

## Validation

- Run the project-defined test/build command when the Task, a Guardrail, or the changed area requires it.

## Scoped rules

### PR-001 - Keep domain boundaries explicit

Applies to: `src/**`
Enforcement: guide
Rule: Place changes in the owning module; do not duplicate business rules across delivery layers.

### PR-002 - Keep generated output disposable

Applies to: `.scrumrun/state.md`, `.scrumrun/map.md`, `.scrumrun/.cache/**`
Enforcement: required
Rule: Do not manually edit generated projections; rebuild them from canonical Markdown when needed.
