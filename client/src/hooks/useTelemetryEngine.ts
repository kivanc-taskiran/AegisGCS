import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  AnomalyDetector,
  FlightSimulator,
  RingBuffer,
  sortAlertsBySeverity,
  type AlertEvent,
  type OperatorCommand,
  type Position2D,
  type ServerMessage,
  type TelemetryFrame,
} from '@aegis-gcs/shared';

export type ConnectionMode = 'CONNECTING' | 'LIVE_WS' | 'LOCAL_SIM';
export type PlaybackSpeed = 0.5 | 1 | 2;

export interface EngineMetrics {
  telemetryHz: number;
  renderFps: number;
  e2eLatencyMs: number;
  droppedPackets: number;
  recordedFrames: number;
  bufferCapacity: number;
}

export interface ReplayState {
  active: boolean;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  cursor: number;
  total: number;
}

export interface TelemetryEngineResult {
  /** High-frequency mutable ref read directly by 60 FPS Canvas HUDs. */
  frameRef: MutableRefObject<TelemetryFrame>;
  /** Per-UAV flight trail history for tactical map rendering. */
  trailsRef: MutableRefObject<Map<string, Position2D[]>>;
  /** Throttled React snapshot for crisp DOM readouts without 60Hz reconciliation churn. */
  displayFrame: TelemetryFrame;
  /** Active alerts including real-time receiver packet-timeout detection. */
  activeAlerts: AlertEvent[];
  connectionMode: ConnectionMode;
  metrics: EngineMetrics;
  replay: ReplayState;
  sendCommand: (command: OperatorCommand) => void;
  reconnectWs: () => void;
  enterReplay: () => void;
  exitReplay: () => void;
  toggleReplayPlay: () => void;
  setReplaySpeed: (speed: PlaybackSpeed) => void;
  scrubReplay: (index: number) => void;
}

const BLACK_BOX_CAPACITY = 3600; // 60 seconds @ 60Hz
const MAX_TRAIL_POINTS = 200;
const WS_CONNECT_TIMEOUT_MS = 1800;

function resolveDefaultWsUrl(): string {
  const envUrl = import.meta.env.VITE_WS_URL as string | undefined;
  if (envUrl && envUrl.length > 0) return envUrl;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  // If running via Vite dev server (port 5173), default WS to localhost:8080/ws
  if (window.location.port === '5173' || window.location.port === '4173') {
    return `${protocol}//${window.location.hostname}:8080/ws`;
  }
  return `${protocol}//${window.location.host}/ws`;
}

export function useTelemetryEngine(): TelemetryEngineResult {
  const initialSimRef = useRef<FlightSimulator | null>(null);
  if (!initialSimRef.current) {
    initialSimRef.current = new FlightSimulator({ tickRateHz: 60 });
  }

  const recorderRef = useRef<RingBuffer<TelemetryFrame>>(
    new RingBuffer<TelemetryFrame>(BLACK_BOX_CAPACITY)
  );
  const replaySnapshotRef = useRef<TelemetryFrame[]>([]);
  const detectorRef = useRef<AnomalyDetector>(new AnomalyDetector());

  const latestLiveFrameRef = useRef<TelemetryFrame>(initialSimRef.current.getLatestFrame());
  const frameRef = useRef<TelemetryFrame>(initialSimRef.current.getLatestFrame());
  const trailsRef = useRef<Map<string, Position2D[]>>(new Map());

  const [displayFrame, setDisplayFrame] = useState<TelemetryFrame>(frameRef.current);
  const [activeAlerts, setActiveAlerts] = useState<AlertEvent[]>(frameRef.current.alerts);
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('CONNECTING');
  const [metrics, setMetrics] = useState<EngineMetrics>({
    telemetryHz: 0,
    renderFps: 60,
    e2eLatencyMs: 0,
    droppedPackets: 0,
    recordedFrames: 0,
    bufferCapacity: BLACK_BOX_CAPACITY,
  });

  const [replay, setReplay] = useState<ReplayState>({
    active: false,
    isPlaying: false,
    speed: 1,
    cursor: 0,
    total: 0,
  });
  const replayRef = useRef<ReplayState>(replay);
  replayRef.current = replay;

  const wsRef = useRef<WebSocket | null>(null);
  const localSimRef = useRef<FlightSimulator>(initialSimRef.current);
  const localSimTimerRef = useRef<number | null>(null);
  const localPendingTimersRef = useRef<Set<number>>(new Set());
  const wsAttemptIdRef = useRef(0);

  // Rolling performance telemetry counters (mutated in hot path, sampled once per 250ms)
  const perfRef = useRef({
    rxCountWindow: 0,
    rafCountWindow: 0,
    lastSampleMs: performance.now(),
    lastSeq: -1,
    droppedPackets: 0,
    smoothedLatencyMs: 0,
    lastFrameArrivalMs: Date.now(),
    telemetryHz: 60,
    renderFps: 60,
  });

  const ingestFrame = useCallback((frame: TelemetryFrame) => {
    const perf = perfRef.current;
    const now = Date.now();
    perf.rxCountWindow += 1;
    perf.lastFrameArrivalMs = now;

    // Detect dropped packets via monotonic sequence gaps
    if (perf.lastSeq >= 0 && frame.seq > perf.lastSeq + 1) {
      perf.droppedPackets += frame.seq - perf.lastSeq - 1;
    }
    perf.lastSeq = frame.seq;

    const rawLatency = Math.max(0, now - frame.timestamp);
    perf.smoothedLatencyMs =
      perf.smoothedLatencyMs === 0
        ? rawLatency
        : perf.smoothedLatencyMs * 0.8 + rawLatency * 0.2;

    recorderRef.current.push(frame);
    latestLiveFrameRef.current = frame;

    // Update vehicle flight trails (sample every ~6 frames = 10Hz trail density)
    if (frame.seq % 6 === 0) {
      const trails = trailsRef.current;
      for (const v of frame.vehicles) {
        let trail = trails.get(v.id);
        if (!trail) {
          trail = [];
          trails.set(v.id, trail);
        }
        trail.push({ x: v.position.x, y: v.position.y });
        if (trail.length > MAX_TRAIL_POINTS) {
          trail.shift();
        }
      }
    }
  }, []);

  const stopLocalSim = useCallback(() => {
    if (localSimTimerRef.current !== null) {
      window.clearInterval(localSimTimerRef.current);
      localSimTimerRef.current = null;
    }
    for (const timer of localPendingTimersRef.current) {
      window.clearTimeout(timer);
    }
    localPendingTimersRef.current.clear();
  }, []);

  const startLocalSim = useCallback(() => {
    stopLocalSim();
    setConnectionMode('LOCAL_SIM');

    let lastTick = performance.now();
    localSimTimerRef.current = window.setInterval(() => {
      const nowPerf = performance.now();
      const dtSec = Math.min(0.05, Math.max(0.001, (nowPerf - lastTick) / 1000));
      lastTick = nowPerf;

      const frame = localSimRef.current.step(dtSec, Date.now());
      const netCfg = localSimRef.current.getNetworkConfig();

      // Mirror server-side NetworkFaultInjector behavior in local fallback mode
      if (netCfg.packetDropRate > 0 && Math.random() < netCfg.packetDropRate) {
        return;
      }

      const delayMs = Math.max(
        0,
        Math.round(netCfg.latencyMs + (netCfg.jitterMs > 0 ? (Math.random() * 2 - 1) * netCfg.jitterMs : 0))
      );

      if (delayMs <= 0) {
        ingestFrame(frame);
      } else {
        const t = window.setTimeout(() => {
          localPendingTimersRef.current.delete(t);
          ingestFrame(frame);
        }, delayMs);
        localPendingTimersRef.current.add(t);
      }
    }, Math.floor(1000 / 60));
  }, [ingestFrame, stopLocalSim]);

  const connectWebSocket = useCallback(() => {
    const attemptId = ++wsAttemptIdRef.current;
    stopLocalSim();

    if (wsRef.current) {
      wsRef.current.onopen = null;
      wsRef.current.onmessage = null;
      wsRef.current.onerror = null;
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }

    setConnectionMode('CONNECTING');
    perfRef.current.lastSeq = -1;

    const wsUrl = resolveDefaultWsUrl();
    let settled = false;

    const fallbackTimer = window.setTimeout(() => {
      if (settled || wsAttemptIdRef.current !== attemptId) return;
      settled = true;
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      startLocalSim();
    }, WS_CONNECT_TIMEOUT_MS);

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsAttemptIdRef.current !== attemptId) {
          ws.close();
          return;
        }
        settled = true;
        window.clearTimeout(fallbackTimer);
        stopLocalSim();
        setConnectionMode('LIVE_WS');
      };

      ws.onmessage = (event) => {
        if (wsAttemptIdRef.current !== attemptId) return;
        try {
          const msg = JSON.parse(String(event.data)) as ServerMessage;
          if (msg.type === 'TELEMETRY') {
            ingestFrame(msg.frame);
          }
        } catch {
          // Ignore malformed wire frames
        }
      };

      ws.onerror = () => {
        if (settled || wsAttemptIdRef.current !== attemptId) return;
        settled = true;
        window.clearTimeout(fallbackTimer);
        startLocalSim();
      };

      ws.onclose = () => {
        if (wsAttemptIdRef.current !== attemptId) return;
        window.clearTimeout(fallbackTimer);
        wsRef.current = null;
        startLocalSim();
      };
    } catch {
      window.clearTimeout(fallbackTimer);
      startLocalSim();
    }
  }, [ingestFrame, startLocalSim, stopLocalSim]);

  // Initial connection attempt
  useEffect(() => {
    connectWebSocket();
    return () => {
      wsAttemptIdRef.current += 1;
      stopLocalSim();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connectWebSocket, stopLocalSim]);

  // 60 FPS Frame Batcher & Replay Playback Scheduler
  useEffect(() => {
    let rafId = 0;
    let lastUiCommitMs = performance.now();
    let replayAccumulator = 0;
    let lastRafMs = performance.now();

    const loop = (nowPerf: number) => {
      const dtRafMs = nowPerf - lastRafMs;
      lastRafMs = nowPerf;

      const perf = perfRef.current;
      perf.rafCountWindow += 1;

      const currentReplay = replayRef.current;
      if (currentReplay.active && replaySnapshotRef.current.length > 0) {
        let cursor = currentReplay.cursor;
        if (currentReplay.isPlaying) {
          replayAccumulator += (dtRafMs / (1000 / 60)) * currentReplay.speed;
          const stepFrames = Math.floor(replayAccumulator);
          if (stepFrames >= 1) {
            replayAccumulator -= stepFrames;
            cursor = Math.min(replaySnapshotRef.current.length - 1, cursor + stepFrames);
            const reachedEnd = cursor >= replaySnapshotRef.current.length - 1;
            const nextReplay: ReplayState = {
              ...currentReplay,
              cursor,
              isPlaying: reachedEnd ? false : currentReplay.isPlaying,
            };
            replayRef.current = nextReplay;
            setReplay(nextReplay);
          }
        }
        const snapFrame = replaySnapshotRef.current[cursor];
        if (snapFrame) {
          frameRef.current = snapFrame;
        }
      } else {
        frameRef.current = latestLiveFrameRef.current;
      }

      // Compute rolling Telemetry Hz & Render FPS every 250ms
      const elapsedSample = nowPerf - perf.lastSampleMs;
      if (elapsedSample >= 250) {
        const scale = 1000 / elapsedSample;
        perf.telemetryHz = Math.round(perf.rxCountWindow * scale);
        perf.renderFps = Math.round(perf.rafCountWindow * scale);
        perf.rxCountWindow = 0;
        perf.rafCountWindow = 0;
        perf.lastSampleMs = nowPerf;

        setMetrics({
          telemetryHz: perf.telemetryHz,
          renderFps: perf.renderFps,
          e2eLatencyMs: Math.round(perf.smoothedLatencyMs),
          droppedPackets: perf.droppedPackets,
          recordedFrames: recorderRef.current.size,
          bufferCapacity: BLACK_BOX_CAPACITY,
        });
      }

      // Commit React HUD state at ~20Hz (50ms) so DOM readouts stay crisp without 60Hz reconciliation churn
      if (nowPerf - lastUiCommitMs >= 50) {
        lastUiCommitMs = nowPerf;
        const activeFrame = frameRef.current;
        setDisplayFrame(activeFrame);

        const timeoutAlert =
          !replayRef.current.active
            ? detectorRef.current.evaluatePacketTimeout(perf.lastFrameArrivalMs, Date.now())
            : null;
        const combined = timeoutAlert
          ? sortAlertsBySeverity([...activeFrame.alerts, timeoutAlert])
          : activeFrame.alerts;
        setActiveAlerts(combined);
      }

      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const sendCommand = useCallback((command: OperatorCommand) => {
    if (command.type === 'RESET_FLEET') {
      perfRef.current.droppedPackets = 0;
      perfRef.current.lastSeq = -1;
      trailsRef.current.clear();
    }

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(command));
    } else {
      localSimRef.current.applyCommand(command);
    }
  }, []);

  const enterReplay = useCallback(() => {
    const snapshot = recorderRef.current.toArray();
    if (snapshot.length === 0) return;
    replaySnapshotRef.current = snapshot;
    const startCursor = Math.max(0, snapshot.length - 1);
    const next: ReplayState = {
      active: true,
      isPlaying: false,
      speed: replayRef.current.speed,
      cursor: startCursor,
      total: snapshot.length,
    };
    replayRef.current = next;
    setReplay(next);
    const frame = snapshot[startCursor];
    if (frame) {
      frameRef.current = frame;
      setDisplayFrame(frame);
      setActiveAlerts(frame.alerts);
    }
  }, []);

  const exitReplay = useCallback(() => {
    replaySnapshotRef.current = [];
    const next: ReplayState = {
      active: false,
      isPlaying: false,
      speed: replayRef.current.speed,
      cursor: 0,
      total: 0,
    };
    replayRef.current = next;
    setReplay(next);
    frameRef.current = latestLiveFrameRef.current;
    setDisplayFrame(latestLiveFrameRef.current);
  }, []);

  const toggleReplayPlay = useCallback(() => {
    if (!replayRef.current.active) {
      const snapshot = recorderRef.current.toArray();
      if (snapshot.length === 0) return;
      replaySnapshotRef.current = snapshot;
      const next: ReplayState = {
        active: true,
        isPlaying: true,
        speed: replayRef.current.speed,
        cursor: 0,
        total: snapshot.length,
      };
      replayRef.current = next;
      setReplay(next);
      return;
    }

    const cur = replayRef.current;
    const restartFromStart = !cur.isPlaying && cur.cursor >= cur.total - 1;
    const next: ReplayState = {
      ...cur,
      cursor: restartFromStart ? 0 : cur.cursor,
      isPlaying: !cur.isPlaying,
    };
    replayRef.current = next;
    setReplay(next);
  }, []);

  const setReplaySpeed = useCallback((speed: PlaybackSpeed) => {
    const next: ReplayState = { ...replayRef.current, speed };
    replayRef.current = next;
    setReplay(next);
  }, []);

  const scrubReplay = useCallback((index: number) => {
    if (!replayRef.current.active) {
      const snapshot = recorderRef.current.toArray();
      if (snapshot.length === 0) return;
      replaySnapshotRef.current = snapshot;
    }
    const total = replaySnapshotRef.current.length;
    if (total === 0) return;
    const clamped = Math.max(0, Math.min(index, total - 1));
    const next: ReplayState = {
      ...replayRef.current,
      active: true,
      total,
      cursor: clamped,
    };
    replayRef.current = next;
    setReplay(next);
    const frame = replaySnapshotRef.current[clamped];
    if (frame) {
      frameRef.current = frame;
      setDisplayFrame(frame);
      setActiveAlerts(frame.alerts);
    }
  }, []);

  return {
    frameRef,
    trailsRef,
    displayFrame,
    activeAlerts,
    connectionMode,
    metrics,
    replay,
    sendCommand,
    reconnectWs: connectWebSocket,
    enterReplay,
    exitReplay,
    toggleReplayPlay,
    setReplaySpeed,
    scrubReplay,
  };
}
