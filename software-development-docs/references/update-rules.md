# Update Rules

Update development documentation when a change affects the documented contract.

## Update PRD when

- product scope changes;
- user-visible behavior changes;
- a requirement is added, removed, or redefined;
- a non-functional requirement changes.

## Update TECH_SPEC when

- architectural boundaries change;
- module ownership changes materially;
- a significant dependency is added or removed;
- data flow or state ownership changes;
- deployment/runtime shape changes;
- a known limitation becomes invalid or a new material limitation appears.

## Update ACCEPTANCE when

- requirement behavior changes;
- verification method changes;
- new edge cases become part of the product contract.

## Update conditional docs when

Their corresponding contracts change.

## Do not churn docs for

- pure refactors with no contract or architecture impact;
- formatting-only changes;
- local variable renames;
- test refactors that preserve the same verification intent.
