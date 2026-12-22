import { useCallback, useMemo, useState } from 'react';
import type { FaultType, FlightMode, NetworkFaultConfig } from '@aegis-gcs/shared';
import { useTelemetryEngine } from './hooks/useTelemetryEngine';
import { TopStatusBar } from './components/TopStatusBar';
import { FleetRosterPanel } from './components/FleetRosterPanel';
import { TacticalMapCanvas } from './components/TacticalMapCanvas';
import { PrimaryFlightDisplay } from './components/PrimaryFlightDisplay';
import { FaultAndAlertsPanel } from './components/FaultAndAlertsPanel';
import { ReplayControlBar } from './components/ReplayControlBar';

export function App() {
  const engine = useTelemetryEngine();
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('AEGIS-01');

  const criticalAlertCount = useMemo(
    () => engine.activeAlerts.filter((a) => a.severity === 'CRITICAL').length,
    [engine.activeAlerts]
  );

  const handleAddWaypoint = useCallback(
    (vehicleId: string, x: number, y: number) => {
      const currentVehicle = engine.frameRef.current.vehicles.find((v) => v.id === vehicleId);
      const altitude = currentVehicle ? Math.max(60, Math.round(currentVehicle.altitude)) : 110;
      engine.sendCommand({
        type: 'ADD_WAYPOINT',
        vehicleId,
        waypoint: { x, y, altitude },
      });
    },
    [engine]
  );

  const handleSetMode = useCallback(
    (vehicleId: string, mode: FlightMode) => {
      engine.sendCommand({ type: 'SET_MODE', vehicleId, mode });
    },
    [engine]
  );

  const handleClearWaypoints = useCallback(
    (vehicleId: string) => {
      engine.sendCommand({ type: 'CLEAR_WAYPOINTS', vehicleId });
    },
    [engine]
  );

  const handleInjectFault = useCallback(
    (vehicleId: string, fault: FaultType) => {
      engine.sendCommand({ type: 'INJECT_FAULT', vehicleId, fault });
    },
    [engine]
  );

  const handleUpdateNetworkFault = useCallback(
    (config: Partial<NetworkFaultConfig>) => {
      engine.sendCommand({ type: 'SET_NETWORK_FAULT', config });
    },
    [engine]
  );

  const handleResetFleet = useCallback(() => {
    if (engine.replay.active) engine.exitReplay();
    engine.sendCommand({ type: 'RESET_FLEET' });
  }, [engine]);

  return (
    <div className="cockpit-shell">
      <TopStatusBar
        connectionMode={engine.connectionMode}
        isReplay={engine.replay.active}
        simTimeSec={engine.displayFrame.simTimeSec}
        metrics={engine.metrics}
        criticalAlertCount={criticalAlertCount}
        onReconnect={engine.reconnectWs}
        onResetFleet={handleResetFleet}
      />

      <main className="cockpit-main">
        <div className="column-stack">
          <FleetRosterPanel
            vehicles={engine.displayFrame.vehicles}
            alerts={engine.activeAlerts}
            selectedVehicleId={selectedVehicleId}
            isReplay={engine.replay.active}
            onSelectVehicle={setSelectedVehicleId}
            onSetMode={handleSetMode}
            onClearWaypoints={handleClearWaypoints}
          />
        </div>

        <div className="column-stack">
          <TacticalMapCanvas
            frameRef={engine.frameRef}
            trailsRef={engine.trailsRef}
            selectedVehicleId={selectedVehicleId}
            isReplay={engine.replay.active}
            onSelectVehicle={setSelectedVehicleId}
            onAddWaypoint={handleAddWaypoint}
          />
        </div>

        <div className="column-stack">
          <PrimaryFlightDisplay
            frameRef={engine.frameRef}
            selectedVehicleId={selectedVehicleId}
          />
          <FaultAndAlertsPanel
            selectedVehicleId={selectedVehicleId}
            networkConfig={engine.displayFrame.networkConfig}
            alerts={engine.activeAlerts}
            isReplay={engine.replay.active}
            onUpdateNetworkFault={handleUpdateNetworkFault}
            onInjectFault={handleInjectFault}
          />
        </div>
      </main>

      <ReplayControlBar
        replay={engine.replay}
        metrics={engine.metrics}
        currentSeq={engine.displayFrame.seq}
        currentSimTimeSec={engine.displayFrame.simTimeSec}
        onEnterReplay={engine.enterReplay}
        onExitReplay={engine.exitReplay}
        onTogglePlay={engine.toggleReplayPlay}
        onSetSpeed={engine.setReplaySpeed}
        onScrub={engine.scrubReplay}
      />
    </div>
  );
}
