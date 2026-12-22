import type { EngineMetrics, PlaybackSpeed, ReplayState } from '../hooks/useTelemetryEngine';

interface ReplayControlBarProps {
  replay: ReplayState;
  metrics: EngineMetrics;
  currentSeq: number;
  currentSimTimeSec: number;
  onEnterReplay: () => void;
  onExitReplay: () => void;
  onTogglePlay: () => void;
  onSetSpeed: (speed: PlaybackSpeed) => void;
  onScrub: (index: number) => void;
}

const SPEEDS: PlaybackSpeed[] = [0.5, 1, 2];

export function ReplayControlBar({
  replay,
  metrics,
  currentSeq,
  currentSimTimeSec,
  onEnterReplay,
  onExitReplay,
  onTogglePlay,
  onSetSpeed,
  onScrub,
}: ReplayControlBarProps) {
  const maxIndex = replay.active
    ? Math.max(0, replay.total - 1)
    : Math.max(0, metrics.recordedFrames - 1);
  const sliderVal = replay.active ? replay.cursor : maxIndex;

  return (
    <footer className="replay-bar">
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <button
          type="button"
          className={`btn ${!replay.active ? 'btn-active' : ''}`}
          onClick={onExitReplay}
        >
          LIVE
        </button>
        <button
          type="button"
          disabled={metrics.recordedFrames === 0}
          className={`btn ${replay.active ? 'btn-amber' : ''}`}
          onClick={replay.active ? onTogglePlay : onEnterReplay}
        >
          {replay.active ? (replay.isPlaying ? 'PAUSE' : 'PLAY') : 'REPLAY'}
        </button>
      </div>

      <div className="replay-scrubber-wrap">
        <div className="replay-meta-row mono">
          <span>
            BLACK BOX RING BUFFER: {metrics.recordedFrames}/{metrics.bufferCapacity} FRAMES (
            {(metrics.recordedFrames / 60).toFixed(1)}s)
          </span>
          <span>
            SEQ #{currentSeq} • T+{currentSimTimeSec.toFixed(2)}s
            {replay.active ? ` • FRAME ${replay.cursor + 1}/${replay.total}` : ''}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={maxIndex}
          value={sliderVal}
          disabled={maxIndex === 0}
          className="tactical-slider"
          aria-label="Flight Recorder Replay Timeline"
          onChange={(e) => onScrub(Number(e.target.value))}
        />
      </div>

      <div className="speed-group">
        {SPEEDS.map((spd) => (
          <button
            key={spd}
            type="button"
            className={`btn ${replay.speed === spd ? 'btn-cyan' : ''}`}
            onClick={() => onSetSpeed(spd)}
          >
            {spd}x
          </button>
        ))}
      </div>
    </footer>
  );
}
