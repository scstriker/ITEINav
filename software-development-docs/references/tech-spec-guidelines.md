# Technical Specification Guidelines

`TECH_SPEC.md` explains how the system is structured now and, when needed, how it is intended to change.

## Required sections

- system overview;
- existing architecture;
- proposed architecture, if a change is planned;
- module/component responsibilities;
- major data flows;
- state ownership;
- interfaces and integration points;
- persistence summary;
- error handling;
- external dependencies;
- observability;
- deployment/runtime shape;
- technical constraints;
- known limitations.

## Brownfield rule

Do not jump directly to target architecture. Reconstruct the current system from repository evidence first.

## Evidence

Prefer concrete repository references such as module paths, configuration files, schema locations, migrations, test suites, and service boundaries.

## Avoid duplication

If technology-stack rules are defined elsewhere, reference them rather than rewriting them.

If `DATA_MODEL.md`, `API.md`, or `SECURITY.md` exists, summarize and link to those files instead of copying them wholesale.
