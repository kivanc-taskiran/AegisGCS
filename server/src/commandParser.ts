import type { FaultType, FlightMode, OperatorCommand } from '@aegis-gcs/shared';

const VALID_MODES = new Set<FlightMode>(['AUTO', 'LOITER', 'RTL', 'EMERGENCY_LAND']);
const VALID_FAULTS = new Set<FaultType>([
  'BATTERY_DRAIN',
  'GPS_SPOOF',
  'ATTITUDE_UPSET',
  'LINK_LOSS',
  'CLEAR_FAULTS',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function parseOperatorCommand(raw: string): OperatorCommand | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    return null;
  }

  switch (parsed.type) {
    case 'RESET_FLEET':
      return { type: 'RESET_FLEET' };

    case 'CLEAR_WAYPOINTS':
      if (typeof parsed.vehicleId !== 'string' || parsed.vehicleId.length === 0) return null;
      return { type: 'CLEAR_WAYPOINTS', vehicleId: parsed.vehicleId };

    case 'SET_MODE':
      if (
        typeof parsed.vehicleId !== 'string' ||
        typeof parsed.mode !== 'string' ||
        !VALID_MODES.has(parsed.mode as FlightMode)
      ) {
        return null;
      }
      return {
        type: 'SET_MODE',
        vehicleId: parsed.vehicleId,
        mode: parsed.mode as FlightMode,
      };

    case 'INJECT_FAULT':
      if (
        typeof parsed.vehicleId !== 'string' ||
        typeof parsed.fault !== 'string' ||
        !VALID_FAULTS.has(parsed.fault as FaultType)
      ) {
        return null;
      }
      return {
        type: 'INJECT_FAULT',
        vehicleId: parsed.vehicleId,
        fault: parsed.fault as FaultType,
      };

    case 'ADD_WAYPOINT': {
      if (typeof parsed.vehicleId !== 'string' || !isRecord(parsed.waypoint)) return null;
      const wp = parsed.waypoint;
      if (!isFiniteNumber(wp.x) || !isFiniteNumber(wp.y) || !isFiniteNumber(wp.altitude)) {
        return null;
      }
      return {
        type: 'ADD_WAYPOINT',
        vehicleId: parsed.vehicleId,
        waypoint: {
          id: typeof wp.id === 'string' ? wp.id : undefined,
          x: wp.x,
          y: wp.y,
          altitude: wp.altitude,
          speed: isFiniteNumber(wp.speed) ? wp.speed : undefined,
          label: typeof wp.label === 'string' ? wp.label : undefined,
        },
      };
    }

    case 'SET_NETWORK_FAULT': {
      if (!isRecord(parsed.config)) return null;
      const cfg = parsed.config;
      return {
        type: 'SET_NETWORK_FAULT',
        config: {
          packetDropRate: isFiniteNumber(cfg.packetDropRate) ? cfg.packetDropRate : undefined,
          latencyMs: isFiniteNumber(cfg.latencyMs) ? cfg.latencyMs : undefined,
          jitterMs: isFiniteNumber(cfg.jitterMs) ? cfg.jitterMs : undefined,
        },
      };
    }

    default:
      return null;
  }
}
