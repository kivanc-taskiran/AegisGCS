import type { ConnectionMode, EngineMetrics } from '../hooks/useTelemetryEngine';

interface TopStatusBarProps {
  connectionMode: ConnectionMode;
  isReplay: boolean;
  simTimeSec: number;
  metrics: EngineMetrics;
  criticalAlertCount: number;
  onReconnect: () => void;
  onResetFleet: () => void;
}

function formatMissionClock(simTimeSec: number): string {
  const totalTenths = Math.max(0, Math.floor(simTimeSec * 10));
  const tenths = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const secs = totalSec % 60;
  const mins = Math.floor(totalSec / 60);
  return `T+${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function TopStatusBar({
  connectionMode,
  isReplay,
  simTimeSec,
  metrics,
  criticalAlertCount,
  onReconnect,
  onResetFleet,
}: TopStatusBarProps) {
  const badgeClass = isReplay
    ? 'replay'
    : connectionMode === 'LIVE_WS'
      ? 'live'
      : 'local';

  const badgeLabel = isReplay
    ? 'BLACK BOX REPLAY'
    : connectionMode === 'LIVE_WS'
      ? 'LIVE TELEMETRY'
      : connectionMode === 'CONNECTING'
        ? 'LINKING...'
        : 'SIMULATION (LOCAL)';

  return (
    <header className="top-bar">
      <div className="brand-group">
        <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <polygon
            points="16,2 29,9 29,23 16,30 3,23 3,9"
            stroke="#00e5ff"
            strokeWidth="1.8"
            fill="rgba(0, 229, 255, 0.1)"
          />
          <path d="M16 7L22 22L16 18.5L10 22L16 7Z" fill="#00e5ff" />
        </svg>
        <div>
          <div className="brand-title mono">AEGIS-GCS</div>
          <div className="brand-subtitle mono">Autonomous UAV Fleet C2</div>
        </div>

        <span className={`status-badge mono ${badgeClass}`}>
          <span className="status-dot" />
          {badgeLabel}
        </span>

        {criticalAlertCount > 0 && (
          <span className="status-badge mono" style={{ background: 'var(--crimson-dim)', color: 'var(--crimson)', borderColor: 'rgba(255,59,92,0.5)' }}>
            {criticalAlertCount} CRITICAL
          </span>
        )}
      </div>

      <div className="metrics-strip mono">
        <div className="metric-chip">
          <span className="metric-label">Mission Clk</span>
          <span className="metric-value">{formatMissionClock(simTimeSec)}</span>
        </div>
        <div className="metric-chip">
          <span className="metric-label">Telemetry</span>
          <span className={`metric-value ${metrics.telemetryHz < 30 ? 'warn' : 'good'}`}>
            {metrics.telemetryHz} Hz
          </span>
        </div>
        <div className="metric-chip">
          <span className="metric-label">Render</span>
          <span className={`metric-value ${metrics.renderFps < 45 ? 'warn' : 'good'}`}>
            {metrics.renderFps} FPS
          </span>
        </div>
        <div className="metric-chip">
          <span className="metric-label">E2E Latency</span>
          <span
            className={`metric-value ${
              metrics.e2eLatencyMs > 200 ? 'crit' : metrics.e2eLatencyMs > 80 ? 'warn' : ''
            }`}
          >
            {metrics.e2eLatencyMs} ms
          </span>
        </div>
        <div className="metric-chip">
          <span className="metric-label">Pkt Drop</span>
          <span className={`metric-value ${metrics.droppedPackets > 0 ? 'warn' : ''}`}>
            {metrics.droppedPackets}
          </span>
        </div>
      </div>

      <div className="top-actions">
        {connectionMode !== 'LIVE_WS' && (
          <button type="button" className="btn btn-cyan" onClick={onReconnect}>
            CONNECT WS
          </button>
        )}
        <button type="button" className="btn" onClick={onResetFleet}>
          RESET FLEET
        </button>
      </div>
    </header>
  );
}
