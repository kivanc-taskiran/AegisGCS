import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TelemetryServer } from './telemetryServer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? '0.0.0.0';
const tickRateHz = Number(process.env.TICK_RATE_HZ ?? 60);
const staticClientDir =
  process.env.SERVE_CLIENT === 'true'
    ? path.resolve(__dirname, '../../client/dist')
    : undefined;

const server = new TelemetryServer({
  port,
  host,
  tickRateHz,
  staticClientDir,
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[AegisGCS] Received ${signal}, shutting down telemetry server...`);
  try {
    await server.stop();
    console.log('[AegisGCS] Clean shutdown complete.');
    process.exit(0);
  } catch (err) {
    console.error('[AegisGCS] Error during shutdown:', err);
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

server
  .start()
  .then(() => {
    console.log(
      `[AegisGCS] Telemetry server online at http://${host}:${server.getAddressPort()} (WS: /ws, Health: /health, Rate: ${tickRateHz}Hz)`
    );
  })
  .catch((err) => {
    console.error('[AegisGCS] Failed to start telemetry server:', err);
    process.exit(1);
  });
