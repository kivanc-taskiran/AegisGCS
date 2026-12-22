import { describe, expect, it } from 'vitest';
import { AnomalyDetector, sortAlertsBySeverity } from './anomalyDetector.js';
import { DEFAULT_GEOFENCE } from './flightSimulator.js';
import type { VehicleState } from './types.js';

function makeNominalVehicle(overrides: Partial<VehicleState> = {}): VehicleState {
  return {
    id: 'AEGIS-01',
    callsign: 'AEGIS-01',
    role: 'RECON-LEAD',
    mode: 'AUTO',
    position: { x: 0, y: 0 },
    geo: { lat: 39.8185, lon: 32.7962 },
    altitude: 120,
    targetAltitude: 120,
    airspeed: 22,
    groundspeed: 22,
    verticalSpeed: 0,
    heading: 90,
    attitude: { roll: 5, pitch: 2, yaw: 90 },
    batteryPct: 85,
    batteryVoltage: 24.4,
    rssi: -55,
    linkQuality: 90,
    gpsSatellites: 14,
    gpsHdop: 0.8,
    waypoints: [],
    activeWaypointIndex: 0,
    homePosition: { x: 0, y: 0 },
    distanceToHome: 0,
    faults: {
      batteryDrainMultiplier: 1,
      gpsDegraded: false,
      attitudeUpset: false,
      linkLoss: false,
    },
    ...overrides,
  };
}

describe('AnomalyDetector', () => {
  const detector = new AnomalyDetector();
  const now = 1_700_000_000_000;

  it('produces zero alerts for a nominal vehicle inside geofence', () => {
    const alerts = detector.evaluateVehicle(makeNominalVehicle(), DEFAULT_GEOFENCE, now);
    expect(alerts).toEqual([]);
  });

  it('detects LOW_BATTERY warning and CRITICAL_BATTERY escalation', () => {
    const warnAlerts = detector.evaluateVehicle(
      makeNominalVehicle({ batteryPct: 20 }),
      DEFAULT_GEOFENCE,
      now
    );
    expect(warnAlerts.some((a) => a.code === 'LOW_BATTERY' && a.severity === 'WARNING')).toBe(true);

    const critAlerts = detector.evaluateVehicle(
      makeNominalVehicle({ batteryPct: 10 }),
      DEFAULT_GEOFENCE,
      now
    );
    expect(critAlerts.some((a) => a.code === 'CRITICAL_BATTERY' && a.severity === 'CRITICAL')).toBe(true);
    expect(critAlerts.some((a) => a.code === 'LOW_BATTERY')).toBe(false);
  });

  it('detects GEOFENCE_BREACH when position lies outside mission polygon', () => {
    const alerts = detector.evaluateVehicle(
      makeNominalVehicle({ position: { x: 900, y: 800 } }),
      DEFAULT_GEOFENCE,
      now
    );
    expect(alerts.some((a) => a.code === 'GEOFENCE_BREACH' && a.severity === 'CRITICAL')).toBe(true);
  });

  it('detects ATTITUDE_ENVELOPE warnings and critical breaches for roll and pitch', () => {
    const warn = detector.evaluateVehicle(
      makeNominalVehicle({ attitude: { roll: 48, pitch: 5, yaw: 0 } }),
      DEFAULT_GEOFENCE,
      now
    );
    expect(warn.some((a) => a.code === 'ATTITUDE_ENVELOPE' && a.severity === 'WARNING')).toBe(true);

    const crit = detector.evaluateVehicle(
      makeNominalVehicle({ attitude: { roll: -64, pitch: 10, yaw: 0 } }),
      DEFAULT_GEOFENCE,
      now
    );
    expect(crit.some((a) => a.code === 'ATTITUDE_ENVELOPE' && a.severity === 'CRITICAL')).toBe(true);
  });

  it('detects LOW_ALTITUDE floor violation except during controlled EMERGENCY_LAND', () => {
    const lowAlt = detector.evaluateVehicle(
      makeNominalVehicle({ altitude: 10, mode: 'AUTO' }),
      DEFAULT_GEOFENCE,
      now
    );
    expect(lowAlt.some((a) => a.code === 'LOW_ALTITUDE' && a.severity === 'CRITICAL')).toBe(true);

    const landing = detector.evaluateVehicle(
      makeNominalVehicle({ altitude: 8, mode: 'EMERGENCY_LAND' }),
      DEFAULT_GEOFENCE,
      now
    );
    expect(landing.some((a) => a.code === 'LOW_ALTITUDE')).toBe(false);
  });

  it('detects RF link degradation, GNSS degradation, and packet timeout', () => {
    const degraded = detector.evaluateVehicle(
      makeNominalVehicle({ linkQuality: 18, rssi: -96, gpsSatellites: 4, gpsHdop: 5.1 }),
      DEFAULT_GEOFENCE,
      now
    );
    expect(degraded.some((a) => a.code === 'LINK_DEGRADED' && a.severity === 'CRITICAL')).toBe(true);
    expect(degraded.some((a) => a.code === 'GPS_DEGRADED' && a.severity === 'WARNING')).toBe(true);

    expect(detector.evaluatePacketTimeout(now - 500, now)).toBeNull();
    const timeout = detector.evaluatePacketTimeout(now - 2400, now);
    expect(timeout?.code).toBe('PACKET_TIMEOUT');
    expect(timeout?.severity).toBe('CRITICAL');
  });

  it('sorts alerts strictly by severity (CRITICAL > WARNING > INFO)', () => {
    const sorted = sortAlertsBySeverity([
      { id: '1', vehicleId: 'A', code: 'GPS_DEGRADED', severity: 'WARNING', message: 'w', timestamp: 100, acknowledged: false },
      { id: '2', vehicleId: 'A', code: 'LOW_BATTERY', severity: 'INFO', message: 'i', timestamp: 200, acknowledged: false },
      { id: '3', vehicleId: 'A', code: 'GEOFENCE_BREACH', severity: 'CRITICAL', message: 'c', timestamp: 50, acknowledged: false },
    ]);
    expect(sorted.map((a) => a.severity)).toEqual(['CRITICAL', 'WARNING', 'INFO']);
  });
});
