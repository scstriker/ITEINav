#!/usr/bin/env python3
"""Lightweight validator for software-development-docs project files.

Usage:
    python validate_docs.py [repo_root]

No third-party dependencies required.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

REQ_RE = re.compile(r"\b(FR|NFR)-(\d{3,})\b")
AC_RE = re.compile(r"\bAC-(\d{3,})\b")


def read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return path.read_text(encoding="utf-8-sig")


def ids(pattern: re.Pattern[str], text: str, prefix_group: bool = False) -> set[str]:
    found = set()
    for m in pattern.finditer(text):
        if prefix_group:
            found.add(f"{m.group(1)}-{m.group(2)}")
        else:
            found.add(f"AC-{m.group(1)}")
    return found


def main() -> int:
    root = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    docs = root / "docs"
    required = [docs / "PRD.md", docs / "TECH_SPEC.md", docs / "ACCEPTANCE.md"]

    errors: list[str] = []
    warnings: list[str] = []

    for path in required:
        if not path.exists():
            errors.append(f"missing required document: {path.relative_to(root)}")

    if errors:
        print("ERRORS")
        for e in errors:
            print(f"- {e}")
        return 1

    prd = read(docs / "PRD.md")
    acceptance = read(docs / "ACCEPTANCE.md")
    tech = read(docs / "TECH_SPEC.md")

    reqs = ids(REQ_RE, prd, prefix_group=True)
    acs_in_prd = ids(AC_RE, prd)
    acs = ids(AC_RE, acceptance)

    frs = sorted(r for r in reqs if r.startswith("FR-"))
    for fr in frs:
        if fr not in acceptance:
            errors.append(f"{fr} is defined in PRD.md but not referenced in ACCEPTANCE.md")

    for ac in sorted(acs_in_prd):
        if ac not in acs:
            errors.append(f"{ac} is referenced in PRD.md but missing from ACCEPTANCE.md")

    if "Existing Architecture" not in tech:
        warnings.append("TECH_SPEC.md does not contain an 'Existing Architecture' heading")

    # Conditional-document signals. These are deliberately heuristic.
    combined = (prd + "\n" + tech).lower()
    if any(k in combined for k in ["authentication", "authorization", "credential", "secret", "pii", "payment", "remote execution"]):
        if not (docs / "SECURITY.md").exists():
            warnings.append("security-sensitive terms detected; consider docs/SECURITY.md")

    if any(k in combined for k in ["rest api", "graphql", "websocket", "rpc", "mcp", "sdk", "public api"]):
        if not (docs / "API.md").exists():
            warnings.append("API/interface terms detected; consider docs/API.md")

    if any(k in combined for k in ["migration", "postgres", "mysql", "mongodb", "sqlite", "vector db", "event sourcing", "etl"]):
        if not (docs / "DATA_MODEL.md").exists():
            warnings.append("data-model complexity terms detected; consider docs/DATA_MODEL.md")

    if not reqs:
        warnings.append("no FR-* or NFR-* identifiers found in PRD.md")
    if not acs:
        warnings.append("no AC-* identifiers found in ACCEPTANCE.md")

    if errors:
        print("ERRORS")
        for e in errors:
            print(f"- {e}")

    if warnings:
        print("WARNINGS")
        for w in warnings:
            print(f"- {w}")

    if not errors and not warnings:
        print("OK: documentation structure and basic traceability checks passed")

    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
