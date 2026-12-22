import { AnomalyDetector, type AnomalyThresholds } from './anomalyDetector.js';
import {
  bearingDeg,
  clamp,
  distance2D,
  localToGeo,
  normalizeAngleDeg,
  shortestAngleDiffDeg,
} from './geometry.js';
import {
  DEFAULT_HOME_GEO,
  DEFAULT_NETWORK_FAULT_CONFIG,
  type FaultType,
  type FlightMode,
  type GeofencePolygon,
  type GeoPoint,
  type NetworkFaultConfig,
  type OperatorCommand,
  type Position2D,
  type TelemetryFrame,
  type VehicleState,
  type Waypoint,
} from './types.js';

const GRAVITY_M_S2 = 9.81;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const WAYPOINT_CAPTURE_RADIUS_M = 18;

export const DEFAULT_GEOFENCE: GeofencePolygon = [
  { x: -620, y: 420 },
  { x: -240, y: 540 },
  { x: 340, y: 520 },
  { x: 650, y: 310 },
  { x: 640, y: -280 },
  { x: 260, y: -500 },
  { x: -340, y: -490 },
  { x: -640, y: -210 },
];

interface InternalVehicle {
  state: VehicleState;
  cruiseSpeed: number;
  maxTurnRateDegSec: number;
  loiterCenter: Position2D;
  loiterRadius: number;
  phaseOffset: number;
  waypointSeq: number;
}

export interface FlightSimulatorOptions {
  tickRateHz?: number;
  homeGeo?: GeoPoint;
  geofence?: GeofencePolygon;
  anomalyThresholds?: Partial<AnomalyThresholds>;
}

/**
 * Deterministic 60Hz multi-UAV physics, guidance, and fault-injection engine.
 * Designed to execute identically in Node.js (WebSocket server) and browser
 * (offline simulation fallback).
 */
export class FlightSimulator {
  readonly tickRateHz: number;
  private readonly homeGeo: GeoPoint;
  private readonly geofence: GeofencePolygon;
  private readonly anomalyDetector: AnomalyDetector;
  private vehicles: InternalVehicle[] = [];
  private networkConfig: NetworkFaultConfig = { ...DEFAULT_NETWORK_FAULT_CONFIG };
  private seq = 0;
  private simTimeSec = 0;
  private lastFrame: TelemetryFrame;

  constructor(options: FlightSimulatorOptions = {}) {
    this.tickRateHz = options.tickRateHz ?? 60;
    this.homeGeo = options.homeGeo ?? DEFAULT_HOME_GEO;
    this.geofence = options.geofence ? options.geofence.map((p) => ({ ...p })) : DEFAULT_GEOFENCE.map((p) => ({ ...p }));
    this.anomalyDetector = new AnomalyDetector(options.anomalyThresholds);
    this.vehicles = this.createInitialFleet();
    this.lastFrame = this.buildFrame(Date.now());
  }

  getNetworkConfig(): NetworkFaultConfig {
    return { ...this.networkConfig };
  }

  getGeofence(): GeofencePolygon {
    return this.geofence.map((p) => ({ ...p }));
  }

  getLatestFrame(): TelemetryFrame {
    return this.lastFrame;
  }

  resetFleet(nowMs: number = Date.now()): TelemetryFrame {
    this.vehicles = this.createInitialFleet();
    this.simTimeSec = 0;
    this.networkConfig = { ...DEFAULT_NETWORK_FAULT_CONFIG };
    this.lastFrame = this.buildFrame(nowMs);
    return this.lastFrame;
  }

  /**
   * Advances simulation physics by `dtSec` seconds (clamped for stability)
   * and returns an immutable snapshot TelemetryFrame.
   */
  step(dtSec: number = 1 / this.tickRateHz, nowMs: number = Date.now()): TelemetryFrame {
    const dt = clamp(dtSec, 0.001, 0.1);
    this.simTimeSec += dt;
    this.seq += 1;

    for (const internal of this.vehicles) {
      this.stepVehicle(internal, dt);
    }

    this.lastFrame = this.buildFrame(nowMs);
    return this.lastFrame;
  }

  applyCommand(command: OperatorCommand): { ok: boolean; message: string } {
    switch (command.type) {
      case 'RESET_FLEET': {
        this.resetFleet();
        return { ok: true, message: 'Fleet reset to nominal mission state' };
      }
      case 'SET_NETWORK_FAULT': {
        if (typeof command.config.packetDropRate === 'number') {
          this.networkConfig.packetDropRate = clamp(command.config.packetDropRate, 0, 0.5);
        }
        if (typeof command.config.latencyMs === 'number') {
          this.networkConfig.latencyMs = clamp(command.config.latencyMs, 0, 500);
        }
        if (typeof command.config.jitterMs === 'number') {
          this.networkConfig.jitterMs = clamp(command.config.jitterMs, 0, 50);
        }
        return { ok: true, message: 'Network fault parameters updated' };
      }
      case 'ADD_WAYPOINT': {
        const v = this.findVehicle(command.vehicleId);
        if (!v) return { ok: false, message: `Unknown vehicle ${command.vehicleId}` };
        v.waypointSeq += 1;
        const wp: Waypoint = {
          id: command.waypoint.id ?? `${v.state.id}-WP-${v.waypointSeq}`,
          x: clamp(command.waypoint.x, -1200, 1200),
          y: clamp(command.waypoint.y, -1200, 1200),
          altitude: clamp(command.waypoint.altitude, 25, 350),
          speed: command.waypoint.speed ?? v.cruiseSpeed,
          label: command.waypoint.label ?? `WP-${v.waypointSeq}`,
        };
        v.state.waypoints.push(wp);
        if (v.state.waypoints.length === 1) {
          v.state.activeWaypointIndex = 0;
        }
        if (v.state.mode === 'LOITER') {
          v.state.mode = 'AUTO';
        }
        return { ok: true, message: `Added ${wp.label} to ${v.state.id}` };
      }
      case 'CLEAR_WAYPOINTS': {
        const v = this.findVehicle(command.vehicleId);
        if (!v) return { ok: false, message: `Unknown vehicle ${command.vehicleId}` };
        v.state.waypoints = [];
        v.state.activeWaypointIndex = 0;
        if (v.state.mode === 'AUTO') {
          v.state.mode = 'LOITER';
          v.loiterCenter = { ...v.state.position };
        }
        return { ok: true, message: `Cleared waypoints for ${v.state.id}` };
      }
      case 'SET_MODE': {
        const v = this.findVehicle(command.vehicleId);
        if (!v) return { ok: false, message: `Unknown vehicle ${command.vehicleId}` };
        this.setVehicleMode(v, command.mode);
        return { ok: true, message: `${v.state.id} mode set to ${command.mode}` };
      }
      case 'INJECT_FAULT': {
        const v = this.findVehicle(command.vehicleId);
        if (!v) return { ok: false, message: `Unknown vehicle ${command.vehicleId}` };
        this.injectFault(v, command.fault);
        return { ok: true, message: `Fault ${command.fault} applied to ${v.state.id}` };
      }
    }
  }

  private findVehicle(vehicleId: string): InternalVehicle | undefined {
    return this.vehicles.find((v) => v.state.id === vehicleId);
  }

  private setVehicleMode(internal: InternalVehicle, mode: FlightMode): void {
    internal.state.mode = mode;
    if (mode === 'LOITER') {
      internal.loiterCenter = { ...internal.state.position };
    } else if (mode === 'RTL') {
      internal.state.targetAltitude = Math.max(85, internal.state.altitude);
    } else if (mode === 'EMERGENCY_LAND') {
      internal.state.targetAltitude = 0;
    } else if (mode === 'AUTO' && internal.state.waypoints.length > 0) {
      const wp = internal.state.waypoints[internal.state.activeWaypointIndex];
      if (wp) internal.state.targetAltitude = wp.altitude;
    }
  }

  private injectFault(internal: InternalVehicle, fault: FaultType): void {
    const s = internal.state;
    switch (fault) {
      case 'BATTERY_DRAIN':
        s.faults.batteryDrainMultiplier = 22;
        s.batteryPct = Math.min(s.batteryPct, 21);
        break;
      case 'GPS_SPOOF':
        s.faults.gpsDegraded = true;
        s.gpsSatellites = 3;
        s.gpsHdop = 6.8;
        break;
      case 'ATTITUDE_UPSET':
        s.faults.attitudeUpset = true;
        break;
      case 'LINK_LOSS':
        s.faults.linkLoss = true;
        break;
      case 'CLEAR_FAULTS':
        s.faults = {
          batteryDrainMultiplier: 1,
          gpsDegraded: false,
          attitudeUpset: false,
          linkLoss: false,
        };
        s.gpsSatellites = 14;
        s.gpsHdop = 0.8;
        if (s.batteryPct < 30) {
          s.batteryPct = 78;
        }
        break;
    }
  }

  private stepVehicle(internal: InternalVehicle, dt: number): void {
    const s = internal.state;
    let desiredHeading = s.heading;
    let desiredSpeed = internal.cruiseSpeed;
    let desiredAltitude = s.targetAltitude;

    if (s.mode === 'AUTO') {
      const wp = s.waypoints[s.activeWaypointIndex];
      if (wp) {
        const distToWp = distance2D(s.position, wp);
        if (distToWp <= WAYPOINT_CAPTURE_RADIUS_M) {
          s.activeWaypointIndex = (s.activeWaypointIndex + 1) % s.waypoints.length;
        }
        const activeWp = s.waypoints[s.activeWaypointIndex] ?? wp;
        desiredHeading = bearingDeg(s.position, activeWp);
        desiredSpeed = activeWp.speed ?? internal.cruiseSpeed;
        desiredAltitude = activeWp.altitude;
      } else {
        // Fallback orbit when waypoint list is empty
        s.mode = 'LOITER';
        internal.loiterCenter = { ...s.position };
      }
    }

    if (s.mode === 'LOITER') {
      const dx = s.position.x - internal.loiterCenter.x;
      const dy = s.position.y - internal.loiterCenter.y;
      const dist = Math.hypot(dx, dy);
      const radialBearing = bearingDeg(internal.loiterCenter, s.position);
      const tangentHeading = normalizeAngleDeg(radialBearing + 90);
      const radiusError = clamp((dist - internal.loiterRadius) / internal.loiterRadius, -1, 1);
      desiredHeading = normalizeAngleDeg(tangentHeading + radiusError * 52);
      desiredSpeed = internal.cruiseSpeed * 0.82;
    } else if (s.mode === 'RTL') {
      const distHome = distance2D(s.position, s.homePosition);
      if (distHome < 24) {
        internal.loiterCenter = { ...s.homePosition };
        s.mode = 'LOITER';
      } else {
        desiredHeading = bearingDeg(s.position, s.homePosition);
        desiredSpeed = internal.cruiseSpeed * 0.92;
        desiredAltitude = 85;
      }
    } else if (s.mode === 'EMERGENCY_LAND') {
      desiredSpeed = s.altitude > 1 ? 5.5 : 0;
      desiredAltitude = 0;
    }

    // GPS spoofing fault injects an outward heading bias to push vehicle toward geofence boundary
    if (s.faults.gpsDegraded) {
      const outwardHeading = bearingDeg({ x: 0, y: 0 }, s.position);
      desiredHeading = outwardHeading;
      desiredSpeed = internal.cruiseSpeed * 1.25;
      s.gpsSatellites = 3;
      s.gpsHdop = Number((6.4 + Math.sin(this.simTimeSec * 2.1 + internal.phaseOffset) * 0.5).toFixed(1));
    } else {
      s.gpsSatellites = 13 + Math.round(Math.sin(this.simTimeSec * 0.25 + internal.phaseOffset));
      s.gpsHdop = Number((0.8 + Math.abs(Math.sin(this.simTimeSec * 0.4 + internal.phaseOffset)) * 0.25).toFixed(2));
    }

    s.targetAltitude = desiredAltitude;

    // Smooth airspeed & heading dynamics
    const speedLerp = clamp(dt * 1.8, 0, 1);
    s.airspeed += (desiredSpeed - s.airspeed) * speedLerp;

    const headingError = shortestAngleDiffDeg(s.heading, desiredHeading);
    const commandedTurnRate = clamp(
      headingError * 1.65,
      -internal.maxTurnRateDegSec,
      internal.maxTurnRateDegSec
    );
    const effectiveTurnRate = s.mode === 'EMERGENCY_LAND' ? 0 : commandedTurnRate;
    s.heading = normalizeAngleDeg(s.heading + effectiveTurnRate * dt);

    // Subtle deterministic atmospheric wind & gusts
    const windX = Math.sin(this.simTimeSec * 0.35 + internal.phaseOffset) * 1.4;
    const windY = Math.cos(this.simTimeSec * 0.28 + internal.phaseOffset) * 1.1;

    const headingRad = s.heading * DEG_TO_RAD;
    const vx = Math.sin(headingRad) * s.airspeed + (s.airspeed > 0.5 ? windX : 0);
    const vy = Math.cos(headingRad) * s.airspeed + (s.airspeed > 0.5 ? windY : 0);

    s.position.x += vx * dt;
    s.position.y += vy * dt;
    s.groundspeed = Math.hypot(vx, vy);
    s.geo = localToGeo(s.position, this.homeGeo);
    s.distanceToHome = distance2D(s.position, s.homePosition);

    // Altitude & vertical speed dynamics
    const altError = desiredAltitude - s.altitude;
    const maxClimbRate = s.mode === 'EMERGENCY_LAND' ? 4.2 : 6.0;
    const targetVs = s.mode === 'EMERGENCY_LAND'
      ? (s.altitude > 0.2 ? -3.8 : 0)
      : clamp(altError * 0.55, -maxClimbRate, maxClimbRate);
    s.verticalSpeed += (targetVs - s.verticalSpeed) * clamp(dt * 2.5, 0, 1);
    s.altitude = Math.max(0, s.altitude + s.verticalSpeed * dt);

    // Coordinated bank angle physics: tan(phi) = v * omega / g
    const omegaRad = effectiveTurnRate * DEG_TO_RAD;
    const coordinatedRoll = clamp(
      Math.atan2(s.airspeed * omegaRad, GRAVITY_M_S2) * RAD_TO_DEG,
      -34,
      34
    );
    const pitchFromClimb = clamp(
      Math.atan2(s.verticalSpeed, Math.max(s.airspeed, 6)) * RAD_TO_DEG * 1.35,
      -18,
      18
    );

    const microTurbulenceRoll = Math.sin(this.simTimeSec * 3.1 + internal.phaseOffset) * 0.7;
    const microTurbulencePitch = Math.cos(this.simTimeSec * 2.4 + internal.phaseOffset) * 0.45;

    let targetRoll = coordinatedRoll + microTurbulenceRoll;
    let targetPitch = pitchFromClimb + microTurbulencePitch;

    if (s.faults.attitudeUpset) {
      targetRoll = 63 + Math.sin(this.simTimeSec * 4.5 + internal.phaseOffset) * 5;
      targetPitch = 34 + Math.cos(this.simTimeSec * 3.7 + internal.phaseOffset) * 4;
    }

    const attLerp = clamp(dt * 4.5, 0, 1);
    s.attitude.roll += (targetRoll - s.attitude.roll) * attLerp;
    s.attitude.pitch += (targetPitch - s.attitude.pitch) * attLerp;
    s.attitude.yaw = s.heading;

    // Battery discharge model (nominal ~0.045%/sec + climb load, amplified during fault)
    const climbFactor = s.verticalSpeed > 0 ? s.verticalSpeed * 0.008 : 0;
    const airFactor = s.altitude > 0.2 ? 0.045 + climbFactor : 0.004;
    s.batteryPct = clamp(
      s.batteryPct - airFactor * s.faults.batteryDrainMultiplier * dt,
      0,
      100
    );
    // 6S LiPo curve: 25.2V at 100%, ~19.8V at 0%
    s.batteryVoltage = Number((19.8 + (s.batteryPct / 100) * 5.4).toFixed(2));

    // Free-space RF path loss model + link loss fault
    if (s.faults.linkLoss) {
      s.rssi = -98 + Math.sin(this.simTimeSec * 6.0 + internal.phaseOffset) * 2.5;
      s.linkQuality = clamp(14 + Math.sin(this.simTimeSec * 5.0) * 4, 4, 22);
    } else {
      const slantRange = Math.hypot(s.distanceToHome, s.altitude);
      const pathLoss = clamp(slantRange * 0.036, 0, 38);
      const rfNoise = Math.sin(this.simTimeSec * 1.9 + internal.phaseOffset) * 1.2;
      s.rssi = clamp(-48 - pathLoss + rfNoise, -105, -42);
      s.linkQuality = clamp(100 - (Math.abs(s.rssi + 48) / 48) * 75, 10, 100);
    }
  }

  private buildFrame(timestamp: number): TelemetryFrame {
    const vehicleSnapshots = this.vehicles.map(({ state }) => this.cloneVehicle(state));
    const alerts = this.anomalyDetector.evaluateFleet(vehicleSnapshots, this.geofence, timestamp);

    return {
      seq: this.seq,
      timestamp,
      simTimeSec: Number(this.simTimeSec.toFixed(3)),
      tickRateHz: this.tickRateHz,
      vehicles: vehicleSnapshots,
      alerts,
      geofence: this.geofence.map((p) => ({ ...p })),
      networkConfig: { ...this.networkConfig },
    };
  }

  private cloneVehicle(v: VehicleState): VehicleState {
    return {
      ...v,
      position: { ...v.position },
      geo: { ...v.geo },
      attitude: { ...v.attitude },
      homePosition: { ...v.homePosition },
      faults: { ...v.faults },
      waypoints: v.waypoints.map((wp) => ({ ...wp })),
    };
  }

  private createInitialFleet(): InternalVehicle[] {
    const uav1Waypoints: Waypoint[] = [
      { id: 'AEGIS-01-WP-1', x: -380, y: 280, altitude: 120, speed: 23, label: 'NORTH-WEST' },
      { id: 'AEGIS-01-WP-2', x: 340, y: 310, altitude: 130, speed: 23, label: 'NORTH-EAST' },
      { id: 'AEGIS-01-WP-3', x: 430, y: -220, altitude: 115, speed: 22, label: 'SOUTH-EAST' },
      { id: 'AEGIS-01-WP-4', x: -340, y: -260, altitude: 120, speed: 22, label: 'SOUTH-WEST' },
    ];

    const uav2Waypoints: Waypoint[] = [
      { id: 'AEGIS-02-WP-1', x: 0, y: 240, altitude: 95, speed: 19, label: 'ALPHA' },
      { id: 'AEGIS-02-WP-2', x: 250, y: 0, altitude: 100, speed: 19, label: 'BRAVO' },
      { id: 'AEGIS-02-WP-3', x: 0, y: -240, altitude: 90, speed: 19, label: 'CHARLIE' },
      { id: 'AEGIS-02-WP-4', x: -250, y: 0, altitude: 95, speed: 19, label: 'DELTA' },
    ];

    const uav3Waypoints: Waypoint[] = [
      { id: 'AEGIS-03-WP-1', x: -160, y: 120, altitude: 165, speed: 16, label: 'RELAY-N' },
      { id: 'AEGIS-03-WP-2', x: 160, y: 120, altitude: 165, speed: 16, label: 'RELAY-E' },
      { id: 'AEGIS-03-WP-3', x: 160, y: -120, altitude: 170, speed: 16, label: 'RELAY-S' },
      { id: 'AEGIS-03-WP-4', x: -160, y: -120, altitude: 165, speed: 16, label: 'RELAY-W' },
    ];

    return [
      this.makeVehicle({
        id: 'AEGIS-01',
        callsign: 'AEGIS-01',
        role: 'RECON-LEAD',
        position: { x: -310, y: -120 },
        altitude: 120,
        heading: 15,
        cruiseSpeed: 23,
        maxTurnRateDegSec: 32,
        batteryPct: 92,
        waypoints: uav1Waypoints,
        phaseOffset: 0.4,
      }),
      this.makeVehicle({
        id: 'AEGIS-02',
        callsign: 'AEGIS-02',
        role: 'ESCORT-WING',
        position: { x: 140, y: 145 },
        altitude: 95,
        heading: 135,
        cruiseSpeed: 19,
        maxTurnRateDegSec: 36,
        batteryPct: 86,
        waypoints: uav2Waypoints,
        activeWaypointIndex: 1,
        phaseOffset: 2.1,
      }),
      this.makeVehicle({
        id: 'AEGIS-03',
        callsign: 'AEGIS-03',
        role: 'RELAY-OVERWATCH',
        position: { x: 40, y: -115 },
        altitude: 165,
        heading: 270,
        cruiseSpeed: 16,
        maxTurnRateDegSec: 26,
        batteryPct: 96,
        waypoints: uav3Waypoints,
        activeWaypointIndex: 3,
        phaseOffset: 4.3,
      }),
    ];
  }

  private makeVehicle(spec: {
    id: string;
    callsign: string;
    role: string;
    position: Position2D;
    altitude: number;
    heading: number;
    cruiseSpeed: number;
    maxTurnRateDegSec: number;
    batteryPct: number;
    waypoints: Waypoint[];
    activeWaypointIndex?: number;
    phaseOffset: number;
  }): InternalVehicle {
    const homePosition: Position2D = { x: 0, y: 0 };
    return {
      cruiseSpeed: spec.cruiseSpeed,
      maxTurnRateDegSec: spec.maxTurnRateDegSec,
      loiterCenter: { ...spec.position },
      loiterRadius: 95,
      phaseOffset: spec.phaseOffset,
      waypointSeq: spec.waypoints.length,
      state: {
        id: spec.id,
        callsign: spec.callsign,
        role: spec.role,
        mode: 'AUTO',
        position: { ...spec.position },
        geo: localToGeo(spec.position, this.homeGeo),
        altitude: spec.altitude,
        targetAltitude: spec.altitude,
        airspeed: spec.cruiseSpeed,
        groundspeed: spec.cruiseSpeed,
        verticalSpeed: 0,
        heading: spec.heading,
        attitude: { roll: 0, pitch: 0, yaw: spec.heading },
        batteryPct: spec.batteryPct,
        batteryVoltage: Number((19.8 + (spec.batteryPct / 100) * 5.4).toFixed(2)),
        rssi: -54,
        linkQuality: 92,
        gpsSatellites: 14,
        gpsHdop: 0.85,
        waypoints: spec.waypoints.map((w) => ({ ...w })),
        activeWaypointIndex: spec.activeWaypointIndex ?? 0,
        homePosition,
        distanceToHome: distance2D(spec.position, homePosition),
        faults: {
          batteryDrainMultiplier: 1,
          gpsDegraded: false,
          attitudeUpset: false,
          linkLoss: false,
        },
      },
    };
  }
}
