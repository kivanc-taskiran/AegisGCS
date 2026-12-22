import { DEFAULT_HOME_GEO, type GeofencePolygon, type GeoPoint, type Position2D } from './types.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EARTH_RADIUS_M = 6_371_000;

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function normalizeAngleDeg(deg: number): number {
  const normalized = deg % 360;
  return normalized < 0 ? normalized + 360 : normalized;
}

/** Returns signed shortest angular difference in (-180, 180]. */
export function shortestAngleDiffDeg(fromDeg: number, toDeg: number): number {
  let diff = normalizeAngleDeg(toDeg) - normalizeAngleDeg(fromDeg);
  if (diff > 180) diff -= 360;
  if (diff <= -180) diff += 360;
  return diff;
}

export function distance2D(a: Position2D, b: Position2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.hypot(dx, dy);
}

/**
 * Bearing in aerospace navigation convention:
 * 0 deg = North (+y), 90 deg = East (+x), 180 deg = South (-y), 270 deg = West (-x).
 */
export function bearingDeg(from: Position2D, to: Position2D): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return normalizeAngleDeg(Math.atan2(dx, dy) * RAD_TO_DEG);
}

/**
 * Deterministic ray-casting point-in-polygon check.
 * Points strictly inside return true; points outside return false.
 */
export function pointInPolygon(point: Position2D, polygon: GeofencePolygon): boolean {
  const n = polygon.length;
  if (n < 3) return true;

  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;

    const intersects =
      pi.y > point.y !== pj.y > point.y &&
      point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x;

    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

/** Converts local ENU meters (x = East, y = North) to WGS84 lat/lon around an origin. */
export function localToGeo(pos: Position2D, origin: GeoPoint = DEFAULT_HOME_GEO): GeoPoint {
  const dLat = (pos.y / EARTH_RADIUS_M) * RAD_TO_DEG;
  const cosLat = Math.cos(origin.lat * DEG_TO_RAD);
  const dLon = (pos.x / (EARTH_RADIUS_M * Math.max(cosLat, 1e-6))) * RAD_TO_DEG;
  return {
    lat: Number((origin.lat + dLat).toFixed(6)),
    lon: Number((origin.lon + dLon).toFixed(6)),
  };
}
