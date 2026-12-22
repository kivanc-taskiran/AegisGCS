import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  FlightSimulator,
  type OperatorCommand,
  type ServerMessage,
} from '@aegis-gcs/shared';
import { NetworkFaultInjector } from './networkFaultInjector.js';
import { parseOperatorCommand } from './commandParser.js';

export interface TelemetryServerOptions {
  port?: number;
  host?: string;
  tickRateHz?: number;
  staticClientDir?: string;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
};

export class TelemetryServer {
  readonly simulator: FlightSimulator;
  readonly faultInjector: NetworkFaultInjector;
  private readonly port: number;
  private readonly host: string;
  private readonly tickRateHz: number;
  private readonly staticClientDir?: string;
  private readonly httpServer: http.Server;
  private readonly wss: WebSocketServer;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private lastTickMs = 0;
  private startedAtMs = 0;

  constructor(options: TelemetryServerOptions = {}) {
    this.port = options.port ?? 8080;
    this.host = options.host ?? '0.0.0.0';
    this.tickRateHz = options.tickRateHz ?? 60;
    this.staticClientDir = options.staticClientDir;

    this.simulator = new FlightSimulator({ tickRateHz: this.tickRateHz });
    this.faultInjector = new NetworkFaultInjector();

    this.httpServer = http.createServer((req, res) => this.handleHttpRequest(req, res));
    this.wss = new WebSocketServer({ server: this.httpServer });
    this.wss.on('connection', (socket) => this.handleConnection(socket));
  }

  getAddressPort(): number {
    const addr = this.httpServer.address();
    if (addr && typeof addr === 'object') {
      return addr.port;
    }
    return this.port;
  }

  async start(): Promise<void> {
    this.startedAtMs = Date.now();
    this.lastTickMs = this.startedAtMs;

    await new Promise<void>((resolve, reject) => {
      this.httpServer.once('error', reject);
      this.httpServer.listen(this.port, this.host, () => {
        this.httpServer.off('error', reject);
        resolve();
      });
    });

    const intervalMs = Math.max(1, Math.floor(1000 / this.tickRateHz));
    this.tickTimer = setInterval(() => this.onTick(), intervalMs);
  }

  async stop(): Promise<void> {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    this.faultInjector.close();

    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
        client.close(1001, 'Server shutting down');
      }
    }

    await new Promise<void>((resolve) => {
      this.wss.close(() => {
        this.httpServer.close(() => resolve());
      });
    });
  }

  private onTick(): void {
    const now = Date.now();
    const dtSec = Math.min(0.05, Math.max(0.001, (now - this.lastTickMs) / 1000));
    this.lastTickMs = now;

    const frame = this.simulator.step(dtSec, now);
    if (this.wss.clients.size === 0) return;

    const payload = JSON.stringify({
      type: 'TELEMETRY',
      frame,
    } satisfies ServerMessage);

    for (const client of this.wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      this.faultInjector.dispatch(() => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(payload);
        }
      });
    }
  }

  private handleConnection(socket: WebSocket): void {
    const info: ServerMessage = {
      type: 'SERVER_INFO',
      version: '1.0.0',
      tickRateHz: this.tickRateHz,
    };
    socket.send(JSON.stringify(info));

    // Push immediate initial telemetry frame so HUD populates without waiting
    const initial: ServerMessage = {
      type: 'TELEMETRY',
      frame: this.simulator.getLatestFrame(),
    };
    socket.send(JSON.stringify(initial));

    socket.on('message', (data) => {
      const raw = typeof data === 'string' ? data : data.toString('utf8');
      const command = parseOperatorCommand(raw);
      if (!command) {
        const ack: ServerMessage = {
          type: 'ACK',
          commandType: 'RESET_FLEET',
          ok: false,
          message: 'Invalid operator command payload',
        };
        socket.send(JSON.stringify(ack));
        return;
      }

      this.executeCommand(command, socket);
    });
  }

  private executeCommand(command: OperatorCommand, socket: WebSocket): void {
    const result = this.simulator.applyCommand(command);

    if (command.type === 'SET_NETWORK_FAULT') {
      this.faultInjector.updateConfig(this.simulator.getNetworkConfig());
    } else if (command.type === 'RESET_FLEET') {
      this.faultInjector.updateConfig(this.simulator.getNetworkConfig());
      this.faultInjector.resetMetrics();
    }

    const ack: ServerMessage = {
      type: 'ACK',
      commandType: command.type,
      ok: result.ok,
      message: result.message,
    };

    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(ack));
    }
  }

  private handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    const urlPath = (req.url ?? '/').split('?')[0] ?? '/';

    // CORS headers for health endpoint checks from dev client
    res.setHeader('Access-Control-Allow-Origin', '*');

    if (urlPath === '/health') {
      const frame = this.simulator.getLatestFrame();
      const body = JSON.stringify({
        status: 'ok',
        service: 'aegis-gcs-telemetry-server',
        uptimeSec: Number(((Date.now() - this.startedAtMs) / 1000).toFixed(1)),
        clients: this.wss.clients.size,
        tickRateHz: this.tickRateHz,
        seq: frame.seq,
        vehicles: frame.vehicles.length,
        activeAlerts: frame.alerts.length,
        networkConfig: this.faultInjector.getConfig(),
        networkMetrics: this.faultInjector.getMetrics(),
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(body);
      return;
    }

    if (this.staticClientDir && fs.existsSync(this.staticClientDir)) {
      this.serveStaticFile(urlPath, res);
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        service: 'AegisGCS Telemetry Server',
        wsEndpoint: '/ws',
        healthEndpoint: '/health',
      })
    );
  }

  private serveStaticFile(urlPath: string, res: ServerResponse): void {
    const baseDir = path.resolve(this.staticClientDir!);
    const requested = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const candidate = path.resolve(baseDir, requested);

    // Prevent directory traversal outside staticClientDir
    const targetFile =
      candidate.startsWith(baseDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        ? candidate
        : path.join(baseDir, 'index.html');

    if (!fs.existsSync(targetFile)) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const ext = path.extname(targetFile).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(targetFile).pipe(res);
  }
}
