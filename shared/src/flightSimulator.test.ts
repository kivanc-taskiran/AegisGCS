import { describe, expect, it } from 'vitest';
import { distance2D } from './geometry.js';
import { FlightSimulator } from './flightSimulator.js';

describe('FlightSimulator', () => {
  it('initializes 3 autonomous UAVs inside the mission geofence with zero initial alerts', () => {
    const sim = new FlightSimulator({ tickRateHz: 60 });
    const frame = sim.getLatestFrame();

    expect(frame.vehicles.map((v) => v.id)).toEqual(['AEGIS-01', 'AEGIS-02', 'AEGIS-03']);
    expect(frame.alerts).toEqual([]);
    expect(frame.geofence.length).toBeGreaterThanOrEqual(4);
  });

  it('advances UAV kinematics and captures waypoints sequentially in AUTO mode', () => {
    const sim = new FlightSimulator({ tickRateHz: 60 });
    const initial = sim.getLatestFrame().vehicles[0]!;
    const startPos = { ...initial.position };

    // Replace AEGIS-01 route with a nearby waypoint directly ahead to verify capture
    sim.applyCommand({ type: 'CLEAR_WAYPOINTS', vehicleId: 'AEGIS-01' });
    sim.applyCommand({
      type: 'ADD_WAYPOINT',
      vehicleId: 'AEGIS-01',
      waypoint: { x: startPos.x + 25, y: startPos.y + 80, altitude: 130, label: 'TEST-1' },
    });
    sim.applyCommand({
      type: 'ADD_WAYPOINT',
      vehicleId: 'AEGIS-01',
      waypoint: { x: startPos.x + 200, y: startPos.y + 80, altitude: 130, label: 'TEST-2' },
    });

    let captured = false;
    for (let i = 0; i < 600; i += 1) {
      const f = sim.step(1 / 60, 1_700_000_000_000 + i * 16);
      const uav = f.vehicles[0]!;
      if (uav.activeWaypointIndex === 1) {
        captured = true;
        break;
      }
    }

    const latest = sim.getLatestFrame().vehicles[0]!;
    expect(distance2D(startPos, latest.position)).toBeGreaterThan(40);
    expect(captured).toBe(true);
    expect(latest.batteryPct).toBeLessThan(initial.batteryPct);
  });

  it('supports RTL navigation toward home and EMERGENCY_LAND descent to 0m AGL', () => {
    const sim = new FlightSimulator({ tickRateHz: 60 });
    const startDist = sim.getLatestFrame().vehicles[0]!.distanceToHome;

    sim.applyCommand({ type: 'SET_MODE', vehicleId: 'AEGIS-01', mode: 'RTL' });
    for (let i = 0; i < 600; i += 1) {
      sim.step(1 / 60);
    }
    const afterRtl = sim.getLatestFrame().vehicles[0]!;
    expect(afterRtl.distanceToHome).toBeLessThan(startDist);

    sim.applyCommand({ type: 'SET_MODE', vehicleId: 'AEGIS-02', mode: 'EMERGENCY_LAND' });
    for (let i = 0; i < 2000; i += 1) {
      sim.step(1 / 60);
    }
    const landed = sim.getLatestFrame().vehicles[1]!;
    expect(landed.altitude).toBeLessThan(1);
    expect(landed.airspeed).toBeLessThan(1);
  });

  it('triggers deterministic failsafe alerts on injected faults and clears them cleanly', () => {
    const sim = new FlightSimulator({ tickRateHz: 60 });

    // Inject battery drain, attitude upset, and link loss on AEGIS-01
    sim.applyCommand({ type: 'INJECT_FAULT', vehicleId: 'AEGIS-01', fault: 'BATTERY_DRAIN' });
    sim.applyCommand({ type: 'INJECT_FAULT', vehicleId: 'AEGIS-01', fault: 'ATTITUDE_UPSET' });
    sim.applyCommand({ type: 'INJECT_FAULT', vehicleId: 'AEGIS-01', fault: 'LINK_LOSS' });

    for (let i = 0; i < 120; i += 1) {
      sim.step(1 / 60);
    }

    const faultFrame = sim.getLatestFrame();
    const aegis1Alerts = faultFrame.alerts.filter((a) => a.vehicleId === 'AEGIS-01');
    const codes = new Set(aegis1Alerts.map((a) => a.code));

    expect(codes.has('LOW_BATTERY') || codes.has('CRITICAL_BATTERY')).toBe(true);
    expect(codes.has('ATTITUDE_ENVELOPE')).toBe(true);
    expect(codes.has('LINK_DEGRADED')).toBe(true);

    // Clear faults and step to allow attitude/telemetry convergence
    sim.applyCommand({ type: 'INJECT_FAULT', vehicleId: 'AEGIS-01', fault: 'CLEAR_FAULTS' });
    for (let i = 0; i < 120; i += 1) {
      sim.step(1 / 60);
    }
    const recoveredAlerts = sim.getLatestFrame().alerts.filter((a) => a.vehicleId === 'AEGIS-01');
    expect(recoveredAlerts).toEqual([]);
  });

  it('drives vehicle out of geofence under GPS_SPOOF fault', () => {
    const sim = new FlightSimulator({ tickRateHz: 60 });
    sim.applyCommand({ type: 'INJECT_FAULT', vehicleId: 'AEGIS-01', fault: 'GPS_SPOOF' });

    let breached = false;
    for (let i = 0; i < 2400; i += 1) {
      const f = sim.step(1 / 60);
      if (f.alerts.some((a) => a.vehicleId === 'AEGIS-01' && a.code === 'GEOFENCE_BREACH')) {
        breached = true;
        break;
      }
    }
    expect(breached).toBe(true);
  });

  it('clamps network fault config and resets fleet cleanly', () => {
    const sim = new FlightSimulator({ tickRateHz: 60 });
    sim.applyCommand({
      type: 'SET_NETWORK_FAULT',
      config: { packetDropRate: 0.99, latencyMs: 9999, jitterMs: 500 },
    });
    expect(sim.getNetworkConfig()).toEqual({
      packetDropRate: 0.5,
      latencyMs: 500,
      jitterMs: 50,
    });

    sim.applyCommand({ type: 'RESET_FLEET' });
    expect(sim.getNetworkConfig()).toEqual({
      packetDropRate: 0,
      latencyMs: 0,
      jitterMs: 0,
    });
    expect(sim.getLatestFrame().simTimeSec).toBe(0);
  });
});
