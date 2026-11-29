---
trigger: model_decision
description: Apply when implementing or reviewing frontend PWA/Capacitor code, mock fixtures, OpenAPI integration, test suites, or Smart V1 / Circular V2 release gates.
---
# Frontend Integration & Release Gate Invariants

Reference contracts before editing: `DESIGN.md`, `docs/PRODUCT_SCOPE.md`, `docs/API_CONTRACT.md`, `docs/ACCEPTANCE_TESTS.md`, `docs/DEVELOPMENT_PLAN.md`.

- **Contract & Fixtures**: Bind TypeScript types to frozen `docs/openapi.v1.json`. Mark all files in `docs/fixtures/` with `synthetic_fixture: true` and explicit notice. Preserve all 8 screens and desktop/mobile layouts.
- **Deployment Base URLs**: Use relative `/api/v1` for same-origin web PWA and local Vite proxy; Capacitor Android builds must configure an absolute deployed HTTPS `VITE_API_BASE_URL`.
- **PWA Service Worker**: Enforce `NetworkOnly` (zero Cache Storage / precaching) for `/api/*`, Supabase Auth (`/auth/v1/*`), and authenticated requests; set `navigateFallbackDenylist: [/^\/api\//]`.
- **Honest Provenance**: Always display data source (`sensor`/`manual`/`simulated`), `stale`, `sensor_health`, `locked`, fictional supplier label, explicit demo scale, and PKT timestamps. Render `null` readings as unavailable, never `0 L`.
- **Release Discipline**: Complete Smart V1 (`v1.0-smart`) vertical slice and tests before Circular V2 (`v2.0-circular`). Record exact commands, outputs, and limitations; never commit, push, or merge without human approval.
