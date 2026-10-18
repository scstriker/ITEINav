# Acceptance Guidelines

`ACCEPTANCE.md` defines observable evidence that product requirements are satisfied.

## Format

Each criterion should include:

- stable ID (`AC-*`);
- linked requirement (`FR-*` or, when appropriate, `NFR-*`);
- preconditions / Given;
- action / When;
- expected result / Then;
- verification method;
- optional test path or command;
- status when the project tracks execution state here.

## Verification modes

Use one of:

- automated test;
- manual verification;
- measurable threshold;
- inspection against an explicit artifact.

## Quality bar

Acceptance criteria should test externally meaningful behavior.

Avoid criteria that merely state:

- project builds;
- lint passes;
- function exists;
- class was added.

Those can support implementation quality but do not prove product behavior.

## Traceability

Every `FR-*` should map to at least one `AC-*`.

One acceptance criterion may support more than one requirement when the behavior genuinely overlaps, but do not over-compress unrelated behaviors into a single criterion.
