# AquaLoop AI — Shared Workspace Coding Rules

Read the relevant approved contracts in `docs/` (`PRODUCT_SCOPE.md`, `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_CONTRACT.md`, `AGENT_POLICY.md`, `HARDWARE_SPEC.md`, `ACCEPTANCE_TESTS.md`, `DEVELOPMENT_PLAN.md`) and `DESIGN.md` before making changes. Inspect the repository first, propose a concise plan with changed files, and wait for human approval before implementation.

## Ownership & Scope Boundaries
- **Jahanzaib**: Backend (`FastAPI`, deterministic forecasting/planning/suppliers, Google ADK agent), PostgreSQL schema/migrations, ESP32 firmware, Cloud Run deployment, OpenAPI & synthetic mock fixture exports.
- **Abdul Moiz**: Stitch design freeze, React/TypeScript/Vite PWA frontend (all 8 screens), isolated simulator UI, Capacitor Android APK (Circular V2 if time).
- Do not change approved product scope, release boundaries (`Smart V1` vs `Circular V2`), or frozen API/schema contracts without explicit joint approval.

## Non-Negotiable Engineering Guardrails
- **Minimalism**: Prefer minimal working vertical slices (Smart V1 first). Avoid unnecessary dependencies, microservices, queues, or architecture changes. Lock dependency versions only after local compatibility checks.
- **Credentials**: Never read, print, hardcode, log, or commit actual secrets (`.env`, API keys, DB passwords, JWTs, `firmware/secrets.h`). Use `.env.example` placeholders only.
- **Honesty**: Never fabricate test results, compatibility claims, telemetry, or AI tool calls.
- **Hardware Safety**: Never bypass independent local ESP32 pump safety, physical fault latches, or Circular V2 hardware commissioning. Do not invent GPIO pins, relay polarity, electrical ratings, or calibration curves.
- **Environment Isolation**: Never mix `real` and `simulation` sites, devices, readings, or commands.
- **Verification & Git**: Run relevant tests after every implementation task and report exact commands, outputs, changed files, and unresolved blockers. Never commit, push, or merge without human approval.

## Workspace Customizations
- Rules: `.agents/rules/`
- Skills: `.agents/skills/` (`backend-fastapi`, `postgres-migrations-security`, `adk-agent-tools`, `esp32-firmware-safety`, `frontend-api-integration`, `testing-and-release-gates`)
