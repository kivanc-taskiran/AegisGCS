import type { AlertEvent, FaultType, NetworkFaultConfig } from '@aegis-gcs/shared';

interface FaultAndAlertsPanelProps {
  selectedVehicleId: string;
  networkConfig: NetworkFaultConfig;
  alerts: AlertEvent[];
  isReplay: boolean;
  onUpdateNetworkFault: (config: Partial<NetworkFaultConfig>) => void;
  onInjectFault: (vehicleId: string, fault: FaultType) => void;
}

export function FaultAndAlertsPanel({
  selectedVehicleId,
  networkConfig,
  alerts,
  isReplay,
  onUpdateNetworkFault,
  onInjectFault,
}: FaultAndAlertsPanelProps) {
  const packetDropPct = Math.round(networkConfig.packetDropRate * 100);

  return (
    <>
      <section className="panel" style={{ flexShrink: 0 }}>
        <div className="panel-header">
          <span className="panel-title">Fault Injection Lab</span>
          <span className="panel-meta mono">TARGET: {selectedVehicleId}</span>
        </div>

        <div className="panel-body">
          <div className="slider-row">
            <div className="slider-header mono">
              <span>PACKET LOSS RATE</span>
              <span style={{ color: packetDropPct > 0 ? 'var(--amber)' : 'var(--cyan)' }}>
                {packetDropPct}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={50}
              step={1}
              disabled={isReplay}
              className="tactical-slider"
              value={packetDropPct}
              onChange={(e) =>
                onUpdateNetworkFault({ packetDropRate: Number(e.target.value) / 100 })
              }
            />
          </div>

          <div className="slider-row">
            <div className="slider-header mono">
              <span>ARTIFICIAL LATENCY</span>
              <span style={{ color: networkConfig.latencyMs > 0 ? 'var(--amber)' : 'var(--cyan)' }}>
                {Math.round(networkConfig.latencyMs)} ms
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={500}
              step={10}
              disabled={isReplay}
              className="tactical-slider"
              value={Math.round(networkConfig.latencyMs)}
              onChange={(e) => onUpdateNetworkFault({ latencyMs: Number(e.target.value) })}
            />
          </div>

          <div className="fault-buttons">
            <button
              type="button"
              disabled={isReplay}
              className="btn btn-crimson"
              onClick={() => onInjectFault(selectedVehicleId, 'BATTERY_DRAIN')}
            >
              BATTERY FAULT
            </button>
            <button
              type="button"
              disabled={isReplay}
              className="btn btn-amber"
              onClick={() => onInjectFault(selectedVehicleId, 'GPS_SPOOF')}
            >
              GPS SPOOF
            </button>
            <button
              type="button"
              disabled={isReplay}
              className="btn btn-crimson"
              onClick={() => onInjectFault(selectedVehicleId, 'ATTITUDE_UPSET')}
            >
              ATTITUDE UPSET
            </button>
            <button
              type="button"
              disabled={isReplay}
              className="btn btn-amber"
              onClick={() => onInjectFault(selectedVehicleId, 'LINK_LOSS')}
            >
              RF LINK LOSS
            </button>
          </div>

          <button
            type="button"
            disabled={isReplay}
            className="btn btn-emerald"
            style={{ width: '100%', marginTop: 6 }}
            onClick={() => {
              onInjectFault(selectedVehicleId, 'CLEAR_FAULTS');
              onUpdateNetworkFault({ packetDropRate: 0, latencyMs: 0, jitterMs: 0 });
            }}
          >
            CLEAR FAULTS & RESTORE LINK
          </button>
        </div>
      </section>

      <section className="panel" style={{ flex: 1 }}>
        <div className="panel-header">
          <span className="panel-title">Failsafe Alerts</span>
          <span
            className="panel-meta mono"
            style={{ color: alerts.length > 0 ? 'var(--crimson)' : 'var(--emerald)' }}
          >
            {alerts.length > 0 ? `${alerts.length} ACTIVE` : 'NOMINAL'}
          </span>
        </div>

        <div className="panel-body">
          {alerts.length === 0 ? (
            <div className="nominal-banner mono">ALL FLEET SYSTEMS NOMINAL</div>
          ) : (
            <div className="alert-list">
              {alerts.map((alert) => (
                <div key={alert.id} className={`alert-item ${alert.severity}`}>
                  <div className="alert-item-head mono">
                    <span className="alert-code">
                      [{alert.severity}] {alert.code}
                    </span>
                    <span style={{ color: 'var(--text-secondary)', fontSize: 10 }}>
                      {alert.vehicleId}
                    </span>
                  </div>
                  <div className="alert-msg">{alert.message}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
