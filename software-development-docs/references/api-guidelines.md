# API Guidelines

Create `API.md` when the repository exposes stable integration contracts.

For each interface describe, as applicable:

- name and purpose;
- transport/protocol;
- authentication and authorization expectations;
- request/input contract;
- response/output contract;
- error semantics;
- idempotency;
- side effects;
- versioning/compatibility;
- rate or size limits;
- examples only when they clarify ambiguous behavior.

For HTTP APIs, organize by endpoint or resource.
For CLI contracts, organize by command and exit behavior.
For MCP/tool APIs, organize by tool name, input schema, output schema, side effects, and permission boundary.
