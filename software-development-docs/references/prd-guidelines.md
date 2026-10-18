# PRD Guidelines

`PRD.md` defines intended product behavior and scope.

## Required content

- context and problem statement;
- goals;
- non-goals;
- users and actors;
- usage scenarios;
- functional requirements (`FR-*`);
- non-functional requirements (`NFR-*`);
- constraints and assumptions;
- edge cases when product-relevant;
- open questions.

## Requirement writing

A functional requirement should state externally meaningful behavior rather than implementation details.

Good:

`FR-012: The user can retry a failed import without reselecting the source file.`

Weak:

`FR-012: Add a retry button component using React state.`

## Non-goals

Non-goals are mandatory for features with tempting adjacent scope. They protect the coding agent from opportunistic expansion.

## Acceptance linkage

Each `FR-*` must list one or more `AC-*` identifiers or point to the corresponding section in `ACCEPTANCE.md`.

Do not duplicate full test procedures inside the PRD.

## Unknowns

Do not invent stakeholder intent. Mark unresolved decisions under `Open Questions` with enough context for later resolution.
