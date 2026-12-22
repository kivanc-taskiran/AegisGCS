import { pointInPolygon } from './geometry.js';
import type {
  AlertEvent,
  AlertSeverity,
  GeofencePolygon,
  VehicleState,
} from './types.js';

export interface AnomalyThresholds {
  lowBatteryPct: number;
  criticalBatteryPct: number;
  warningRollDeg: number;
  criticalRollDeg: number;
  warningPitchDeg: number;
  criticalPitchDeg: number;
  warningAltitudeM: number;
  criticalAltitudeM: number;
  warningLinkQualityPct: number;
  criticalLinkQualityPct: number;
  minGpsSatellites: number;
  maxGpsHdop: number;
  packetTimeoutMs: number;
}

export const DEFAULT_ANOMALY_THRESHOLDS: AnomalyThresholds = {
  lowBatteryPct: 25,
  criticalBatteryPct: 12,
  warningRollDeg: 45,
  criticalRollDeg: 60,
  warningPitchDeg: 28,
  criticalPitchDeg: 40,
  warningAltitudeM: 25,
  criticalAltitudeM: 12,
  warningLinkQualityPct: 55,
  criticalLinkQualityPct: 25,
  minGpsSatellites: 6,
  maxGpsHdop: 3.5,
  packetTimeoutMs: 1500,
};

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  CRITICAL: 3,
  WARNING: 2,
  INFO: 1,
};

export function sortAlertsBySeverity(alerts: readonly AlertEvent[]): AlertEvent[] {
  return [...alerts].sort((a, b) => {
    const rankDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (rankDiff !== 0) return rankDiff;
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Deterministic mission-critical anomaly and failsafe rule evaluator.
 * Produces repeatable alerts purely from vehicle telemetry state and thresholds.
 */
export class AnomalyDetector {
  readonly thresholds: AnomalyThresholds;

  constructor(thresholds: Partial<AnomalyThresholds> = {}) {
    this.thresholds = {
      ...DEFAULT_ANOMALY_THRESHOLDS,
      ...thresholds,
    };
  }

  evaluateVehicle(
    vehicle: VehicleState,
    geofence: GeofencePolygon,
    timestamp: number
  ): AlertEvent[] {
    const alerts: AlertEvent[] = [];
    const t = this.thresholds;

    // 1. Battery state of charge failsafe rules
    if (vehicle.batteryPct <= t.criticalBatteryPct) {
      alerts.push({
        id: `${vehicle.id}:CRITICAL_BATTERY`,
        vehicleId: vehicle.id,
        code: 'CRITICAL_BATTERY',
        severity: 'CRITICAL',
        message: `Critical battery (${vehicle.batteryPct.toFixed(1)}%) — immediate RTL/Land required`,
        timestamp,
        acknowledged: false,
        value: Number(vehicle.batteryPct.toFixed(1)),
        threshold: t.criticalBatteryPct,
      });
    } else if (vehicle.batteryPct <= t.lowBatteryPct) {
      alerts.push({
        id: `${vehicle.id}:LOW_BATTERY`,
        vehicleId: vehicle.id,
        code: 'LOW_BATTERY',
        severity: 'WARNING',
        message: `Low battery reserve (${vehicle.batteryPct.toFixed(1)}%)`,
        timestamp,
        acknowledged: false,
        value: Number(vehicle.batteryPct.toFixed(1)),
        threshold: t.lowBatteryPct,
      });
    }

    // 2. Geofence corridor containment rule
    if (geofence.length >= 3 && !pointInPolygon(vehicle.position, geofence)) {
      alerts.push({
        id: `${vehicle.id}:GEOFENCE_BREACH`,
        vehicleId: vehicle.id,
        code: 'GEOFENCE_BREACH',
        severity: 'CRITICAL',
        message: `Geofence corridor violation at (${Math.round(vehicle.position.x)}m, ${Math.round(vehicle.position.y)}m)`,
        timestamp,
        acknowledged: false,
      });
    }

    // 3. Attitude flight-envelope protection (roll & pitch)
    const absRoll = Math.abs(vehicle.attitude.roll);
    const absPitch = Math.abs(vehicle.attitude.pitch);
    if (absRoll >= t.criticalRollDeg || absPitch >= t.criticalPitchDeg) {
      alerts.push({
        id: `${vehicle.id}:ATTITUDE_ENVELOPE`,
        vehicleId: vehicle.id,
        code: 'ATTITUDE_ENVELOPE',
        severity: 'CRITICAL',
        message: `Flight envelope breach (Roll ${vehicle.attitude.roll.toFixed(1)}°, Pitch ${vehicle.attitude.pitch.toFixed(1)}°)`,
        timestamp,
        acknowledged: false,
        value: Number(Math.max(absRoll, absPitch).toFixed(1)),
        threshold: absRoll >= t.criticalRollDeg ? t.criticalRollDeg : t.criticalPitchDeg,
      });
    } else if (absRoll >= t.warningRollDeg || absPitch >= t.warningPitchDeg) {
      alerts.push({
        id: `${vehicle.id}:ATTITUDE_ENVELOPE`,
        vehicleId: vehicle.id,
        code: 'ATTITUDE_ENVELOPE',
        severity: 'WARNING',
        message: `Excessive attitude angle (Roll ${vehicle.attitude.roll.toFixed(1)}°, Pitch ${vehicle.attitude.pitch.toFixed(1)}°)`,
        timestamp,
        acknowledged: false,
        value: Number(Math.max(absRoll, absPitch).toFixed(1)),
        threshold: absRoll >= t.warningRollDeg ? t.warningRollDeg : t.warningPitchDeg,
      });
    }

    // 4. Minimum safe altitude floor (bypassed during controlled EMERGENCY_LAND touchdown)
    if (vehicle.mode !== 'EMERGENCY_LAND') {
      if (vehicle.altitude < t.criticalAltitudeM) {
        alerts.push({
          id: `${vehicle.id}:LOW_ALTITUDE`,
          vehicleId: vehicle.id,
          code: 'LOW_ALTITUDE',
          severity: 'CRITICAL',
          message: `Critical terrain clearance (${vehicle.altitude.toFixed(1)}m AGL)`,
          timestamp,
          acknowledged: false,
          value: Number(vehicle.altitude.toFixed(1)),
          threshold: t.criticalAltitudeM,
        });
      } else if (vehicle.altitude < t.warningAltitudeM) {
        alerts.push({
          id: `${vehicle.id}:LOW_ALTITUDE`,
          vehicleId: vehicle.id,
          code: 'LOW_ALTITUDE',
          severity: 'WARNING',
          message: `Low altitude floor warning (${vehicle.altitude.toFixed(1)}m AGL)`,
          timestamp,
          acknowledged: false,
          value: Number(vehicle.altitude.toFixed(1)),
          threshold: t.warningAltitudeM,
        });
      }
    }

    // 5. RF Link quality degradation
    if (vehicle.linkQuality <= t.criticalLinkQualityPct) {
      alerts.push({
        id: `${vehicle.id}:LINK_DEGRADED`,
        vehicleId: vehicle.id,
        code: 'LINK_DEGRADED',
        severity: 'CRITICAL',
        message: `Critical RF link degradation (${Math.round(vehicle.linkQuality)}% / ${Math.round(vehicle.rssi)} dBm)`,
        timestamp,
        acknowledged: false,
        value: Math.round(vehicle.linkQuality),
        threshold: t.criticalLinkQualityPct,
      });
    } else if (vehicle.linkQuality <= t.warningLinkQualityPct) {
      alerts.push({
        id: `${vehicle.id}:LINK_DEGRADED`,
        vehicleId: vehicle.id,
        code: 'LINK_DEGRADED',
        severity: 'WARNING',
        message: `Weak datalink signal (${Math.round(vehicle.linkQuality)}% / ${Math.round(vehicle.rssi)} dBm)`,
        timestamp,
        acknowledged: false,
        value: Math.round(vehicle.linkQuality),
        threshold: t.warningLinkQualityPct,
      });
    }

    // 6. GNSS / GPS health
    if (vehicle.gpsSatellites < t.minGpsSatellites || vehicle.gpsHdop > t.maxGpsHdop) {
      alerts.push({
        id: `${vehicle.id}:GPS_DEGRADED`,
        vehicleId: vehicle.id,
        code: 'GPS_DEGRADED',
        severity: 'WARNING',
        message: `GNSS degradation (${vehicle.gpsSatellites} sats, HDOP ${vehicle.gpsHdop.toFixed(1)})`,
        timestamp,
        acknowledged: false,
        value: vehicle.gpsSatellites,
        threshold: t.minGpsSatellites,
      });
    }

    return alerts;
  }

  evaluateFleet(
    vehicles: readonly VehicleState[],
    geofence: GeofencePolygon,
    timestamp: number
  ): AlertEvent[] {
    const allAlerts: AlertEvent[] = [];
    for (const vehicle of vehicles) {
      allAlerts.push(...this.evaluateVehicle(vehicle, geofence, timestamp));
    }
    return sortAlertsBySeverity(allAlerts);
  }

  /** Evaluates datalink packet heartbeat timeout at the GCS receiver level. */
  evaluatePacketTimeout(
    lastFrameTimestamp: number,
    nowMs: number,
    timeoutMs: number = this.thresholds.packetTimeoutMs
  ): AlertEvent | null {
    const elapsedMs = nowMs - lastFrameTimestamp;
    if (elapsedMs > timeoutMs) {
      return {
        id: 'GCS:PACKET_TIMEOUT',
        vehicleId: 'GCS-LINK',
        code: 'PACKET_TIMEOUT',
        severity: 'CRITICAL',
        message: `Telemetry stream timeout (${Math.round(elapsedMs)}ms since last frame)`,
        timestamp: nowMs,
        acknowledged: false,
        value: Math.round(elapsedMs),
        threshold: timeoutMs,
      };
    }
    return null;
  }
}
