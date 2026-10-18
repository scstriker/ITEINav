# Document Selection

Use the smallest document set that preserves product intent, architecture, and verifiability.

## Always create

### PRD.md
Create for every non-trivial product or feature set.

### TECH_SPEC.md
Create for every non-trivial repository. Brownfield projects must document existing architecture before proposed architecture.

### ACCEPTANCE.md
Create whenever the project has product requirements. Each `FR-*` should map to one or more `AC-*` items.

## Create only when triggered

### DATA_MODEL.md
Create when at least one of the following is true:

- multiple persistent stores exist;
- schema relationships are non-trivial;
- migrations are operationally significant;
- ETL or synchronization pipelines exist;
- event-sourced or append-only data is used;
- search/vector indexes carry application semantics;
- data ownership is unclear without a dedicated model document.

### API.md
Create when the project exposes stable contracts to another process, service, plugin, CLI client, SDK, or external consumer.

### SECURITY.md
Create when meaningful trust boundaries exist, including authentication, authorization, secrets, payments, PII, untrusted file handling, remote execution, filesystem access, plugins, agent tools, or privileged operations.

### ADRs
Create only for consequential technical decisions with meaningful alternatives or long-term consequences.

## Do not create here

Do not create project schedules, Gantt charts, sprint plans, weekly reports, monthly reports, timesheets, sign-off sheets, training records, implementation task lists, or user manuals as part of this skill.
