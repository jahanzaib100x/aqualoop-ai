---
trigger: always_on
---
# AquaLoop Core Guardrails

Follow these non-negotiable rules on every task in this repository:

1. **Contracts First**: Read the relevant files in `docs/` (`PRODUCT_SCOPE.md`, `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_CONTRACT.md`, `AGENT_POLICY.md`, `HARDWARE_SPEC.md`, `ACCEPTANCE_TESTS.md`, `DEVELOPMENT_PLAN.md`) before proposing or writing code.
2. **Respect Ownership**: Jahanzaib owns `backend/` (including forecasting, planning, suppliers, ADK agent), `db/`, `firmware/`, and Cloud Run deployment. Abdul Moiz owns `frontend/` (Stitch design, PWA, simulator UI, Android APK).
3. **Zero Secret Exposure**: Never inspect, print, log, or commit `.env`, `firmware/secrets.h`, JWTs, API keys, or DB passwords.
4. **Zero Fabrication**: Never claim test passes, SDK compatibility, telemetry, or AI tool calls without executing them and reporting exact commands and outputs.
5. **Hardware Safety Is Inviolable**: Never bypass ESP32 local safety cutoffs, NVS fault latches, `STOP` barriers, or Circular V2 commissioning requirements.
6. **Strict Environment Separation**: Never mix `real` and `simulation` sites, devices, readings, or pump commands.
7. **Keep It Minimal**: Deliver working Smart V1 slices without unnecessary dependencies, queues, or architecture redesigns.
8. **Verify & Wait for Approval**: Run relevant tests after implementation tasks, report exact commands/results/blockers, and never commit, push, or merge without explicit human approval.
