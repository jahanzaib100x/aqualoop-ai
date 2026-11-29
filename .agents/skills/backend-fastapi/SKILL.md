---
name: backend-fastapi
description: >-
  Guides FastAPI backend, authentication, deterministic domain logic, and OpenAPI contract
  implementation for AquaLoop AI. Use when building or modifying backend routes, Pydantic models,
  JWKS/device auth, forecasting/planning/supplier services, or exporting OpenAPI and mock fixtures.
---

# AquaLoop Backend & FastAPI Skill

## Contracts to Read First
- `docs/API_CONTRACT.md` (routes, enums, error envelope, RBAC matrix, caching)
- `docs/ARCHITECTURE.md` (Supavisor pooling, auth, env config)
- `docs/AGENT_POLICY.md` (§1 deterministic `Decimal` forecasting, planning, supplier, procurement rules)
- `docs/DATABASE_SCHEMA.md` (§5.2 transaction boundaries)

## Implementation Procedure
1. **Scope & Ownership**: Backend (`backend/`) and deterministic domain modules (`forecasting`, `planning`, `suppliers`) are owned by Jahanzaib. Prefer minimal Smart V1 vertical slices without extra frameworks or queues.
2. **Database Connection & Tenant Context**:
   - Configure `psycopg` (v3) `ConnectionPool` on `DATABASE_URL` (`aqualoop_app`) with `prepare_threshold=None` and `autocommit=False`.
   - For `/api/v1/sites/{site_id}/...`, verify Supabase JWT via `SUPABASE_JWKS_URL`, set ONLY `SET LOCAL app.current_user_id`, verify `memberships(site_id, user_id)` and required role, and ONLY THEN set `SET LOCAL app.current_site_id`.
   - Always roll back uncommitted state and clear transaction-local context on request teardown.
3. **Device Auth & Caching**:
   - Authenticate `/api/v1/devices/{device_id}/...` exclusively via `X-Device-Secret` verified with constant-time HMAC-SHA256 (`DEVICE_SECRET_PEPPER`). Never use `Authorization: Bearer` for devices.
   - Apply `Cache-Control: no-store, max-age=0` and `Pragma: no-cache` on device command/credential responses and authenticated site endpoints.
4. **Numeric & Sensor Hygiene**:
   - Use `decimal.Decimal` (`ROUND_HALF_UP`) internally; serialize API numeric fields as finite **JSON numbers** (never quoted numeric strings, never `NaN`/`Infinity`).
   - Enforce `request_payload_hash` comparison on all idempotent routes (`200` on exact replay, `409` on mismatch).
   - Never display an older valid reading as `current_liters` when `tanks.sensor_health IN ('invalid', 'disconnected')` supersedes it (`current_liters: null`, `stale: true`).
   - Keep `POST /simulation/events` blocked (`403`) on `real` sites; keep site bootstrap and pump commissioning restricted to `app.cli`.
5. **Early Frontend Handoff**: Export `docs/openapi.v1.json` from FastAPI and update explicitly tagged `synthetic_fixture: true` fixtures in `docs/fixtures/` whenever schemas change (with joint approval).

## Verification
- Run unit, security, serialization, and API integration tests via `.\.venv\Scripts\pytest.exe` (or `.\.venv\Scripts\python.exe -m pytest`).
- Report exact commands, pass/fail output, changed files, and unresolved blockers. Do not commit, push, or merge without human approval.
