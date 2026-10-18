# Security Guidelines

Create `SECURITY.md` when the project has meaningful trust boundaries.

Cover only project-relevant topics:

- trust boundaries;
- authentication;
- authorization;
- secret storage;
- credential flow;
- untrusted input handling;
- file upload/download boundaries;
- filesystem access;
- remote execution;
- plugin/tool permissions;
- PII or sensitive-data handling;
- encryption requirements;
- logging redaction;
- auditability;
- abuse and misuse controls;
- security-sensitive failure modes.

Do not turn this file into a generic security checklist. Tie each item to the actual repository and threat surface.
