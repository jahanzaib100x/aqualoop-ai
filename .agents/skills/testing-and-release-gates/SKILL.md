---
name: testing-and-release-gates
description: >-
  Guides automated testing, security verification, Smart V1 and Circular V2 release gate checks,
  and Git PR workflow for AquaLoop AI. Use when writing or executing test suites, validating
  acceptance scenarios, preparing release tags, or reporting verification evidence.
---

# AquaLoop Testing, Verification & Release Management Skill

## Contracts to Read First
- `docs/ACCEPTANCE_TESTS.md` (automated test suites, Gate A Smart V1, Gate B Circular V2, 12 scenarios)
- `docs/DEVELOPMENT_PLAN.md` (Gates 0–5, team ownership, Git workflow)
- `AGENTS.md` (shared rules and approval gates)

## Verification Procedure
1. **Run Targeted Tests After Every Change**:
   - Backend unit/domain/security/DB/agent tests: `.\.venv\Scripts\python.exe -m pytest <target>`
   - Frontend typecheck/build/tests: `npm run build` / `npm test` (inside `frontend/` once scaffolded)
   - Never fabricate test passes, coverage, SDK compatibility, telemetry, or AI calls.
2. **Enforce Release Boundaries**:
   - **Smart V1 (`v1.0-smart`)**: Must pass all 10 Gate A criteria (real ESP32 telemetry, offline wet-probe cutoff + NVS latch across reboot, supervised bench pump test, real Gemini ADK shortage procurement draft + autonomous `START` denied, manager approval recorded, resident `403` & bad-auth `401`, stale/invalid sensor handling, simulator `403` isolation, idempotency/dedupe + `409` mismatch, Cloud Run HTTPS + PWA `NetworkOnly` verification).
   - **Circular V2 (`v2.0-circular`)**: Strictly gated behind Smart V1 + `app.cli commission-pump` physical commissioning + all 6 Gate B criteria (3 calibrated isolated tanks, physical clean-water transfer through filter, local source-low/destination-full/leak stops, post-physical-completion + settlement `verify_operation`, 4-way capped non-potable substitution, all 12 acceptance scenarios with recorded evidence).
3. **Report Exact Evidence**:
   - Every completion report must list: (a) changed files, (b) exact commands executed, (c) observed outputs/pass-fail counts, and (d) unresolved blockers or limitations.
4. **Git & Release Hygiene**:
   - Follow `feat/<task>` branching, inspect `git status` and `git diff`, stage specific files only (never `.env`, keys, or `firmware/secrets.h`), open PR for teammate review, and never force push.
   - **Never commit, push, tag, or merge without explicit human approval.**
