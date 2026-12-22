import type { AlertEvent, FlightMode, VehicleState } from '@aegis-gcs/shared';

interface FleetRosterPanelProps {
  vehicles: VehicleState[];
  alerts: AlertEvent[];
  selectedVehicleId: string;
  isReplay: boolean;
  onSelectVehicle: (vehicleId: string) => void;
  onSetMode: (vehicleId: string, mode: FlightMode) => void;
  onClearWaypoints: (vehicleId: string) => void;
}

const FLIGHT_MODES: { mode: FlightMode; label: string; styleClass: string }[] = [
  { mode: 'AUTO', label: 'AUTO', styleClass: 'btn-emerald' },
  { mode: 'LOITER', label: 'LOITER', styleClass: 'btn-cyan' },
  { mode: 'RTL', label: 'RTL', styleClass: 'btn-amber' },
  { mode: 'EMERGENCY_LAND', label: 'EMERG LAND', styleClass: 'btn-crimson' },
];

export function FleetRosterPanel({
  vehicles,
  alerts,
  selectedVehicleId,
  isReplay,
  onSelectVehicle,
  onSetMode,
  onClearWaypoints,
}: FleetRosterPanelProps) {
  const selected = vehicles.find((v) => v.id === selectedVehicleId) ?? vehicles[0];

  return (
    <section className="panel" style={{ flex: 1 }}>
      <div className="panel-header">
        <span className="panel-title">Fleet Roster & C2</span>
        <span className="panel-meta mono">{vehicles.length} ACTIVE UAVs</span>
      </div>

      <div className="panel-body">
        {vehicles.map((v) => {
          const isSelected = v.id === selectedVehicleId;
          const hasCritical = alerts.some(
            (a) => a.vehicleId === v.id && a.severity === 'CRITICAL'
          );
          const battColor =
            v.batteryPct <= 15
              ? 'var(--crimson)'
              : v.batteryPct <= 30
                ? 'var(--amber)'
                : 'var(--emerald)';

          return (
            <div
              key={v.id}
              role="button"
              tabIndex={0}
              className={`uav-card ${isSelected ? 'selected' : ''} ${hasCritical ? 'has-critical' : ''}`}
              onClick={() => onSelectVehicle(v.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') onSelectVehicle(v.id);
              }}
            >
              <div className="uav-card-top">
                <div>
                  <div className="uav-callsign mono">{v.callsign}</div>
                  <div className="uav-role mono">{v.role}</div>
                </div>
                <span className={`mode-pill mono ${v.mode}`}>
                  {v.mode === 'EMERGENCY_LAND' ? 'E-LAND' : v.mode}
                </span>
              </div>

              <div className="uav-stats-grid mono">
                <div className="uav-stat">
                  <span className="uav-stat-label">ALT</span>
                  <span className="uav-stat-val">{v.altitude.toFixed(0)} m</span>
                </div>
                <div className="uav-stat">
                  <span className="uav-stat-label">IAS</span>
                  <span className="uav-stat-val">{v.airspeed.toFixed(1)} m/s</span>
                </div>
                <div className="uav-stat">
                  <span className="uav-stat-label">HDG</span>
                  <span className="uav-stat-val">
                    {String(Math.round(v.heading) % 360).padStart(3, '0')}°
                  </span>
                </div>
                <div className="uav-stat">
                  <span className="uav-stat-label">LINK</span>
                  <span
                    className="uav-stat-val"
                    style={{
                      color:
                        v.linkQuality <= 30
                          ? 'var(--crimson)'
                          : v.linkQuality <= 60
                            ? 'var(--amber)'
                            : 'var(--text-primary)',
                    }}
                  >
                    {Math.round(v.linkQuality)}%
                  </span>
                </div>
                <div className="uav-stat">
                  <span className="uav-stat-label">GNSS</span>
                  <span className="uav-stat-val">{v.gpsSatellites} SAT</span>
                </div>
                <div className="uav-stat">
                  <span className="uav-stat-label">BATT</span>
                  <span className="uav-stat-val" style={{ color: battColor }}>
                    {v.batteryPct.toFixed(0)}%
                  </span>
                </div>
              </div>

              <div className="battery-bar-track">
                <div
                  className="battery-bar-fill"
                  style={{ width: `${Math.max(0, Math.min(100, v.batteryPct))}%`, background: battColor }}
                />
              </div>
            </div>
          );
        })}

        {selected && (
          <div
            style={{
              marginTop: 12,
              paddingTop: 10,
              borderTop: '1px solid var(--border-subtle)',
            }}
          >
            <div
              className="mono"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 10,
                color: 'var(--text-secondary)',
                marginBottom: 6,
              }}
            >
              <span>COMMAND DECK • {selected.callsign}</span>
              <span>{selected.batteryVoltage.toFixed(1)}V • {selected.waypoints.length} WP</span>
            </div>

            <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 8 }}>
              POS {selected.geo.lat.toFixed(5)}°N, {selected.geo.lon.toFixed(5)}°E • HOME{' '}
              {Math.round(selected.distanceToHome)}m
            </div>

            <div className="command-grid">
              {FLIGHT_MODES.map(({ mode, label, styleClass }) => (
                <button
                  key={mode}
                  type="button"
                  disabled={isReplay}
                  className={`btn ${selected.mode === mode ? 'btn-active' : styleClass}`}
                  onClick={() => onSetMode(selected.id, mode)}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={isReplay || selected.waypoints.length === 0}
              className="btn"
              style={{ width: '100%', marginTop: 6 }}
              onClick={() => onClearWaypoints(selected.id)}
            >
              CLEAR ROUTE ({selected.waypoints.length} WAYPOINTS)
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
