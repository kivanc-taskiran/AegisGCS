import { clamp, DEFAULT_NETWORK_FAULT_CONFIG, type NetworkFaultConfig } from '@aegis-gcs/shared';

export interface NetworkFaultMetrics {
  attempted: number;
  delivered: number;
  dropped: number;
  delayed: number;
  inFlight: number;
}

export class NetworkFaultInjector {
  private config: NetworkFaultConfig;
  private readonly rng: () => number;
  private readonly pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private attempted = 0;
  private delivered = 0;
  private dropped = 0;
  private delayed = 0;
  private closed = false;

  constructor(
    initialConfig: Partial<NetworkFaultConfig> = {},
    rng: () => number = Math.random
  ) {
    this.rng = rng;
    this.config = {
      ...DEFAULT_NETWORK_FAULT_CONFIG,
      ...initialConfig,
    };
    this.normalizeConfig();
  }

  getConfig(): NetworkFaultConfig {
    return { ...this.config };
  }

  updateConfig(partial: Partial<NetworkFaultConfig>): NetworkFaultConfig {
    if (typeof partial.packetDropRate === 'number') {
      this.config.packetDropRate = partial.packetDropRate;
    }
    if (typeof partial.latencyMs === 'number') {
      this.config.latencyMs = partial.latencyMs;
    }
    if (typeof partial.jitterMs === 'number') {
      this.config.jitterMs = partial.jitterMs;
    }
    this.normalizeConfig();
    return this.getConfig();
  }

  getMetrics(): NetworkFaultMetrics {
    return {
      attempted: this.attempted,
      delivered: this.delivered,
      dropped: this.dropped,
      delayed: this.delayed,
      inFlight: this.pendingTimers.size,
    };
  }

  resetMetrics(): void {
    this.attempted = 0;
    this.delivered = 0;
    this.dropped = 0;
    this.delayed = 0;
  }

  /**
   * Dispatches a payload through the simulated RF/IP channel.
   * Returns false if dropped immediately; true if delivered (immediately or delayed).
   */
  dispatch(sendFn: () => void): boolean {
    if (this.closed) return false;
    this.attempted += 1;

    if (this.config.packetDropRate > 0 && this.rng() < this.config.packetDropRate) {
      this.dropped += 1;
      return false;
    }

    const jitterOffset =
      this.config.jitterMs > 0 ? (this.rng() * 2 - 1) * this.config.jitterMs : 0;
    const totalDelayMs = Math.max(0, Math.round(this.config.latencyMs + jitterOffset));

    if (totalDelayMs <= 0) {
      this.delivered += 1;
      sendFn();
      return true;
    }

    this.delayed += 1;
    const timer = setTimeout(() => {
      this.pendingTimers.delete(timer);
      if (this.closed) return;
      this.delivered += 1;
      sendFn();
    }, totalDelayMs);

    this.pendingTimers.add(timer);
    return true;
  }

  /** Cancels all in-flight delayed packets for clean shutdown. */
  close(): void {
    this.closed = true;
    for (const timer of this.pendingTimers) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
  }

  private normalizeConfig(): void {
    this.config.packetDropRate = clamp(this.config.packetDropRate, 0, 0.5);
    this.config.latencyMs = clamp(this.config.latencyMs, 0, 500);
    this.config.jitterMs = clamp(this.config.jitterMs, 0, 50);
  }
}
