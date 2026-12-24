import { describe, expect, it } from 'vitest';
import { nextPlace } from '../src/next_place.js';

const from = { lon: 46.70, lat: 24.70 };
const a = { id: 'a', lon: 46.70, lat: 29.20, score: 93 };
const b = { id: 'b', lon: 46.70, lat: 24.709, score: 62 };

describe('nextPlace', () => {
  it('returns null when there are no tasks', () => {
    expect(nextPlace([], from)).toBeNull();
    expect(nextPlace([], null)).toBeNull();
  });

  it('returns the first task for a missing or invalid origin', () => {
    const origins = [
      null,
      undefined,
      { lon: NaN, lat: 24.70 },
      { lon: 46.70, lat: Infinity },
      { lon: '46.70', lat: 24.70 },
      { lon: 46.70 },
    ];
    for (const origin of origins) expect(nextPlace([a, b], origin)).toBe(a);
  });

  it('prefers a nearby task over a higher-scored distant task', () => {
    expect(nextPlace([a, b], from)).toBe(b);
  });

  it('prefers a higher-scored task when it is still close enough', () => {
    const closerHigh = { id: 'a', lon: 46.70, lat: 24.79, score: 93 };
    expect(nextPlace([closerHigh, b], from)).toBe(closerHigh);
  });

  it('picks the least negative worth when all tasks are far away', () => {
    const far = { id: 'a', lon: 46.70, lat: 29.20, score: 93 };
    const nearer = { id: 'b', lon: 46.70, lat: 28.30, score: 80 };
    expect(nextPlace([far, nearer], from)).toBe(nearer);
  });

  it('keeps the earlier task when worth values tie', () => {
    const first = { id: 'first', lon: 46.70, lat: 24.709, score: 62 };
    const second = { id: 'second', lon: 46.70, lat: 24.709, score: 62 };
    expect(nextPlace([first, second], from)).toBe(first);

    const left = { id: 'left', lon: 46.69, lat: 24.70, score: 70 };
    const right = { id: 'right', lon: 46.71, lat: 24.70, score: 70 };
    expect(nextPlace([left, right], from)).toBe(left);
  });

  it('returns the task reference without mutating the input', () => {
    const tasks = [a, b];
    expect(nextPlace(tasks, from)).toBe(b);
    expect(tasks).toEqual([a, b]);
    expect(tasks[0]).toBe(a);
    expect(tasks[1]).toBe(b);
  });

  it('finds the best task in a large list', () => {
    const tasks = [];
    for (let i = 0; i < 59999; i++) tasks.push({ id: 'far' + i, lon: 40.0, lat: 21.0, score: 90 });
    const near = { id: 'near', lon: 46.70, lat: 24.701, score: 60 };
    tasks.push(near);
    expect(nextPlace(tasks, from)).toBe(near);
    expect(tasks.length).toBe(60000);
    expect(tasks[59999]).toBe(near);
  });
});
