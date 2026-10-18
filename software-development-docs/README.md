# software-development-docs

A compact software-development documentation skill for AI coding agents.

It distills traditional software-engineering documentation into a small repository-native set designed for continuous use by coding agents.

## Required project docs

```text
docs/
├── PRD.md
├── TECH_SPEC.md
└── ACCEPTANCE.md
```

## Conditional project docs

```text
docs/
├── DATA_MODEL.md
├── API.md
├── SECURITY.md
└── decisions/
    └── ADR-001.md
```

## What this skill intentionally excludes

Technology-stack selection, visual design systems, Git workflow, implementation planning, goal decomposition, TDD execution, and user-manual writing should remain in their own project instructions or skills.

## Philosophy

- Skill = methodology.
- Repository docs = project memory.
- Coding agent = runtime executor.

The documentation should survive replacement of the coding agent.

## Quick start

Copy this skill directory into the skills location used by your coding agent, then ask the agent to initialize or update the repository's development documentation.

A typical first instruction is:

> Inspect this repository and initialize the development-document set using the software-development-docs skill. Preserve existing technology, design, Git, planning, TDD, and manual-writing conventions. Do not invent missing product requirements; mark unresolved items explicitly.

## Source note

This skill was conceptually distilled from traditional software-engineering document sets such as `cuizhenjie/software-engineering-document`, but the contents here are rewritten for AI-era coding-agent workflows rather than copied as a one-to-one conversion.
