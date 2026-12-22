# AegisGCS

**Real-Time Autonomous UAV Fleet & Mission-Critical HMI Ground Control Station**

[![CI](https://github.com/kivanc-taskiran/AegisGCS/actions/workflows/ci.yml/badge.svg)](https://github.com/kivanc-taskiran/AegisGCS/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=0A0A0A)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-00E5FF.svg)](./LICENSE)

**AegisGCS** is an aerospace-grade Ground Control Station (GCS) and Human-Machine Interface (HMI) built for supervising a multi-UAV autonomous fleet (`AEGIS-01`, `AEGIS-02`, `AEGIS-03`) over a **60Hz WebSocket telemetry stream** with a **60 FPS HTML5 Canvas Primary Flight Display (PFD)**, interactive tactical airspace map, deterministic failsafe anomaly detection, real-time network/avionics fault injection, and a zero-allocation **Black Box Flight Recorder & Replay** engine.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Shared["@aegis-gcs/shared (Isomorphic Core)"]
        Types["Telemetry Protocol Types"]
        Sim["FlightSimulator (60Hz Kinematics)"]
        AD["AnomalyDetector (Failsafe Rules)"]
        RB["RingBuffer&lt;T&gt; (O(1) Circular Buffer)"]
    end

    subgraph Server["@aegis-gcs/server (Node.js + ws)"]
        Loop["60Hz Fixed-Step Tick Engine"]
        NFI["NetworkFaultInjector (Loss / Latency)"]
        WS["WebSocket C2 + /health"]
    end

    subgraph Client["@aegis-gcs/client (React 19 + Canvas HMI)"]
        Batcher["60 FPS rAF Frame Batcher"]
        Fallback["Auto Local-Sim Fallback"]
        Recorder["Black Box Recorder & Replay"]
        PFD["Primary Flight Display (Canvas)"]
        Map["Interactive Tactical Map (Canvas)"]
        HUD["Fleet C2 + Fault Lab + Alerts"]
    end

    Sim --> Loop --> NFI --> WS
    AD --> Sim
    WS <-->|"Bidirectional Telemetry & Operator Commands"| Batcher
    Sim -.->|"Offline Standalone Fallback"| Fallback --> Batcher
    RB --> Recorder
    Batcher --> Recorder
    Batcher -->|"Zero-Reconciliation Refs (60 FPS)"| PFD
    Batcher -->|"Zero-Reconciliation Refs (60 FPS)"| Map
    Batcher -->|"Throttled DOM Snapshots (20Hz)"| HUD
```

---

## Core Capabilities

- **Primary Flight Display (PFD / Artificial Horizon HUD)** — HiDPI HTML5 Canvas instrument rendered at 60 FPS: dynamic sky/terrain horizon rotated by roll & shifted by pitch, ±40° pitch ladder, ±60° bank angle arc with moving sky pointer, scrolling airspeed (m/s) & altitude (m AGL) tapes with vertical-speed trend bar, heading compass tape, and Flight Mode Annunciator (FMA).
- **Interactive Tactical Airspace Map** — Real-time radar grid with range rings, pulsing geofence corridor polygon, fading per-UAV flight trails, numbered waypoint routes, velocity/heading vectors, click-to-select UAVs, and **click-on-map waypoint plotting** for the active aircraft.
- **Multi-UAV C2 Fleet Roster** — Supervise `AEGIS-01` (`RECON-LEAD`), `AEGIS-02` (`ESCORT-WING`), and `AEGIS-03` (`RELAY-OVERWATCH`) with live battery voltage/SoC, link quality, GNSS satellite count, and one-click flight mode switching (`AUTO`, `LOITER`, `RTL`, `EMERGENCY_LAND`).
- **Fault Injection Lab & Failsafe Alerts** — Inject realistic packet loss (0–50%) and artificial network latency (0–500 ms), or trigger per-vehicle avionics anomalies (`Battery Fault`, `GPS Spoof`, `Attitude Upset`, `RF Link Loss`) and observe deterministic severity-sorted failsafe alerts.
- **Black Box Flight Recorder & Replay** — Continuously captures 60 seconds (3,600 frames) of full fleet telemetry inside an O(1) bounded `RingBuffer<TelemetryFrame>`. Switch seamlessly between `LIVE` and `REPLAY`, scrub across any recorded frame, and play back at `0.5x`, `1x`, or `2x`.
- **Automatic Local Simulation Fallback** — Automatically connects to the Node.js WebSocket server when available (`LIVE TELEMETRY`); if unavailable (e.g., static frontend preview), transparently executes the exact same shared `FlightSimulator` in-browser (`SIMULATION (LOCAL)`).

---

## Key Engineering Decisions

1. **Decoupled 60 FPS Frame Batching (`useTelemetryEngine`)**
   Incoming 60Hz telemetry packets never trigger React `setState` directly. Instead, frames update an immutable `frameRef` and append to the `RingBuffer`. Both the **Primary Flight Display** and **Tactical Map** read directly from `frameRef` inside their own `requestAnimationFrame` loops for butter-smooth 60 FPS rendering with zero React reconciliation overhead, while tabular DOM readouts commit at a steady 20Hz cadence.
2. **O(1) Bounded `RingBuffer<T>` for Zero-Allocation Black-Box Recording**
   High-frequency telemetry recording with `Array.prototype.shift()` incurs O(N) copies and GC spikes. `RingBuffer<T>` pre-allocates a fixed backing store (`3,600` slots) and updates modular head/count pointers in O(1) time with O(1) chronological random access for timeline scrubbing.
3. **Deterministic Mission-Critical Failsafe Evaluation (`AnomalyDetector`)**
   All safety rules (low/critical battery, ray-cast geofence containment, roll/pitch flight-envelope limits, minimum terrain clearance floor, RF link degradation, GNSS HDOP/satellite loss, and receiver heartbeat timeout) are pure, stateless functions of telemetry state—making every failsafe condition 100% reproducible in automated unit tests and Black Box replay.
4. **Isomorphic Simulation & Command Engine (`@aegis-gcs/shared`)**
   Both the Node.js WebSocket server and the browser fallback share identical physics (`FlightSimulator`), protocol types, and command execution (`applyCommand`), eliminating client/server drift.

---

## Quick Start

### Prerequisites
- **Node.js 20+** (tested on Node 22 & Node 24)
- **npm 10+**

### 1. Install Dependencies
```bash
npm install
```

### 2. Run Full Stack in Development (Server 60Hz + Vite HMI)
```bash
npm run dev
```
- **HMI Cockpit:** `http://localhost:5173`
- **WebSocket Telemetry:** `ws://localhost:8080/ws`
- **Health Endpoint:** `http://localhost:8080/health`

### 3. Verify Typecheck, Tests & Production Build
```bash
npm run typecheck
npm test
npm run build
```

### 4. Run with Docker
```bash
docker compose up --build
```
Open `http://localhost:8080` — the production container serves both the compiled React HMI and the 60Hz WebSocket telemetry server on a single port with a built-in `/health` check.

---

## Project Structure

```text
AegisGCS/
├── shared/                  # @aegis-gcs/shared — Isomorphic telemetry & simulation core
│   └── src/
│       ├── types.ts         # Strict telemetry protocol & operator command unions
│       ├── ringBuffer.ts    # O(1) fixed-capacity circular buffer
│       ├── geometry.ts      # Ray-casting geofence, bearings, ENU -> WGS84 projection
│       ├── anomalyDetector.ts # Deterministic failsafe & envelope protection rules
│       └── flightSimulator.ts # 60Hz 3-UAV kinematics, guidance & fault engine
├── server/                  # @aegis-gcs/server — Node.js WebSocket telemetry server
│   └── src/
│       ├── telemetryServer.ts     # 60Hz broadcast loop, /health & static client serving
│       ├── networkFaultInjector.ts # Configurable packet drop, latency & jitter channel
│       ├── commandParser.ts       # Runtime operator command validation
│       └── index.ts               # Graceful SIGINT/SIGTERM entrypoint
├── client/                  # @aegis-gcs/client — React 19 + TypeScript + Vite HMI
│   └── src/
│       ├── hooks/useTelemetryEngine.ts # WS client, local fallback, 60 FPS batcher, replay
│       └── components/
│           ├── TopStatusBar.tsx
│           ├── PrimaryFlightDisplay.tsx # 60 FPS Canvas artificial horizon HUD
│           ├── TacticalMapCanvas.tsx    # 60 FPS Canvas radar map & WP plotting
│           ├── FleetRosterPanel.tsx     # Fleet telemetry cards & flight mode C2
│           ├── FaultAndAlertsPanel.tsx  # Network/UAV fault lab & alert log
│           └── ReplayControlBar.tsx     # Black-box ring buffer scrubber & speed controls
├── .github/workflows/ci.yml # Automated typecheck, Vitest & production build CI
├── Dockerfile               # Multi-stage production container
└── docker-compose.yml
```

---

## Author

**Kıvanç Mete Taşkıran**
- GitHub: [github.com/kivanc-taskiran](https://github.com/kivanc-taskiran)
- Email: [kivancmetetaskiran@gmail.com](mailto:kivancmetetaskiran@gmail.com)

## License

MIT © 2026 Kıvanç Mete Taşkıran. See [LICENSE](./LICENSE).
