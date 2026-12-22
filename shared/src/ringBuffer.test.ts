import { describe, expect, it } from 'vitest';
import { RingBuffer } from './ringBuffer.js';

describe('RingBuffer', () => {
  it('rejects non-positive or non-integer capacities', () => {
    expect(() => new RingBuffer(0)).toThrow(RangeError);
    expect(() => new RingBuffer(-5)).toThrow(RangeError);
    expect(() => new RingBuffer(3.5)).toThrow(RangeError);
  });

  it('stores items in chronological order before wraparound', () => {
    const rb = new RingBuffer<number>(4);
    expect(rb.isEmpty).toBe(true);
    expect(rb.latest()).toBeUndefined();
    expect(rb.oldest()).toBeUndefined();

    rb.push(10);
    rb.push(20);
    rb.push(30);

    expect(rb.size).toBe(3);
    expect(rb.isFull).toBe(false);
    expect(rb.oldest()).toBe(10);
    expect(rb.latest()).toBe(30);
    expect(rb.at(0)).toBe(10);
    expect(rb.at(1)).toBe(20);
    expect(rb.at(2)).toBe(30);
    expect(rb.at(3)).toBeUndefined();
    expect(rb.at(-1)).toBeUndefined();
    expect(rb.toArray()).toEqual([10, 20, 30]);
  });

  it('overwrites oldest entries in O(1) when capacity is exceeded', () => {
    const rb = new RingBuffer<number>(3);
    for (let i = 1; i <= 7; i += 1) {
      rb.push(i);
    }

    expect(rb.size).toBe(3);
    expect(rb.isFull).toBe(true);
    expect(rb.oldest()).toBe(5);
    expect(rb.latest()).toBe(7);
    expect(rb.toArray()).toEqual([5, 6, 7]);
    expect(rb.at(0)).toBe(5);
    expect(rb.at(1)).toBe(6);
    expect(rb.at(2)).toBe(7);
  });

  it('supports chronological slicing and clean reset', () => {
    const rb = new RingBuffer<string>(5);
    ['a', 'b', 'c', 'd', 'e', 'f', 'g'].forEach((v) => rb.push(v));

    expect(rb.toArray()).toEqual(['c', 'd', 'e', 'f', 'g']);
    expect(rb.slice(1, 4)).toEqual(['d', 'e', 'f']);
    expect(rb.slice(3, 99)).toEqual(['f', 'g']);

    rb.clear();
    expect(rb.isEmpty).toBe(true);
    expect(rb.size).toBe(0);
    expect(rb.toArray()).toEqual([]);
  });

  it('handles high-frequency 60Hz recording wraparound deterministically', () => {
    const capacity = 3600;
    const rb = new RingBuffer<number>(capacity);
    const totalFrames = 12_500;
    for (let i = 0; i < totalFrames; i += 1) {
      rb.push(i);
    }

    expect(rb.size).toBe(capacity);
    expect(rb.oldest()).toBe(totalFrames - capacity);
    expect(rb.latest()).toBe(totalFrames - 1);
  });
});
