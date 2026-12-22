import { useEffect, useRef, type MutableRefObject } from 'react';
import type { TelemetryFrame, VehicleState } from '@aegis-gcs/shared';

interface PrimaryFlightDisplayProps {
  frameRef: MutableRefObject<TelemetryFrame>;
  selectedVehicleId: string;
}

const DEG_TO_RAD = Math.PI / 180;
const CARDINALS: Record<number, string> = {
  0: 'N',
  45: 'NE',
  90: 'E',
  135: 'SE',
  180: 'S',
  225: 'SW',
  270: 'W',
  315: 'NW',
};

function drawPrimaryFlightDisplay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  vehicle: VehicleState,
  hasEnvelopeAlert: boolean,
  hasAltAlert: boolean
): void {
  const cx = w * 0.5;
  const cy = h * 0.52;
  const pxPerDegPitch = h / 56;
  const rollRad = vehicle.attitude.roll * DEG_TO_RAD;
  const pitchOffset = vehicle.attitude.pitch * pxPerDegPitch;

  ctx.clearRect(0, 0, w, h);

  // 1. Artificial Horizon (Sky & Terrain rotated by -roll, shifted by pitch)
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();

  ctx.translate(cx, cy);
  ctx.rotate(-rollRad);
  ctx.translate(0, pitchOffset);

  const extent = Math.hypot(w, h) * 1.5;

  const skyGrad = ctx.createLinearGradient(0, -extent * 0.45, 0, 0);
  skyGrad.addColorStop(0, '#071b33');
  skyGrad.addColorStop(0.65, '#123e6b');
  skyGrad.addColorStop(1, '#1d6294');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-extent, -extent, extent * 2, extent);

  const groundGrad = ctx.createLinearGradient(0, 0, 0, extent * 0.45);
  groundGrad.addColorStop(0, '#5a3d22');
  groundGrad.addColorStop(0.45, '#332214');
  groundGrad.addColorStop(1, '#18100a');
  ctx.fillStyle = groundGrad;
  ctx.fillRect(-extent, 0, extent * 2, extent);

  // Crisp Horizon Reference Line
  ctx.strokeStyle = '#e6f7ff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-extent, 0);
  ctx.lineTo(extent, 0);
  ctx.stroke();

  // 2. Pitch Ladder (-40 to +40 deg in 5 deg steps)
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';

  for (let deg = -40; deg <= 40; deg += 5) {
    if (deg === 0) continue;
    const y = -deg * pxPerDegPitch;
    if (Math.abs(y + pitchOffset) > h * 0.34) continue;

    const isMajor = deg % 10 === 0;
    const halfLen = isMajor ? 34 : 18;

    ctx.strokeStyle = deg > 0 ? 'rgba(230, 247, 255, 0.85)' : 'rgba(255, 200, 140, 0.85)';
    ctx.lineWidth = isMajor ? 1.6 : 1.1;
    ctx.setLineDash(deg < 0 ? [5, 3] : []);

    ctx.beginPath();
    ctx.moveTo(-halfLen, y);
    ctx.lineTo(-10, y);
    ctx.moveTo(10, y);
    ctx.lineTo(halfLen, y);
    ctx.stroke();

    // Winglet ticks pointing toward horizon
    ctx.setLineDash([]);
    if (isMajor) {
      const tickDir = deg > 0 ? 5 : -5;
      ctx.beginPath();
      ctx.moveTo(-halfLen, y);
      ctx.lineTo(-halfLen, y + tickDir);
      ctx.moveTo(halfLen, y);
      ctx.lineTo(halfLen, y + tickDir);
      ctx.stroke();

      ctx.fillStyle = 'rgba(230, 247, 255, 0.9)';
      const label = `${Math.abs(deg)}`;
      ctx.textAlign = 'right';
      ctx.fillText(label, -halfLen - 5, y);
      ctx.textAlign = 'left';
      ctx.fillText(label, halfLen + 5, y);
    }
  }
  ctx.restore();

  // 3. Roll Bank Arc (-60 to +60 deg)
  const arcRadius = Math.min(w, h) * 0.34;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = 'rgba(220, 240, 255, 0.72)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, arcRadius, -Math.PI * 0.5 - 60 * DEG_TO_RAD, -Math.PI * 0.5 + 60 * DEG_TO_RAD);
  ctx.stroke();

  const bankMarks = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60];
  for (const angle of bankMarks) {
    const rad = (-90 + angle) * DEG_TO_RAD;
    const outer = arcRadius + (angle === 0 ? 9 : Math.abs(angle) % 30 === 0 ? 7 : 4.5);
    ctx.strokeStyle = Math.abs(angle) >= 45 ? '#ffb300' : 'rgba(230, 247, 255, 0.85)';
    ctx.lineWidth = angle === 0 ? 2 : 1.3;
    ctx.beginPath();
    ctx.moveTo(Math.cos(rad) * arcRadius, Math.sin(rad) * arcRadius);
    ctx.lineTo(Math.cos(rad) * outer, Math.sin(rad) * outer);
    ctx.stroke();
  }

  // Rotating Roll Pointer Triangle
  ctx.save();
  ctx.rotate(-rollRad);
  ctx.fillStyle = hasEnvelopeAlert ? '#ff3b5c' : '#00e5ff';
  ctx.beginPath();
  ctx.moveTo(0, -arcRadius + 1);
  ctx.lineTo(-5.5, -arcRadius + 10);
  ctx.lineTo(5.5, -arcRadius + 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.restore();

  // 4. Fixed Aircraft Reference Reticle (Amber)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = '#ffb300';
  ctx.fillStyle = '#ffb300';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  // Left wing
  ctx.moveTo(-48, 0);
  ctx.lineTo(-16, 0);
  ctx.lineTo(-16, 7);
  // Right wing
  ctx.moveTo(48, 0);
  ctx.lineTo(16, 0);
  ctx.lineTo(16, 7);
  ctx.stroke();
  // Center boresight dot
  ctx.beginPath();
  ctx.arc(0, 0, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 5. Left Airspeed Tape (m/s)
  const tapeWidth = 52;
  const tapeTop = 44;
  const tapeHeight = h - 78;
  const tapeMidY = tapeTop + tapeHeight * 0.5;
  const pxPerMs = 7.5;

  ctx.save();
  ctx.fillStyle = 'rgba(5, 11, 20, 0.72)';
  ctx.fillRect(0, tapeTop, tapeWidth, tapeHeight);
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, tapeTop + 0.5, tapeWidth - 1, tapeHeight - 1);

  ctx.beginPath();
  ctx.rect(0, tapeTop, tapeWidth, tapeHeight);
  ctx.clip();

  const spd = vehicle.airspeed;
  const minSpdTick = Math.max(0, Math.floor((spd - 16) / 2) * 2);
  const maxSpdTick = Math.ceil((spd + 16) / 2) * 2;
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  for (let s = minSpdTick; s <= maxSpdTick; s += 2) {
    const y = tapeMidY - (s - spd) * pxPerMs;
    const isMajor = s % 10 === 0;
    ctx.strokeStyle = 'rgba(210, 232, 255, 0.75)';
    ctx.beginPath();
    ctx.moveTo(tapeWidth, y);
    ctx.lineTo(tapeWidth - (isMajor ? 10 : 6), y);
    ctx.stroke();
    if (s % 4 === 0) {
      ctx.fillStyle = 'rgba(210, 232, 255, 0.85)';
      ctx.fillText(String(s), tapeWidth - 13, y);
    }
  }
  ctx.restore();

  // Airspeed Digital Readout Box
  ctx.fillStyle = '#07111e';
  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth = 1.5;
  ctx.fillRect(2, tapeMidY - 12, tapeWidth - 4, 24);
  ctx.strokeRect(2, tapeMidY - 12, tapeWidth - 4, 24);
  ctx.fillStyle = '#e6f7ff';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(spd.toFixed(1), tapeWidth * 0.5, tapeMidY);
  ctx.fillStyle = '#7b97b8';
  ctx.font = '600 9px "JetBrains Mono", monospace';
  ctx.fillText('IAS m/s', tapeWidth * 0.5, tapeTop - 7);

  // 6. Right Altitude Tape (m AGL) + Vertical Speed Bar
  const altX = w - tapeWidth;
  const pxPerMeter = 3.2;

  ctx.save();
  ctx.fillStyle = 'rgba(5, 11, 20, 0.72)';
  ctx.fillRect(altX, tapeTop, tapeWidth, tapeHeight);
  ctx.strokeStyle = hasAltAlert ? '#ff3b5c' : 'rgba(0, 229, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(altX + 0.5, tapeTop + 0.5, tapeWidth - 1, tapeHeight - 1);

  ctx.beginPath();
  ctx.rect(altX, tapeTop, tapeWidth, tapeHeight);
  ctx.clip();

  const alt = vehicle.altitude;
  const minAltTick = Math.max(0, Math.floor((alt - 45) / 5) * 5);
  const maxAltTick = Math.ceil((alt + 45) / 5) * 5;
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  for (let a = minAltTick; a <= maxAltTick; a += 5) {
    const y = tapeMidY - (a - alt) * pxPerMeter;
    const isMajor = a % 20 === 0;
    ctx.strokeStyle = 'rgba(210, 232, 255, 0.75)';
    ctx.beginPath();
    ctx.moveTo(altX, y);
    ctx.lineTo(altX + (isMajor ? 10 : 6), y);
    ctx.stroke();
    if (a % 10 === 0) {
      ctx.fillStyle = 'rgba(210, 232, 255, 0.85)';
      ctx.fillText(String(a), altX + 13, y);
    }
  }
  ctx.restore();

  // Vertical Speed Trend Indicator next to Altitude Tape
  const vsPx = Math.max(-tapeHeight * 0.4, Math.min(tapeHeight * 0.4, vehicle.verticalSpeed * 9));
  ctx.fillStyle = vehicle.verticalSpeed >= 0 ? '#10b981' : '#ffb300';
  ctx.fillRect(altX - 4, Math.min(tapeMidY, tapeMidY - vsPx), 3, Math.abs(vsPx));

  // Altitude Digital Readout Box
  ctx.fillStyle = '#07111e';
  ctx.strokeStyle = hasAltAlert ? '#ff3b5c' : '#00e5ff';
  ctx.lineWidth = 1.5;
  ctx.fillRect(altX + 2, tapeMidY - 12, tapeWidth - 4, 24);
  ctx.strokeRect(altX + 2, tapeMidY - 12, tapeWidth - 4, 24);
  ctx.fillStyle = hasAltAlert ? '#ff3b5c' : '#e6f7ff';
  ctx.font = '700 12px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(Math.round(alt)), altX + tapeWidth * 0.5, tapeMidY);
  ctx.fillStyle = '#7b97b8';
  ctx.font = '600 9px "JetBrains Mono", monospace';
  ctx.fillText('AGL m', altX + tapeWidth * 0.5, tapeTop - 7);

  // 7. Top Heading Compass Tape
  const hdgTapeW = Math.max(120, w - tapeWidth * 2 - 16);
  const hdgTapeX = (w - hdgTapeW) * 0.5;
  const hdgTapeH = 26;
  const pxPerHdgDeg = 2.6;

  ctx.save();
  ctx.fillStyle = 'rgba(5, 11, 20, 0.82)';
  ctx.fillRect(hdgTapeX, 4, hdgTapeW, hdgTapeH);
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.35)';
  ctx.strokeRect(hdgTapeX + 0.5, 4.5, hdgTapeW - 1, hdgTapeH - 1);

  ctx.beginPath();
  ctx.rect(hdgTapeX, 4, hdgTapeW, hdgTapeH);
  ctx.clip();

  const hdg = vehicle.heading;
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  const startDeg = Math.floor((hdg - 50) / 5) * 5;
  const endDeg = Math.ceil((hdg + 50) / 5) * 5;
  for (let d = startDeg; d <= endDeg; d += 5) {
    const x = cx + (d - hdg) * pxPerHdgDeg;
    const norm = ((d % 360) + 360) % 360;
    const isMajor = norm % 10 === 0;
    ctx.strokeStyle = 'rgba(210, 232, 255, 0.75)';
    ctx.beginPath();
    ctx.moveTo(x, 4 + hdgTapeH);
    ctx.lineTo(x, 4 + hdgTapeH - (isMajor ? 8 : 4));
    ctx.stroke();

    if (norm % 30 === 0 || CARDINALS[norm]) {
      const text = CARDINALS[norm] ?? String(norm).padStart(3, '0');
      ctx.fillStyle = CARDINALS[norm] ? '#00e5ff' : 'rgba(210, 232, 255, 0.85)';
      ctx.fillText(text, x, 7);
    }
  }
  ctx.restore();

  // Heading Lubber Box
  ctx.fillStyle = '#07111e';
  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth = 1.4;
  ctx.fillRect(cx - 21, 5, 42, 18);
  ctx.strokeRect(cx - 21, 5, 42, 18);
  ctx.fillStyle = '#00e5ff';
  ctx.font = '700 11px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${String(Math.round(hdg) % 360).padStart(3, '0')}°`, cx, 14);

  // 8. Bottom Telemetry Strip & Flight Mode Annunciator
  const barY = h - 26;
  ctx.fillStyle = 'rgba(5, 11, 20, 0.88)';
  ctx.fillRect(0, barY, w, 26);
  ctx.strokeStyle = 'rgba(27, 42, 64, 0.9)';
  ctx.beginPath();
  ctx.moveTo(0, barY + 0.5);
  ctx.lineTo(w, barY + 0.5);
  ctx.stroke();

  const modeColor =
    vehicle.mode === 'EMERGENCY_LAND'
      ? '#ff3b5c'
      : vehicle.mode === 'RTL'
        ? '#ffb300'
        : vehicle.mode === 'LOITER'
          ? '#00e5ff'
          : '#10b981';

  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = modeColor;
  ctx.fillText(`MODE ${vehicle.mode}`, 8, barY + 13);

  ctx.fillStyle = '#9db4d2';
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(
    `R ${vehicle.attitude.roll.toFixed(1)}°  P ${vehicle.attitude.pitch.toFixed(1)}°  VS ${
      vehicle.verticalSpeed >= 0 ? '+' : ''
    }${vehicle.verticalSpeed.toFixed(1)}`,
    w - 8,
    barY + 13
  );

  // 9. Active Flight Envelope Warning Banner inside HUD
  if (hasEnvelopeAlert) {
    ctx.fillStyle = 'rgba(255, 59, 92, 0.88)';
    ctx.fillRect(cx - 72, 36, 144, 18);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('BANK / PITCH LIMIT', cx, 45);
  }
}

export function PrimaryFlightDisplay({
  frameRef,
  selectedVehicleId,
}: PrimaryFlightDisplayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const selectedIdRef = useRef(selectedVehicleId);
  selectedIdRef.current = selectedVehicleId;

  useEffect(() => {
    let rafId = 0;

    const render = () => {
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
          const frame = frameRef.current;
          const vehicle =
            frame.vehicles.find((v) => v.id === selectedIdRef.current) ?? frame.vehicles[0];
          if (vehicle) {
            const hasEnvelopeAlert = frame.alerts.some(
              (a) => a.vehicleId === vehicle.id && a.code === 'ATTITUDE_ENVELOPE'
            );
            const hasAltAlert = frame.alerts.some(
              (a) => a.vehicleId === vehicle.id && a.code === 'LOW_ALTITUDE'
            );
            drawPrimaryFlightDisplay(ctx, rect.width, rect.height, vehicle, hasEnvelopeAlert, hasAltAlert);
          }
          ctx.restore();
        }
      }
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [frameRef]);

  return (
    <section className="panel" style={{ height: '305px', flexShrink: 0 }}>
      <div className="panel-header">
        <span className="panel-title">Primary Flight Display (HUD)</span>
        <span className="panel-meta mono">{selectedVehicleId} • 60 FPS</span>
      </div>
      <div className="canvas-wrapper">
        <canvas ref={canvasRef} aria-label="Primary Flight Display Artificial Horizon" />
      </div>
    </section>
  );
}
