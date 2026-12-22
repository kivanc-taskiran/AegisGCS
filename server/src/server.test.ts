import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ServerMessage } from '@aegis-gcs/shared';
import { NetworkFaultInjector } from './networkFaultInjector.js';
import { parseOperatorCommand } from './commandParser.js';
import { TelemetryServer } from './telemetryServer.js';

describe('NetworkFaultInjector', () => {
  it('clamps packet drop rate and latency within safe simulation bounds', () => {
    const injector = new NetworkFaultInjector({ packetDropRate: 0.9, latencyMs: 1200, jitterMs: 99 });
    expect(injector.getConfig()).toEqual({
      packetDropRate: 0.5,
      latencyMs: 500,
      jitterMs: 50,
    });
  });

  it('drops packets deterministically according to packetDropRate', () => {
    const sequence = [0.1, 0.4, 0.6, 0.8];
    let idx = 0;
    const injector = new NetworkFaultInjector({ packetDropRate: 0.5 }, () => {
      const val = sequence[idx % sequence.length]!;
      idx += 1;
      return val;
    });

    let delivered = 0;
    for (let i = 0; i < 4; i += 1) {
      injector.dispatch(() => {
        delivered += 1;
      });
    }

    expect(delivered).toBe(2);
    expect(injector.getMetrics()).toMatchObject({
      attempted: 4,
      delivered: 2,
      dropped: 2,
    });
  });

  it('delays packet delivery and cancels in-flight timers cleanly on close()', async () => {
    const injector = new NetworkFaultInjector({ latencyMs: 30, jitterMs: 0 });
    let count = 0;

    await new Promise<void>((resolve) => {
      injector.dispatch(() => {
        count += 1;
        resolve();
      });
    });
    expect(count).toBe(1);

    injector.updateConfig({ latencyMs: 300 });
    injector.dispatch(() => {
      count += 1;
    });
    expect(injector.getMetrics().inFlight).toBe(1);
    injector.close();
    expect(injector.getMetrics().inFlight).toBe(0);
  });
});

describe('parseOperatorCommand', () => {
  it('parses valid operator commands and rejects malformed payloads', () => {
    expect(parseOperatorCommand(JSON.stringify({ type: 'RESET_FLEET' }))).toEqual({
      type: 'RESET_FLEET',
    });
    expect(
      parseOperatorCommand(
        JSON.stringify({
          type: 'ADD_WAYPOINT',
          vehicleId: 'AEGIS-01',
          waypoint: { x: 100, y: -50, altitude: 120 },
        })
      )
    ).toMatchObject({
      type: 'ADD_WAYPOINT',
      vehicleId: 'AEGIS-01',
      waypoint: { x: 100, y: -50, altitude: 120 },
    });

    expect(parseOperatorCommand('not-json')).toBeNull();
    expect(parseOperatorCommand(JSON.stringify({ type: 'SET_MODE', vehicleId: 'AEGIS-01', mode: 'INVALID' }))).toBeNull();
    expect(
      parseOperatorCommand(
        JSON.stringify({ type: 'ADD_WAYPOINT', vehicleId: 'AEGIS-01', waypoint: { x: 'bad', y: 0, altitude: 100 } })
      )
    ).toBeNull();
  });
});

describe('TelemetryServer integration', () => {
  let server: TelemetryServer | null = null;

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
  });

  it('serves /health, streams WebSocket telemetry, and executes operator commands', async () => {
    server = new TelemetryServer({ port: 0, host: '127.0.0.1', tickRateHz: 60 });
    await server.start();
    const port = server.getAddressPort();

    // 1. Check /health HTTP endpoint
    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { status: string; tickRateHz: number; vehicles: number };
    expect(healthJson.status).toBe('ok');
    expect(healthJson.tickRateHz).toBe(60);
    expect(healthJson.vehicles).toBe(3);

    // 2. Connect WebSocket client, verify stream + bidirectional command ACK
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const messages: ServerMessage[] = [];

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('WS test timeout')), 4000);
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as ServerMessage;
        messages.push(msg);

        if (msg.type === 'SERVER_INFO') {
          ws.send(JSON.stringify({ type: 'SET_MODE', vehicleId: 'AEGIS-01', mode: 'RTL' }));
        }

        const hasAck = messages.some((m) => m.type === 'ACK' && m.commandType === 'SET_MODE' && m.ok);
        const hasRtlFrame = messages.some(
          (m) =>
            m.type === 'TELEMETRY' &&
            m.frame.vehicles.some((v) => v.id === 'AEGIS-01' && v.mode === 'RTL')
        );
        if (hasAck && hasRtlFrame) {
          clearTimeout(timeout);
          resolve();
        }
      });
    });

    ws.close();
    expect(messages.some((m) => m.type === 'SERVER_INFO')).toBe(true);
    expect(messages.some((m) => m.type === 'TELEMETRY')).toBe(true);
  });
});
