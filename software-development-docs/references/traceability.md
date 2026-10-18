# Traceability

The minimum traceability chain is:

`FR/NFR -> AC -> verification`

Implementation and tests may reference these IDs directly.

## Rules

- every `FR-*` must map to at least one `AC-*`;
- every `AC-*` must identify a verification method;
- IDs remain stable after creation;
- removed requirements should be marked deprecated/removed rather than silently renumbered when history matters;
- acceptance criteria should reference requirement IDs explicitly;
- tests may include requirement IDs in names, comments, metadata, or nearby documentation when that improves maintainability.

## Example

`PRD.md`

`FR-007: Failed imports can be retried without selecting the source again.`

`ACCEPTANCE.md`

`AC-013 -> FR-007`

Given an import failed after the source was accepted,
when the user selects Retry,
then the same source is reused and a new import attempt starts.

Verification: automated integration test.
