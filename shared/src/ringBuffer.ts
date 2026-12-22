/**
 * Fixed-capacity O(1) circular buffer optimized for high-frequency telemetry
 * recording (60Hz+) without array reallocation or shift() overhead.
 */
export class RingBuffer<T> {
  private readonly buffer: Array<T | undefined>;
  private readonly maxCapacity: number;
  private head = 0;
  private count = 0;

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError(`RingBuffer capacity must be a positive integer, got ${capacity}`);
    }
    this.maxCapacity = capacity;
    this.buffer = new Array<T | undefined>(capacity);
  }

  get capacity(): number {
    return this.maxCapacity;
  }

  get size(): number {
    return this.count;
  }

  get isEmpty(): boolean {
    return this.count === 0;
  }

  get isFull(): boolean {
    return this.count === this.maxCapacity;
  }

  /**
   * Appends an item in O(1) time. When full, overwrites the oldest entry
   * in-place without allocating or shifting elements.
   */
  push(item: T): void {
    const writeIndex = (this.head + this.count) % this.maxCapacity;
    this.buffer[writeIndex] = item;

    if (this.count < this.maxCapacity) {
      this.count += 1;
    } else {
      this.head = (this.head + 1) % this.maxCapacity;
    }
  }

  /**
   * O(1) random access by logical chronological index [0, size - 1].
   * 0 is the oldest item; size - 1 is the newest item.
   */
  at(index: number): T | undefined {
    if (index < 0 || index >= this.count) {
      return undefined;
    }
    return this.buffer[(this.head + index) % this.maxCapacity];
  }

  /** Returns the most recently pushed item in O(1) time. */
  latest(): T | undefined {
    if (this.count === 0) return undefined;
    return this.at(this.count - 1);
  }

  /** Returns the oldest retained item in O(1) time. */
  oldest(): T | undefined {
    if (this.count === 0) return undefined;
    return this.buffer[this.head];
  }

  /** Resets indices and releases stored references for GC. */
  clear(): void {
    this.buffer.fill(undefined);
    this.head = 0;
    this.count = 0;
  }

  /** Materializes items in chronological order (oldest -> newest). */
  toArray(): T[] {
    const result = new Array<T>(this.count);
    for (let i = 0; i < this.count; i += 1) {
      result[i] = this.buffer[(this.head + i) % this.maxCapacity] as T;
    }
    return result;
  }

  /** Returns a chronological slice [start, end) without mutating the buffer. */
  slice(start = 0, end = this.count): T[] {
    const clampedStart = Math.max(0, Math.min(start, this.count));
    const clampedEnd = Math.max(clampedStart, Math.min(end, this.count));
    const len = clampedEnd - clampedStart;
    const result = new Array<T>(len);
    for (let i = 0; i < len; i += 1) {
      result[i] = this.buffer[(this.head + clampedStart + i) % this.maxCapacity] as T;
    }
    return result;
  }
}
