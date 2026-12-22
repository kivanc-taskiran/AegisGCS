import { useCallback, useEffect, useRef, useState, type MouseEvent, type MutableRefObject } from 'react';
import type { Position2D, TelemetryFrame, VehicleState } from '@aegis-gcs/shared';

interface TacticalMapCanvasProps {
  frameRef: MutableRefObject<TelemetryFrame>;
  trailsRef: MutableRefObject<Map<string, Position2D[]>>;
  selectedVehicleId: string;
  isReplay: boolean;
  onSelectVehicle: (vehicleId: string) => void;
  onAddWaypoint: (vehicleId: string, x: number, y: number) => void;
}

const WORLD_SPAN_M = 1650; // Visible world diameter in meters
const DEG_TO_RAD = Math.PI / 180;

const UAV_COLORS: Record<string, string> = {
  'AEGIS-01': '#00e5ff',
  'AEGIS-02': '#10b981',
  'AEGIS-03': '#a78bfa',
};

function getMapTransform(w: number, h: number) {
  const scale = Math.min(w, h) / WORLD_SPAN_M;
  const cx = w * 0.5;
  const cy = h * 0.5;
  return {
    scale,
    toScreen: (p: Position2D) => ({
      x: cx + p.x * scale,
      y: cy - p.y * scale,
    }),
    toWorld: (sx: number, sy: number): Position2D => ({
      x: (sx - cx) / scale,
      y: (cy - sy) / scale,
    }),
  };
}

function drawTacticalMap(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: TelemetryFrame,
  trails: Map<string, Position2D[]>,
  selectedVehicleId: string,
  hoverWorld: Position2D | null,
  timeMs: number
): void {
  const { scale, toScreen } = getMapTransform(w, h);
  const cx = w * 0.5;
  const cy = h * 0.5;

  // Background
  ctx.fillStyle = '#050a12';
  ctx.fillRect(0, 0, w, h);

  // Subtle tactical grid (200m spacing)
  ctx.strokeStyle = 'rgba(27, 45, 70, 0.45)';
  ctx.lineWidth = 1;
  const gridStepM = 200;
  for (let gx = -1200; gx <= 1200; gx += gridStepM) {
    const sx = cx + gx * scale;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, h);
    ctx.stroke();
  }
  for (let gy = -1200; gy <= 1200; gy += gridStepM) {
    const sy = cy - gy * scale;
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(w, sy);
    ctx.stroke();
  }

  // Concentric range rings (250m, 500m, 750m)
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.fillStyle = 'rgba(110, 140, 175, 0.65)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const radiusM of [250, 500, 750]) {
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.12)';
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(cx, cy, radiusM * scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillText(`${radiusM}m`, cx + 4, cy - radiusM * scale - 6);
  }

  // Geofence Corridor Polygon
  const hasGeofenceBreach = frame.alerts.some((a) => a.code === 'GEOFENCE_BREACH');
  if (frame.geofence.length >= 3) {
    ctx.save();
    ctx.beginPath();
    frame.geofence.forEach((pt, idx) => {
      const s = toScreen(pt);
      if (idx === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.closePath();

    const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.008);
    ctx.fillStyle = hasGeofenceBreach
      ? `rgba(255, 59, 92, ${0.06 + pulse * 0.08})`
      : 'rgba(0, 229, 255, 0.04)';
    ctx.fill();

    ctx.strokeStyle = hasGeofenceBreach
      ? `rgba(255, 59, 92, ${0.7 + pulse * 0.3})`
      : 'rgba(0, 229, 255, 0.45)';
    ctx.lineWidth = hasGeofenceBreach ? 2 : 1.3;
    ctx.setLineDash([8, 5]);
    ctx.stroke();
    ctx.restore();
  }

  // GCS Home Base Origin Marker
  ctx.save();
  ctx.strokeStyle = '#ffb300';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx - 8, cy);
  ctx.lineTo(cx + 8, cy);
  ctx.moveTo(cx, cy - 8);
  ctx.lineTo(cx, cy + 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#ffb300';
  ctx.font = '700 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('GCS HOME', cx + 10, cy + 3);
  ctx.restore();

  // Flight Trails per UAV
  for (const v of frame.vehicles) {
    const trail = trails.get(v.id);
    if (!trail || trail.length < 2) continue;
    const color = UAV_COLORS[v.id] ?? '#00e5ff';
    const isSelected = v.id === selectedVehicleId;

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = isSelected ? 1.8 : 1.1;
    ctx.globalAlpha = isSelected ? 0.55 : 0.25;
    ctx.beginPath();
    trail.forEach((pt, idx) => {
      const s = toScreen(pt);
      if (idx === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.stroke();
    ctx.restore();
  }

  // Waypoint Routes & Markers
  for (const v of frame.vehicles) {
    const isSelected = v.id === selectedVehicleId;
    if (v.waypoints.length === 0) continue;
    const color = UAV_COLORS[v.id] ?? '#00e5ff';

    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = isSelected ? 0.72 : 0.22;
    ctx.lineWidth = isSelected ? 1.5 : 1;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    v.waypoints.forEach((wp, idx) => {
      const s = toScreen(wp);
      if (idx === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    if (v.waypoints.length > 2) {
      const first = toScreen(v.waypoints[0]!);
      ctx.lineTo(first.x, first.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Active leg line from UAV to current target waypoint
    const activeWp = v.waypoints[v.activeWaypointIndex];
    if (activeWp && v.mode === 'AUTO') {
      const uavScreen = toScreen(v.position);
      const wpScreen = toScreen(activeWp);
      ctx.globalAlpha = isSelected ? 0.85 : 0.3;
      ctx.beginPath();
      ctx.moveTo(uavScreen.x, uavScreen.y);
      ctx.lineTo(wpScreen.x, wpScreen.y);
      ctx.stroke();
    }

    // Waypoint diamonds
    v.waypoints.forEach((wp, idx) => {
      const s = toScreen(wp);
      const isActiveWp = idx === v.activeWaypointIndex && v.mode === 'AUTO';
      ctx.globalAlpha = isSelected ? 0.95 : 0.35;
      ctx.fillStyle = isActiveWp ? '#ffb300' : '#0b1526';
      ctx.strokeStyle = isActiveWp ? '#ffb300' : color;
      ctx.lineWidth = 1.4;

      ctx.beginPath();
      ctx.moveTo(s.x, s.y - 5);
      ctx.lineTo(s.x + 5, s.y);
      ctx.lineTo(s.x, s.y + 5);
      ctx.lineTo(s.x - 5, s.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      if (isSelected) {
        ctx.fillStyle = isActiveWp ? '#ffb300' : '#c7dcf5';
        ctx.font = '600 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`W${idx + 1}`, s.x + 7, s.y - 3);
      }
    });
    ctx.restore();
  }

  // Hover Waypoint Crosshair Preview
  if (hoverWorld) {
    const hs = toScreen(hoverWorld);
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hs.x - 9, hs.y);
    ctx.lineTo(hs.x + 9, hs.y);
    ctx.moveTo(hs.x, hs.y - 9);
    ctx.lineTo(hs.x, hs.y + 9);
    ctx.stroke();
    ctx.restore();
  }

  // Draw UAV Fleet Icons & Heading Vectors
  for (const v of frame.vehicles) {
    drawUavSymbol(ctx, v, toScreen(v.position), v.id === selectedVehicleId, frame, timeMs);
  }

  // Compass Rose Indicator (Top Right)
  ctx.save();
  ctx.fillStyle = 'rgba(142, 164, 194, 0.8)';
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('N', w - 22, 18);
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.5)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(w - 22, 23);
  ctx.lineTo(w - 22, 37);
  ctx.moveTo(w - 26, 27);
  ctx.lineTo(w - 22, 23);
  ctx.lineTo(w - 18, 27);
  ctx.stroke();
  ctx.restore();
}

function drawUavSymbol(
  ctx: CanvasRenderingContext2D,
  v: VehicleState,
  pos: { x: number; y: number },
  isSelected: boolean,
  frame: TelemetryFrame,
  timeMs: number
): void {
  const hasCritical = frame.alerts.some(
    (a) => a.vehicleId === v.id && a.severity === 'CRITICAL'
  );
  const color = hasCritical ? '#ff3b5c' : (UAV_COLORS[v.id] ?? '#00e5ff');
  const hdgRad = v.heading * DEG_TO_RAD;

  ctx.save();
  ctx.translate(pos.x, pos.y);

  // Pulsing selection ring
  if (isSelected) {
    const pulse = 15 + Math.sin(timeMs * 0.007) * 2.5;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.arc(0, 0, pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Forward velocity / heading vector
  const vecLen = 22 + v.airspeed * 0.85;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.globalAlpha = 0.7;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(Math.sin(hdgRad) * vecLen, -Math.cos(hdgRad) * vecLen);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Rotated UAV Delta Airframe
  ctx.save();
  ctx.rotate(hdgRad);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#050a12';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.lineTo(9, 8);
  ctx.lineTo(0, 4);
  ctx.lineTo(-9, 8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Tactical Datablock Tag
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = color;
  ctx.fillText(v.callsign, 13, -12);

  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.fillStyle = '#c2d7f0';
  ctx.fillText(`${Math.round(v.altitude)}m • ${v.airspeed.toFixed(0)}m/s`, 13, 0);

  ctx.restore();
}

export function TacticalMapCanvas({
  frameRef,
  trailsRef,
  selectedVehicleId,
  isReplay,
  onSelectVehicle,
  onAddWaypoint,
}: TacticalMapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const selectedIdRef = useRef(selectedVehicleId);
  selectedIdRef.current = selectedVehicleId;

  const hoverWorldRef = useRef<Position2D | null>(null);
  const [hoverLabel, setHoverLabel] = useState<string>('HOVER MAP TO PLOT WAYPOINT');

  useEffect(() => {
    let rafId = 0;

    const render = (timeMs: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.max(1, Math.round(rect.width * dpr));
        const targetH = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          drawTacticalMap(
            ctx,
            rect.width,
            rect.height,
            frameRef.current,
            trailsRef.current,
            selectedIdRef.current,
            hoverWorldRef.current,
            timeMs
          );
          ctx.restore();
        }
      }
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [frameRef, trailsRef]);

  const handleMouseMove = useCallback((e: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const { toWorld } = getMapTransform(rect.width, rect.height);
    const world = toWorld(sx, sy);
    hoverWorldRef.current = world;
    const range = Math.round(Math.hypot(world.x, world.y));
    setHoverLabel(`X ${Math.round(world.x)}m  Y ${Math.round(world.y)}m  RNG ${range}m`);
  }, []);

  const handleMouseLeave = useCallback(() => {
    hoverWorldRef.current = null;
    setHoverLabel('HOVER MAP TO PLOT WAYPOINT');
  }, []);

  const handleClick = useCallback(
    (e: MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const { toScreen, toWorld } = getMapTransform(rect.width, rect.height);

      // Select UAV if clicked directly near its icon
      const frame = frameRef.current;
      for (const v of frame.vehicles) {
        const vs = toScreen(v.position);
        if (Math.hypot(vs.x - sx, vs.y - sy) <= 18) {
          onSelectVehicle(v.id);
          return;
        }
      }

      if (isReplay) return;

      const world = toWorld(sx, sy);
      onAddWaypoint(selectedIdRef.current, Math.round(world.x), Math.round(world.y));
    },
    [frameRef, isReplay, onAddWaypoint, onSelectVehicle]
  );

  return (
    <section className="panel" style={{ flex: 1 }}>
      <div className="panel-header">
        <span className="panel-title">Tactical Airspace Map</span>
        <span className="panel-meta mono">
          {isReplay ? 'REPLAY VIEW (READ-ONLY)' : `CLICK MAP → ADD WAYPOINT (${selectedVehicleId})`}
        </span>
      </div>
      <div className="canvas-wrapper">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          onClick={handleClick}
          style={{ cursor: isReplay ? 'default' : 'crosshair' }}
          aria-label="Interactive Tactical UAV Map"
        />
        <div className="map-overlay-hint mono">
          CLICK UAV TO SELECT • CLICK AIRSPACE TO APPEND WAYPOINT
        </div>
        <div className="map-overlay-coords mono">{hoverLabel}</div>
      </div>
    </section>
  );
}
