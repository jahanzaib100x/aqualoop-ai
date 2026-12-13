# AquaLoop AI — Closed-Loop Greywater Recovery & Civic Water Intelligence Platform

> **Built by Team Xinity Labs · Islamabad, Pakistan**  
> Autonomous IoT + Google ADK Agentic Water Operations, Closed-Loop Greywater Recovery, and Urban Aquifer Relief

[![FastAPI](https://img.shields.io/badge/Backend-FastAPI%20%2B%20Python%203.12-009688?logo=fastapi&logoColor=white)](./backend)
[![React + Vite PWA](https://img.shields.io/badge/Frontend-React%2019%20%2B%20TypeScript%20%2B%20Vite%20PWA-3178C6?logo=react&logoColor=white)](./frontend)
[![Google ADK](https://img.shields.io/badge/AI%20Agent-Google%20ADK%20%2B%20Gemini%203.1%20Flash--Lite-4285F4?logo=google&logoColor=white)](./backend/app/agent)
[![ESP32 Hardware](https://img.shields.io/badge/Edge%20Hardware-ESP32%20FreeRTOS%20%2B%20Dual--Zone%20Safety-E7352C?logo=espressif&logoColor=white)](./firmware/aqualoop_esp32)

---

## 1. Hero & Overview

**AquaLoop AI** is an end-to-end cyber-physical water intelligence and closed-loop greywater recovery platform engineered by **Team Xinity Labs** in Islamabad, Pakistan. It combines a physically isolated **3-tank, 2-pump ESP32 hardware prototype** with a **Google ADK autonomous operations agent**, **hands-free Gemini Voice Assistant**, **live SCADA web telemetry**, and **civic aquifer & sewerage relief analytics**.

### The Problem: Urban Water Crisis in Islamabad & Pakistan
Major Pakistani cities—including Islamabad, Rawalpindi, Karachi, and Lahore—face a compounding triple crisis:
- **Severe Urban Water Scarcity & Unreliable Municipal Supply**: Households, hostels, and campuses endure multi-day supply gaps and rely on expensive private diesel water tankers (`PKR 4,000–8,000+` per bowser).
- **Rapid Groundwater / Aquifer Depletion**: Unmetered borewell extraction continues to drop the Potohar / Islamabad water table year after year, straining WASA and municipal supply infrastructure.
- **Municipal Sewerage Overload**: Up to 50–70% of domestic water usage exits buildings as lightly used greywater (sinks, showers, ablution) directly into overloaded storm and sewerage drains, even while potable water is wasted on flushing, cooling, and landscaping.

### Core Platform Capabilities
- **Closed-Loop 3-Tank / 2-Pump Greywater Recovery (`800 mL` Benchtop Working Capacity)**: Physically segregates potable **Freshwater** from the **Greywater → Multi-Stage Filtration → Recycled Non-Potable** loop, enforced by independent local ESP32 FreeRTOS safety interlocks and NVS fault latching.
- **Permanent Live SCADA Hardware Telemetry Schematic**: Real-time hydraulic control strip rendering vertical glass-style tank gauges, ultrasonic headroom markers, animated dual-pump conduits, inline multi-stage filtration state, non-potable reuse output, and live side-wall leak alerting.
- **Google ADK AI Operations & Anomaly Detection**: Single autonomous `LlmAgent` executing bounded, audited tool chains across `leak`, `recovery_opportunity`, `verify_recovery`, `low_reserve`, `supply_delay`, and `scheduled_check` triggers—never bypassing local hardware safety locks or placing external orders automatically.
- **Hands-Free Gemini Voice Assistant with RBAC Enforcement**: Push-to-talk / tap-to-talk audio assistant (`FloatingVoiceAssistant`) backed by `/api/voice-assistant` that queries live telemetry, navigates screens, and executes RBAC-protected manager procurement approvals persisted in PostgreSQL with Row-Level Security (`FORCE RLS`).
- **WASA Aquifer & Sewerage Impact Meter + Digital Civic Water Pledge**: Translates recovered liters into WHO basic water equivalents, avoided diesel tanker CO₂ emissions, WASA aquifer/sewerage relief projections, and a signable digital civic water pledge supporting clean-water initiatives (*Alkhidmat Foundation* and *Paani Project*).

---

## 2. Google Technologies Stack (End-to-End Architecture)

```mermaid
flowchart LR
    ESP["ESP32 Edge Controller\n(3x HC-SR04, 2x Leak Probes,\n2x Floats, 2x Relays)"] -->|"HTTPS Telemetry & Polling\n(X-Device-Secret HMAC)"| API["FastAPI Backend\n(/api/v1 + /api/voice-assistant)"]
    API <--> DB["PostgreSQL\n(FORCE RLS + Audit Logs)"]
    API <--> ADK["Google ADK LlmAgent\n(10 Server-Scoped Tools)"]
    ADK <--> GEM["Gemini 3.1 Flash-Lite\n(google-genai SDK)"]
    API <--> VOICE["Gemini Voice Assistant\n(Audio -> Tool -> Action)"]
    API --> GMAIL["Gmail API\n(Procurement Dispatch)"]
    PWA["React 19 + Vite PWA\n(SCADA Schematic + FloatingVoiceAssistant)"] <-->|"Supabase JWT + Web Speech API"| API
```

| Google Technology | Role in AquaLoop AI | Key Files / Integration |
|---|---|---|
| **Google ADK (Agent Development Kit)** | Powers the single autonomous `LlmAgent` (`Runner`, `RunConfig`, tool callbacks) executing 10 server-scoped water intelligence tools across `leak`, `recovery_opportunity`, `verify_recovery`, `low_reserve`, `supply_delay`, and `scheduled_check` triggers under strict step, timeout, debounce, and idempotency guardrails. | [`backend/app/agent/orchestrator.py`](./backend/app/agent/orchestrator.py), [`backend/app/agent/tool_services.py`](./backend/app/agent/tool_services.py), [`backend/app/agent/boundary.py`](./backend/app/agent/boundary.py) |
| **Gemini Models (`gemini-3.1-flash-lite`)** | Serves both structured multi-tool ADK operational reasoning and low-latency multimodal audio understanding + tool calling in the Voice Assistant. | [`backend/app/config.py`](./backend/app/config.py), [`backend/app/services/voice_assistant.py`](./backend/app/services/voice_assistant.py) |
| **Google Cloud (GCP) & Vertex AI → Gemini Developer API** | Initial backend deployment, containerization (`Dockerfile`, `cloudbuild.api.yaml`), and AI prototyping were built and validated on **GCP Cloud Run** + **Vertex AI** (`GOOGLE_GENAI_USE_VERTEXAI=TRUE`). Production inference was seamlessly switched to the paid-tier **Gemini Developer API** via Google AI Studio / Google AI Pro credits (`GOOGLE_GENAI_USE_VERTEXAI=FALSE`) via the unified `google-genai` SDK for uninterrupted judge uptime. | [`Dockerfile`](./Dockerfile), [`cloudbuild.api.yaml`](./cloudbuild.api.yaml), [`backend/app/agent/boundary.py`](./backend/app/agent/boundary.py) |
| **Google Speech / Web Speech API** | Drives hands-free voice interactions and natural spoken English/Urdu feedback directly inside the mobile-safe `FloatingVoiceAssistant`, paired with backend audio transcription and action routing. | [`frontend/src/components/FloatingVoiceAssistant.tsx`](./frontend/src/components/FloatingVoiceAssistant.tsx), [`frontend/src/services/voiceApi.ts`](./frontend/src/services/voiceApi.ts) |
| **Gmail API (Google Workspace)** | Supports automated supply contingency and procurement dispatch emails once an authorized Operations Manager records approval intent. | [`backend/app/routers/supply.py`](./backend/app/routers/supply.py), [`backend/app/domain/procurement.py`](./backend/app/domain/procurement.py) |
| **Google Stitch & Antigravity IDE** | **Google Stitch** defined the unified visual design system (`DESIGN.md` — desktop `AquaLoop Control` and mobile `AquaLoop Home` layouts); **Antigravity IDE** accelerated full-stack TypeScript, FastAPI, PostgreSQL RLS, and ESP32 C++ engineering. | [`DESIGN.md`](./DESIGN.md), [`frontend/src/index.css`](./frontend/src/index.css) |

---

## 3. Deployment Journey (GCP → Render Production Continuity)

AquaLoop AI was architected from day one for clean cloud portability using standard containers, PostgreSQL with `FORCE RLS`, and the unified `google-genai` SDK:

1. **Initial GCP & Vertex AI Validation**: We originally containerized the single-origin FastAPI + React PWA bundle (`Dockerfile`, `cloudbuild.api.yaml`) and validated live deployment on **Google Cloud Platform (GCP)** with **Vertex AI** powering both the Google ADK agent and the Voice Assistant.
2. **Pre-Submission Credit Expiry Mitigation**: Shortly before final hackathon submission, our hackathon GCP trial credits expired. Rather than risking HTTP 503 outages or quota blocks while judges evaluate the live application, we executed a zero-code-rewrite continuity migration:
   - **Web Service & PostgreSQL**: Migrated the production FastAPI + React PWA container and managed PostgreSQL database to **Render** for guaranteed 24/7 live availability.
   - **Paid-Tier Gemini Inference**: Switched `GOOGLE_GENAI_USE_VERTEXAI=FALSE` and routed all live Google ADK and Voice Assistant inference through our paid-tier **Gemini Developer API** key (`google-genai` SDK) running **`gemini-3.1-flash-lite`**.
3. **Result**: Continuous, low-latency, 24/7 production availability with identical API contracts, RBAC security boundaries, and full PostgreSQL audit persistence.

---

## 4. Final Sprint & On-the-Spot Engineering Enhancements

During the final hackathon sprint, Team Xinity Labs shipped four high-impact engineering upgrades to elevate hardware observability, mobile ergonomics, and AI reliability:

- **Permanent Live SCADA Hardware Schematic ([`HardwareTelemetrySchematic.tsx`](./frontend/src/components/HardwareTelemetrySchematic.tsx))**:
  - Added a dedicated dark-slate SCADA Telemetry Control Strip prominently at the top of [`OverviewPage.tsx`](./frontend/src/pages/desktop/OverviewPage.tsx) and [`LiveDashboardPanel.tsx`](./frontend/src/components/LiveDashboardPanel.tsx).
  - Visualizes **3 vertical glass-style tank gauges** (**Freshwater**, **Greywater**, **Recycled**) scaled to `800 mL` working capacity with dashed ultrasonic headroom markers, animated liquid fill, exact `mL` and `%` readouts, **2 inline pump conduits** (**Pump 1: Greywater Intake**, **Pump 2: Filtered Transfer**) with glowing `ON` / muted `OFF` / `LOCKED` indicators, an inline **Multi-Stage Filtration Unit** chamber, a non-potable **Reuse Output** badge, and a pulsing **Freshwater side-wall leak sensor indicator** that surfaces immediately on leak anomalies.
- **Full Mobile & PWA Responsiveness (`360px`–`640px` Hardening)**:
  - Audited and refined layouts across desktop (`AquaLoop Control`) and mobile (`AquaLoop Home`) viewports down to `360px` width with `overflow-x-hidden`, zero clipped text, touch-friendly `min-h-[40px]` interactive targets, safe clearance around `FloatingVoiceAssistant`, and `NetworkOnly` PWA service worker rules ensuring authenticated `/api/*` and `/auth/v1/*` traffic is never cached.
- **Production AI Cutover & Verified Voice Procurement Approvals**:
  - Upgraded production backend inference to **`gemini-3.1-flash-lite`** on paid-tier Gemini API billing.
  - Verified end-to-end voice-triggered tanker procurement approvals (`/api/voice-assistant`) with strict Supabase JWT verification, manager-only RBAC enforcement (blocking resident mutations), and atomic PostgreSQL persistence.
- **UI/UX & Civic Impact Polish**:
  - Refined the 9-tile **Built with Google Technologies** footer strip ([`GoogleTechFooter.tsx`](./frontend/src/components/GoogleTechFooter.tsx)) with verified official documentation URLs (including the Chrome Web Speech API guide).
  - Polished the WASA aquifer depletion and municipal sewerage load relief visualizations ([`CivicWaterReliefSection.tsx`](./frontend/src/components/CivicWaterReliefSection.tsx)), interactive circular architecture walkthrough ([`HowItWorksPage.tsx`](./frontend/src/pages/desktop/HowItWorksPage.tsx)), and Islamabad tanker procurement workflows ([`LiveProcurementsPanel.tsx`](./frontend/src/components/LiveProcurementsPanel.tsx)).

---

## 5. Integrated Physical Hardware Architecture (ESP32 Prototype)

### 5.1 3-Tank, 2-Pump Hydraulic Pipeline

```text
  ┌────────────────────────┐     │     ┌───────────────────┐          ┌────────────────────┐          ┌────────────────────┐          ┌───────────────────┐
  │    FRESHWATER TANK     │     │     │  GREYWATER TANK   │          │   FILTRATION UNIT  │          │  RECYCLED WATER    │          │   REUSE OUTPUT    │
  │  800 mL Working Cap.   │     │     │ 800 mL Working    │──[Pump 1]─▶  Multi-Stage      │──[Pump 2]─▶  800 mL Working   │─────────▶│ Non-Potable Load  │
  │ (1,000 mL Vessel +     │     │     │ Cap. + Float #1   │  Intake   │  Sediment / Carbon │ Transfer │ Cap. + Float #2    │          │ (Flushing/Cooling)│
  │  200 mL US Headroom)   │  ●  │     │ (source_low)      │  (TB2)    │  & Fine Media      │  (TB3)   │ (destination_full) │          └───────────────────┘
  │  Side-Wall Leak Probe  │     │     └───────────────────┘          └────────────────────┘          └───────────────────┘
  └────────────────────────┘     │
    Potable (Isolated)         Physical Isolation Barrier (Zero Cross-Connection)
```

- **Freshwater Tank (Potable — Physically Isolated)**: `800 mL` working capacity inside a `1,000 mL` transparent vessel, preserving a `200 mL` top ultrasonic sensor clearance headroom for accurate HC-SR04 readings, paired with side-wall capacitive moisture leak detection.
- **Circular Recovery Loop (Non-Potable)**:
  **Greywater Tank** → **Pump 1 (Greywater Intake Pump)** → **Multi-Stage Filtration Unit** → **Pump 2 (Filtered Transfer Pump)** → **Recycled Water Tank** → **Reuse Output** (clean non-potable outlet for flushing, cooling, or irrigation).
- **Local Fail-Safe First**: The ESP32 runs two isolated FreeRTOS tasks (`SafetyTask` on Core 1 at 25 ms period with zero network blocking, and `NetworkTask` on Core 0 for Wi-Fi/SNTP/HTTPS). Any leak detection, dry-source float trigger, destination-full float trigger, or max-runtime expiry cuts off pump relays locally and latches `FAULT_LOCKED` into ESP32 NVS across reboots until physically inspected and cleared via the manual reset button (`GPIO 27`).

### 5.2 Power & Protection Architecture (Dual-Zone Custom Perfboard)

To protect the 3.3V ESP32 logic domain from inductive pump noise, back-EMF transients, and water hazards, the benchtop controller is built on a **custom green perfboard physically split into two isolated zones separated by a 15 mm air/isolation gap**:

| Board Zone | Components & Electrical Protection |
|---|---|
| **Left Logic Zone** *(3.3V / 5V Sensor & MCU Domain)* | • ESP32 DevKit (`ESP-WROOM-32`) controller + regulated logic rails.<br>• **HC-SR04 `ECHO` Voltage Dividers**: Precision **`1 kΩ` / `1.8 kΩ`** resistor dividers on all three ultrasonic `ECHO` lines to step 5V sensor echo pulses safely down to ~3.2V for ESP32 GPIOs.<br>• **Decoupling & Noise Suppression**: **`470 µF`** electrolytic bulk capacitor + **`104` (`0.1 µF`)** ceramic bypass capacitors across logic power rails to prevent brownouts during Wi-Fi TX bursts.<br>• **Manual Safety Reset Button** (`GPIO 27`, `INPUT_PULLUP`, Active LOW) for physical post-inspection `FAULT_LOCKED` clearance. |
| **15 mm Air / Isolation Gap** | Physical copper-free clearance channel separating low-voltage logic traces from high-current motor switching paths, maintaining **dual isolated grounds** between the ESP32 logic supply and the external pump power rail. |
| **Right Isolated Pump Zone** *(External 5V Actuator Domain)* | • **External 5V Supply Input (`TB1`)** protected by an **inline fuse** and **`470 µF`** bulk reservoir capacitor to absorb motor inrush current.<br>• **Dual Relay Channels (`TB2` → Pump 1, `TB3` → Pump 2)** optically/electrically isolated from MCU logic.<br>• **Inductive Kickback & EMI Suppression**: **`1N4007` flyback diodes** (cathode to `+`, anode to `-`) and **`104` (`0.1 µF`)** ceramic suppression capacitors installed across both pump terminals (`TB2` and `TB3`). |

### 5.3 Complete ESP32 GPIO Pinout Table

| Subsystem / Component | ESP32 GPIO | Direction / Electrical Configuration | Notes |
|---|---:|---|---|
| **Fresh Tank Ultrasonic (HC-SR04 #1)** | `GPIO 16` / `GPIO 17` | Output (`TRIG`) / Input (`ECHO` via `1 kΩ / 1.8 kΩ` divider) | Potable tank level (`800 mL` working cap + `200 mL` headroom) |
| **Grey Tank Ultrasonic (HC-SR04 #2)** | `GPIO 18` / `GPIO 19` | Output (`TRIG`) / Input (`ECHO` via `1 kΩ / 1.8 kΩ` divider) | Greywater collection reservoir level |
| **Recovered Tank Ultrasonic (HC-SR04 #3)** | `GPIO 21` / `GPIO 22` | Output (`TRIG`) / Input (`ECHO` via `1 kΩ / 1.8 kΩ` divider) | Recycled non-potable storage tank level |
| **Leak Probe #1 (Freshwater Side Wall)** | `GPIO 34` | `3V3` Analog / Digital Input-Only (`ADC1_CH6`) | Primary moisture leak detection; triggers immediate `FAULT_LOCKED` |
| **Leak Probe #2 (Secondary Manifold)** | `GPIO 35` | `3V3` Analog / Digital Input-Only (`ADC1_CH7`) | Secondary manifold moisture leak protection |
| **Float Switch #1 (`source_low`)** | `GPIO 32` | Digital Input (`INPUT_PULLUP`, Active LOW) | Dry-run protection for Greywater Intake Pump |
| **Float Switch #2 (`destination_full`)** | `GPIO 33` | Digital Input (`INPUT_PULLUP`, Active LOW) | Overflow cutoff for Recycled Water Tank |
| **Manual Reset Button** | `GPIO 27` | Digital Input (`INPUT_PULLUP`, Active LOW) | Physical hold-to-clear switch for latched `FAULT_LOCKED` state |
| **Relay Ch 1 — Pump 1 (`TB2`)** | `GPIO 26` | Digital Output | Controls **Pump 1 (Greywater Intake Pump: Grey → Filter)** |
| **Relay Ch 2 — Pump 2 (`TB3`)** | `GPIO 25` | Digital Output | Controls **Pump 2 (Filtered Transfer Pump: Filter → Recycled)** |

---

## 6. Repository Structure & Local Setup

### Repository Overview

```text
AquaLoop/
├── backend/                     # FastAPI API, Google ADK agent, Voice Assistant & domain logic
│   ├── app/
│   │   ├── agent/               # Google ADK LlmAgent orchestrator, boundary & 10 server-scoped tools
│   │   ├── auth/                # Supabase JWKS JWT verifier, RBAC dependencies & HMAC device auth
│   │   ├── db/                  # psycopg 3 connection pool, TenantContextManager (FORCE RLS), repos
│   │   ├── domain/              # Deterministic consumption, forecasting, planning, procurement & verification
│   │   ├── routers/             # /api/v1/{health,sites,assets,state,supply,operations,devices,simulation} & /api/voice-assistant
│   │   ├── services/            # Gemini Voice Assistant, water intelligence & virtual device runtime
│   │   └── main.py              # Single-origin FastAPI app + compiled SPA static serving
│   ├── tests/                   # Pytest unit, RLS, domain, ADK agent & voice assistant test suites
│   └── pyproject.toml           # Locked Python 3.12 dependencies (FastAPI, google-adk, google-genai, psycopg)
├── frontend/                    # React 19 + TypeScript + Tailwind v4 + Vite PWA
│   ├── src/
│   │   ├── components/          # HardwareTelemetrySchematic, LiveDashboardPanel, FloatingVoiceAssistant, CivicWaterReliefSection, GoogleTechFooter
│   │   ├── pages/desktop/       # Overview, Water Network, Supply & Tankers, AI Operations, Incidents, Circular Recovery, Impact Meter, How It Works, Reports, Settings
│   │   ├── pages/mobile/        # Mobile Home, Water, Updates & Profile resident views
│   │   ├── hooks/               # Auth, workspace, live polling & voice command hooks
│   │   └── services/            # Typed API client, Supabase Auth client & Voice API client
│   ├── .env.example             # Browser-safe Vite environment variable template
│   └── package.json
├── firmware/                    # ESP32 Arduino C++ edge firmware & host C++17 safety tests
│   ├── aqualoop_esp32/          # FreeRTOS SafetyTask/NetworkTask, NVS latch, HC-SR04/leak/float drivers, TLS HTTPS client
│   ├── tests/                   # Host C++17 deterministic safety & JSON protocol test suite
│   ├── secrets.h.example        # Tracked credential template (never commit real secrets.h)
│   └── README.md                # Step-by-step bench hardware handover & electrical safety guide
├── db/migrations/               # Ordered PostgreSQL migrations (0001–0005: schema, triggers, FORCE RLS & grants)
├── docs/                        # Frozen contracts (API_CONTRACT, DATABASE_SCHEMA, AGENT_POLICY, HARDWARE_SPEC, openapi.v1.json)
├── Dockerfile                   # Multi-stage production container (Vite frontend build + FastAPI runtime)
└── .env.example                 # Root backend/frontend environment variable template (placeholders only)
```

### Quick-Start Local Setup

> **Security Note**: Never commit real `.env`, `frontend/.env.local`, or `firmware/aqualoop_esp32/secrets.h` files. Start exclusively from the tracked `.example` templates.

#### 1. Configure Environment Variables
```bash
cp .env.example .env
cp frontend/.env.example frontend/.env.local
```
Populate the placeholder values in `.env` (using your own Supabase URL/JWKS, PostgreSQL `DATABASE_URL`, `DEVICE_SECRET_PEPPER`, `GOOGLE_API_KEY`, `GEMINI_MODEL=gemini-3.1-flash-lite`, and `GOOGLE_GENAI_USE_VERTEXAI=FALSE` for Gemini Developer API or `TRUE` for Vertex AI) and public Supabase keys in `frontend/.env.local`.

#### 2. Apply PostgreSQL Migrations & Start the FastAPI Backend
```bash
# Create and activate Python 3.12 virtual environment
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS / Linux:      source .venv/bin/activate

# Install backend dependencies
pip install -e "./backend[dev]"

# Run FastAPI development server (serves /api/v1/* and /api/voice-assistant on port 8000)
cd backend
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

#### 3. Run the React / Vite PWA Frontend
```bash
cd frontend
npm install

# Start Vite dev server (proxies /api/* to http://localhost:8000)
npm run dev

# Build TypeScript + production PWA bundle
npm run build
```

#### 4. Flash the ESP32 Prototype Firmware
1. Copy the credentials template without committing secrets:
   ```bash
   cp firmware/secrets.h.example firmware/aqualoop_esp32/secrets.h
   ```
2. Fill in your Wi-Fi SSID/password, deployed HTTPS API base URL, device ID, and HMAC device secret inside `firmware/aqualoop_esp32/secrets.h`.
3. Open [`firmware/aqualoop_esp32/aqualoop_esp32.ino`](./firmware/aqualoop_esp32/aqualoop_esp32.ino) in **Arduino IDE 2.x** (`ESP32 Dev Module`, `ArduinoJson 7.x` installed), verify your wiring against the GPIO pinout table above and [`firmware/README.md`](./firmware/README.md), then upload and monitor at **`115200 baud`**.

---

*AquaLoop AI — An initiative by **Team Xinity Labs** · Built with Google Technologies & Google Developer Groups on Campus — IST (Islamabad, Pakistan).*
