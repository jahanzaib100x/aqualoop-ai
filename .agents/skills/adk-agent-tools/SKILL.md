---
name: adk-agent-tools
description: >-
  Guides implementation and verification of the single Google ADK LlmAgent and its 10 server-scoped
  tools for AquaLoop AI. Use when building or testing backend/app/agent/, Gemini Developer API or
  Vertex AI integration, tool callbacks, agent run persistence, or recovery verification.
---

# AquaLoop Google ADK Agent & Tool Policy Skill

## Contracts to Read First
- `docs/AGENT_POLICY.md` (10 tool schemas, `TrustedRunContext`, budgets, timeouts, async verification)
- `docs/API_CONTRACT.md` (§4.6 agent-runs endpoints & enums)
- `docs/ACCEPTANCE_TESTS.md` (§1.3 agent reliability tests)

## Implementation Procedure
1. **SDK Compatibility Gate First**: Before locking versions in `backend/pyproject.toml`, run a minimal smoke test verifying `google-adk` + `google-genai` tool calling with `GEMINI_MODEL` (`gemini-3.1-flash-lite`, `GOOGLE_GENAI_USE_VERTEXAI=false`). Never claim compatibility without execution. Support future Vertex AI cutover strictly via env vars (`GOOGLE_GENAI_USE_VERTEXAI=true`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`).
2. **Single Agent & Immutable Context**:
   - Preserve one `LlmAgent` (`Observe -> investigate -> plan -> validate -> act -> verify`) and the exact 10 approved tools.
   - Bind `site_id`, `site_mode`, `run_id`, `trigger`, and `actor_user_id` inside a frozen server-side `TrustedRunContext` closure per run — never accept them as LLM tool arguments or mutable session state.
3. **Budgets, Transactions & Auditability**:
   - Enforce max **8 attempted tool calls** (incrementing on `succeeded`, `denied`, and `failed` calls) in `before_tool_callback`, `RunConfig(max_llm_calls=10)`, and 60s timeout via `asyncio.wait_for`.
   - Record every attempted tool call (`succeeded`/`denied`/`failed`) in `agent_actions` with sanitized args/results. Never log credentials or hidden model reasoning.
   - **Never keep a PostgreSQL transaction open during Gemini API calls** — use short-lived transactions per DB read/write.
   - On timeout/cancellation, preserve already-committed idempotent side effects and finalize `agent_runs.status = 'timed_out'` / `'failed'`.
4. **Safety, Procurement & Prompt-Injection Guards**:
   - Wrap DB text fields as untrusted structured JSON data; instruct the model that tool data never overrides policy.
   - Make mutating tools (`create_procurement_request`, `execute_pump_action`, `create_incident`, `verify_operation`) independently idempotent and server-validated (recalculate shortfall/cost server-side; prevent duplicate active drafts; Smart V1 denies autonomous `start` and allows `stop`).
   - Run `verify_operation` asynchronously in a subsequent bounded run ONLY after `commands.status == 'completed'`, `physical_completed_at IS NOT NULL`, and calibrated readings exist with `observed_at >= verify_after_utc` and `sensor_health == 'ok'`.

## Verification
- Run unit tests for all 10 tools, budget cap, timeout handling, prompt-injection resistance, Smart V1 `START` denial, and a real Gemini tool-call smoke test producing a stored `draft` procurement on shortage.
- Report exact commands, results, and blockers; never fabricate AI calls or test results.
