---
name: frontend-api-integration
description: >-
  Guides frontend React/TypeScript/Vite PWA, Capacitor Android build config, synthetic mock
  fixtures, and API contract integration for AquaLoop AI. Use when building or reviewing frontend/,
  docs/fixtures/, OpenAPI TypeScript types, or simulator UI integration.
---

# AquaLoop Frontend & API Contract Consistency Skill

## Contracts to Read First
- `DESIGN.md` (desktop `AquaLoop Control`, mobile `AquaLoop Home`, visual & provenance rules)
- `docs/PRODUCT_SCOPE.md` (all 8 screens, Smart V1 vs Circular V2 features, exclusions)
- `docs/API_CONTRACT.md` (endpoints, JSON number types, `Cache-Control: no-store`, synthetic fixtures)
- `docs/ARCHITECTURE.md` (same-origin web vs Capacitor HTTPS base URL, PWA Service Worker security)

## Implementation Procedure
1. **Ownership & Contract Discipline**: Frontend (`frontend/`) and simulator UI are owned by Abdul Moiz; OpenAPI and backend contracts are owned by Jahanzaib. Do not silently diverge from `docs/openapi.v1.json` or `docs/API_CONTRACT.md` — propose contract changes for joint approval.
2. **Synthetic Fixtures & Mock Mode**:
   - Consume `docs/openapi.v1.json` for TypeScript types and `docs/fixtures/*.json` for offline/parallel development.
   - Keep all mock fixtures explicitly tagged `"synthetic_fixture": true` and clearly badged in UI; never mix synthetic or `simulation` state with `real` sites.
3. **API Base URL & Auth Security**:
   - Use relative `VITE_API_BASE_URL=/api/v1` for local Vite proxy and Cloud Run single-origin web PWA.
   - Require an explicit absolute deployed HTTPS `VITE_API_BASE_URL` for Capacitor Android builds.
   - Use only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in frontend code — never place `SUPABASE_SECRET_KEY`, `GOOGLE_API_KEY`, or DB credentials in Vite env vars.
4. **PWA Service Worker Non-Caching Rule**:
   - Configure Workbox/Vite PWA service worker as `NetworkOnly` for `/api/*`, Supabase Auth (`/auth/v1/*`), and requests carrying `Authorization` or `X-Device-Secret` headers, with `navigateFallbackDenylist: [/^\/api\//]`. Authenticated API responses and credentials must never enter Cache Storage.
5. **Honest Data Provenance Across All 8 Screens**:
   - Preserve all 8 screens (`Overview`, `Water network`, `Supply & tankers`, `AI operations`, `Incidents`, `Circular recovery`, `Reports`, `Settings`).
   - Display timestamps in PKT (`Asia/Karachi`), units in liters/PKR (JSON numbers), and explicit badges for `sensor`/`manual`/`simulated`, `stale`, `sensor_health`, `locked`, fictional suppliers (`is_fictional`), and `demo_scale_label`. Render `null` readings as unavailable, never `0 L`. Respect resident read-only UI (hide manager-only mutations/audit diagnostics).

## Verification
- Verify TypeScript typecheck/build (`npm run build`), confirm Service Worker config excludes `/api/*` and `/auth/v1/*`, verify Capacitor config uses absolute HTTPS base URL, and test against both synthetic fixtures and live FastAPI `/api/v1`.
- Report exact commands, outputs, and blockers; do not commit or push without human approval.
