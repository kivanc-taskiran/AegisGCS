export type FlightMode = 'AUTO' | 'LOITER' | 'RTL' | 'EMERGENCY_LAND';

export type AlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export type AlertCode =
  | 'LOW_BATTERY'
  | 'CRITICAL_BATTERY'
  | 'GEOFENCE_BREACH'
  | 'ATTITUDE_ENVELOPE'
  | 'LOW_ALTITUDE'
  | 'LINK_DEGRADED'
  | 'PACKET_TIMEOUT'
  | 'GPS_DEGRADED';

export type FaultType =
  | 'BATTERY_DRAIN'
  | 'GPS_SPOOF'
  | 'ATTITUDE_UPSET'
  | 'LINK_LOSS'
  | 'CLEAR_FAULTS';

export interface GeoPoint {
  lat: number;
  lon: number;
}

/** Local East-North-Up (ENU) coordinates in meters relative to GCS home origin. */
export interface Position2D {
  x: number;
  y: number;
}

export interface Waypoint {
  id: string;
  x: number;
  y: number;
  altitude: number;
  speed?: number;
  label?: string;
}

export interface Attitude {
  /** Roll angle in degrees (-180 to +180, positive = right wing down). */
  roll: number;
  /** Pitch angle in degrees (-90 to +90, positive = nose up). */
  pitch: number;
  /** Yaw / magnetic heading in degrees (0 to 360, 0 = North, 90 = East). */
  yaw: number;
}

export interface VehicleFaultState {
  batteryDrainMultiplier: number;
  gpsDegraded: boolean;
  attitudeUpset: boolean;
  linkLoss: boolean;
}

export interface VehicleState {
  id: string;
  callsign: string;
  role: string;
  mode: FlightMode;
  position: Position2D;
  geo: GeoPoint;
  /** Altitude Above Ground Level (AGL) in meters. */
  altitude: number;
  targetAltitude: number;
  /** Indicated airspeed in m/s. */
  airspeed: number;
  /** Groundspeed in m/s. */
  groundspeed: number;
  /** Climb (+) or sink (-) rate in m/s. */
  verticalSpeed: number;
  /** True heading in degrees [0, 360). */
  heading: number;
  attitude: Attitude;
  /** Remaining battery state of charge [0, 100]. */
  batteryPct: number;
  /** 6S LiPo pack voltage in Volts. */
  batteryVoltage: number;
  /** Received signal strength indicator in dBm. */
  rssi: number;
  /** Normalized RF link quality [0, 100]. */
  linkQuality: number;
  gpsSatellites: number;
  gpsHdop: number;
  waypoints: Waypoint[];
  activeWaypointIndex: number;
  homePosition: Position2D;
  distanceToHome: number;
  faults: VehicleFaultState;
}

export interface AlertEvent {
  id: string;
  vehicleId: string;
  code: AlertCode;
  severity: AlertSeverity;
  message: string;
  timestamp: number;
  acknowledged: boolean;
  value?: number;
  threshold?: number;
}

export interface NetworkFaultConfig {
  /** Probability [0, 0.5] of dropping an outgoing telemetry packet. */
  packetDropRate: number;
  /** Artificial one-way latency in milliseconds [0, 500]. */
  latencyMs: number;
  /** Random jitter in milliseconds [0, 50]. */
  jitterMs: number;
}

export type GeofencePolygon = Position2D[];

export interface TelemetryFrame {
  seq: number;
  timestamp: number;
  simTimeSec: number;
  tickRateHz: number;
  vehicles: VehicleState[];
  alerts: AlertEvent[];
  geofence: GeofencePolygon;
  networkConfig: NetworkFaultConfig;
}

export type OperatorCommand =
  | {
      type: 'ADD_WAYPOINT';
      vehicleId: string;
      waypoint: Omit<Waypoint, 'id'> & { id?: string };
    }
  | {
      type: 'CLEAR_WAYPOINTS';
      vehicleId: string;
    }
  | {
      type: 'SET_MODE';
      vehicleId: string;
      mode: FlightMode;
    }
  | {
      type: 'INJECT_FAULT';
      vehicleId: string;
      fault: FaultType;
    }
  | {
      type: 'SET_NETWORK_FAULT';
      config: Partial<NetworkFaultConfig>;
    }
  | {
      type: 'RESET_FLEET';
    };

export type ServerMessage =
  | {
      type: 'TELEMETRY';
      frame: TelemetryFrame;
    }
  | {
      type: 'ACK';
      commandType: OperatorCommand['type'];
      ok: boolean;
      message?: string;
    }
  | {
      type: 'SERVER_INFO';
      version: string;
      tickRateHz: number;
    };

export const DEFAULT_HOME_GEO: GeoPoint = {
  lat: 39.8185,
  lon: 32.7962,
};

export const DEFAULT_NETWORK_FAULT_CONFIG: NetworkFaultConfig = {
  packetDropRate: 0,
  latencyMs: 0,
  jitterMs: 0,
};
