---
name: software-development-docs
description: Create and maintain compact, agent-readable software development documentation for AI-assisted coding projects. Keeps PRD, technical specification, acceptance criteria, conditional design documents, and ADRs aligned with the repository without taking over technology selection, visual design, implementation planning, Git workflow, TDD execution, or user-manual writing.
---

# Software Development Docs

Use this skill when a software project needs development documentation that coding agents can read, update, and use as a stable source of truth.

The skill is intentionally narrow. It owns software development documentation only.

## Scope

This skill manages:

- `docs/PRD.md`
- `docs/TECH_SPEC.md`
- `docs/ACCEPTANCE.md`
- `docs/DATA_MODEL.md` when justified
- `docs/API.md` when justified
- `docs/SECURITY.md` when justified
- `docs/decisions/ADR-xxx.md` for significant technical decisions

This skill does **not** own:

- technology-stack selection
- design-system or visual-style rules
- Git strategy or branching workflow
- implementation task planning
- goal decomposition
- TDD execution
- coding conventions already defined elsewhere
- user manuals or training manuals
- project-management reports, schedules, timesheets, weekly reports, monthly reports, or approval forms

If the repository already contains conventions for any of those areas, follow them and do not duplicate them here.

## Core model

Treat the documentation set as three required layers:

1. `PRD.md` — intended product behavior and scope.
2. `TECH_SPEC.md` — current and target technical structure.
3. `ACCEPTANCE.md` — observable conditions that prove requirements are satisfied.

Conditional documents are created only when the project complexity justifies them.

The basic traceability chain is:

`FR/NFR -> AC -> implementation -> automated or manual verification`

## Operating procedure

### 1. Inspect before writing

Before creating or updating development documents:

- inspect the repository structure;
- read `README`, `AGENTS.md`, project instructions, existing docs, configuration, schemas, tests, and relevant source files;
- identify whether the project is greenfield or brownfield;
- identify existing technology-stack and design-system conventions without redefining them;
- identify externally observable behavior from code and tests.

Do not write architectural claims that contradict the repository.

### 2. Establish sources of truth

Use these precedence rules:

- source code and migrations are authoritative for what the current implementation actually does;
- `PRD.md` is authoritative for intended product behavior;
- `TECH_SPEC.md` explains current architecture and approved target architecture;
- `ACCEPTANCE.md` defines how requirement satisfaction is demonstrated;
- ADRs explain durable technical decisions and their rationale.

When implementation and documentation disagree, explicitly surface the mismatch. Do not silently rewrite history.

### 3. Maintain the three required documents

Every non-trivial software project should have:

- `docs/PRD.md`
- `docs/TECH_SPEC.md`
- `docs/ACCEPTANCE.md`

Use the templates in `assets/` when creating them.

### 4. Create conditional documents only when justified

Create `DATA_MODEL.md` when persistence or data relationships are complex enough that a dedicated document reduces ambiguity. Typical triggers include multiple data stores, non-trivial schemas, migrations, ETL, event sourcing, search indexes, vector stores, or cross-system synchronization.

Create `API.md` when the project exposes a meaningful interface surface such as REST, GraphQL, RPC, WebSocket, CLI contracts, plugin APIs, SDKs, MCP tools, or other stable integration boundaries.

Create `SECURITY.md` when the project includes authentication, authorization, credentials, secrets, personally identifiable information, payments, remote execution, filesystem access, untrusted input, plugin/tool execution, or other meaningful trust boundaries.

Do not create empty or ceremonial conditional documents.

### 5. Use stable IDs

Use stable identifiers:

- functional requirements: `FR-001`, `FR-002`, ...
- non-functional requirements: `NFR-001`, `NFR-002`, ...
- acceptance criteria: `AC-001`, `AC-002`, ...
- ADRs: `ADR-001`, `ADR-002`, ...

Do not renumber existing IDs merely to make them sequential.

Every functional requirement must map to at least one acceptance criterion.

Every acceptance criterion should state how it is verified.

### 6. Separate specification from execution planning

Do not create implementation-task backlogs, sprint plans, work breakdown structures, or agent execution plans inside this skill.

Documentation may mention affected modules, dependencies, or migration constraints, but task ordering belongs to the project's existing `plan` / `goal` workflow.

### 7. Prefer externally observable acceptance criteria

Acceptance criteria should describe behavior that can be observed or measured.

Prefer Given / When / Then or equivalent explicit conditions.

An acceptance criterion should identify one of:

- automated test path or command;
- manual verification procedure;
- measurable threshold;
- inspection target.

A successful build or passing linter is not sufficient evidence that a product requirement is complete.

### 8. Keep TECH_SPEC grounded in the repository

For brownfield systems, `TECH_SPEC.md` must include an `Existing Architecture` section before proposed changes.

Describe:

- system boundaries;
- modules and responsibilities;
- major data flows;
- state ownership;
- external dependencies;
- persistence;
- error handling;
- observability;
- deployment shape;
- known constraints and limitations.

Do not restate technology-selection documents unless needed to explain an architectural dependency.

### 9. Record important decisions as ADRs

Create an ADR only when a decision is durable, consequential, or likely to be questioned later.

Good ADR subjects include:

- storage-engine choice;
- framework boundary;
- sync versus async processing model;
- deployment topology;
- compatibility strategy;
- security boundary;
- migration approach;
- deliberate refusal to adopt an apparently obvious dependency.

Do not create ADRs for routine implementation details.

### 10. Update documents when behavior or architecture changes

Update documentation when a code change alters:

- user-visible behavior;
- functional scope;
- acceptance criteria;
- public or integration interfaces;
- data model;
- security boundary;
- deployment architecture;
- significant technical decisions.

Avoid documentation churn for internal refactors that preserve all documented contracts.

## Document selection

Read `references/document-selection.md` when deciding which files to create.

Read the corresponding guideline before creating or materially restructuring a document:

- `references/prd-guidelines.md`
- `references/tech-spec-guidelines.md`
- `references/acceptance-guidelines.md`
- `references/data-model-guidelines.md`
- `references/api-guidelines.md`
- `references/security-guidelines.md`
- `references/adr-guidelines.md`
- `references/traceability.md`
- `references/update-rules.md`

## Validation

When Python is available, `scripts/validate_docs.py` can perform a lightweight structural check of the documentation set.

Run from repository root:

`python path/to/software-development-docs/scripts/validate_docs.py .`

The validator checks for required documents, stable requirement IDs, acceptance mappings, and conditional-document signals. Treat validator output as a documentation-quality aid, not as proof that the software is correct.

## Output quality

Development documents should be:

- concise enough for repeated agent loading;
- explicit enough to constrain implementation;
- grounded in repository reality;
- free of project-management bureaucracy;
- stable under iterative development;
- easy to diff in Git;
- written in Markdown unless the repository explicitly requires another format.
