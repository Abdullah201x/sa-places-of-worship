import { describe, it, expect } from 'vitest';
import { gapScoreToColor, gapSampler, gapPixel, worldPixel, invertedMask, GAP_GRADIENT_STOPS, filterCoveredGaps, parseGapCell } from '../src/gap_field.js';
import golden from './gap_coverage_golden.json';
import { wantsGl } from '../src/map_kit.js';

describe('gapScoreToColor', () => {
  it('hits the gradient stops and clamps outside 0..1', () => {
    expect(gapScoreToColor(0)).toEqual([246, 208, 140]);
    expect(gapScoreToColor(0.5)).toEqual([224, 122, 0]);
    expect(gapScoreToColor(1)).toEqual(GAP_GRADIENT_STOPS.at(-1).color);
    expect(gapScoreToColor(-3)).toEqual(gapScoreToColor(0));
    expect(gapScoreToColor(9)).toEqual(gapScoreToColor(1));
  });
});

describe('gapSampler', () => {
  const g = 0.004;
  const cells = new Map([['10,20', 10], ['11,20', 20], ['10,21', 30], ['11,21', 40]]);
  // Cell (gx, gy) has its value at its centre: ((gx + 0.5) * g, (gy + 0.5) * g).
  const at = (gx, gy) => [(gx + 0.5) * g, (gy + 0.5) * g];

  it('returns the cell value at a cell centre', () => {
    const [lon, lat] = at(10, 20);
    expect(gapSampler(cells, g)(lon, lat)).toBeCloseTo(10);
  });

  it('blends the four surrounding cells in the middle', () => {
    const lon = (11 * g), lat = (21 * g); // corner shared by the four cells
    expect(gapSampler(cells, g)(lon, lat)).toBeCloseTo(25);
  });

  it('is zero away from any cell', () => {
    expect(gapSampler(cells, g)(40, 20)).toBe(0);
  });

  it('gives the same field in any order of samples', () => {
    const cell = (gx, gy) => cells.get(`${gx},${gy}`) || 0;
    const plain = (lon, lat) => {
      const fx = lon / g - 0.5, fy = lat / g - 0.5;
      const x = Math.floor(fx), y = Math.floor(fy), tx = fx - x, ty = fy - y;
      return (cell(x, y) * (1 - tx) + cell(x + 1, y) * tx) * (1 - ty) + (cell(x, y + 1) * (1 - tx) + cell(x + 1, y + 1) * tx) * ty;
    };
    const points = [];
    for (let y = 18; y < 24; y += 0.3) for (let x = 8; x < 14; x += 0.3) points.push([x * g, y * g]);
    const score = gapSampler(cells, g);
    for (const [lon, lat] of [...points, ...points.toReversed()]) expect(score(lon, lat)).toBeCloseTo(plain(lon, lat), 9);
  });

  it('builds no key per sample: a redraw asks for about 250,000 of them on every map move', () => {
    const counted = new Map(cells);
    let lookups = 0;
    counted.get = key => { lookups++; return Map.prototype.get.call(counted, key); };
    const score = gapSampler(counted, g);
    for (let i = 0; i < 1000; i++) score(10.5 * g + i * 1e-6, 20.5 * g);
    expect(lookups).toBe(0);
  });
});

describe('gapPixel', () => {
  it('skips negligible scores', () => {
    expect(gapPixel(0, 10)).toBeNull();
    expect(gapPixel(0.0005, 10)).toBeNull();
  });

  it('is more opaque for higher scores and caps at the max', () => {
    const lo = gapPixel(1, 10), hi = gapPixel(10, 10), over = gapPixel(99, 10);
    expect(hi[3]).toBeGreaterThan(lo[3]);
    expect(hi[3]).toBeCloseTo(0.8);
    expect(over).toEqual(hi);
  });
});

describe('worldPixel', () => {
  it('matches Web Mercator at the origin and the corners', () => {
    const o = worldPixel(0, 0, 0);
    expect(o.x).toBeCloseTo(128);
    expect(o.y).toBeCloseTo(128);
    expect(worldPixel(0, -180, 0).x).toBeCloseTo(0);
    expect(worldPixel(85.0511287798, 180, 0)).toEqual({ x: expect.closeTo(256, 5), y: expect.closeTo(0, 5) });
  });

  it('doubles per zoom level', () => {
    const a = worldPixel(24.7, 46.7, 10), b = worldPixel(24.7, 46.7, 11);
    expect(b.x).toBeCloseTo(a.x * 2);
    expect(b.y).toBeCloseTo(a.y * 2);
  });
});

describe('invertedMask', () => {
  const ring = [[40, 20], [50, 20], [50, 30], [40, 30], [40, 20]];

  it('cuts one hole per polygon out of a world rectangle', () => {
    const single = invertedMask({ type: 'Polygon', coordinates: [ring] });
    expect(single.geometry.coordinates).toHaveLength(2);
    expect(single.geometry.coordinates[1]).toBe(ring);

    const multi = invertedMask({ type: 'MultiPolygon', coordinates: [[ring], [[[1, 1], [2, 1], [2, 2], [1, 1]]]] });
    expect(multi.geometry.coordinates).toHaveLength(3);
  });

  it('ignores a polygon\'s own holes (only outer rings are cut)', () => {
    const hole = [[44, 24], [46, 24], [46, 26], [44, 24]];
    expect(invertedMask({ type: 'Polygon', coordinates: [ring, hole] }).geometry.coordinates).toHaveLength(2);
  });
});

describe('wantsGl', () => {
  it('defaults to MapLibre and opts out with ?map=leaflet', () => {
    expect(wantsGl('')).toBe(true);
    expect(wantsGl('?map=gl')).toBe(true);
    expect(wantsGl('?foo=1&map=gl')).toBe(true);
    expect(wantsGl('?map=leaflet')).toBe(false);
    expect(wantsGl('?foo=1&map=leaflet')).toBe(false);
  });
});

describe('parseGapCell', () => {
  const g = 0.004;
  it('places the road-weighted point from rx/ry', () => {
    const c = parseGapCell([10, 20, 100, 5, 40, 0, 99], g);
    expect(c.rep_lon).toBeCloseTo(10 * g);
    expect(c.rep_lat).toBeCloseTo(21 * g);
    expect(c.lon).toBeCloseTo(10.5 * g);
  });

  it('falls back to the cell centre for old 5-field files', () => {
    const c = parseGapCell([10, 20, 100, 5, 40], g);
    expect(c.rep_lon).toBeCloseTo(10.5 * g);
    expect(c.rep_lat).toBeCloseTo(20.5 * g);
    expect(parseGapCell([10, 20, 100, 5], g).urgency_score).toBe(5);
  });
});

describe('filterCoveredGaps', () => {
  const G = 0.004;
  const cellAt = (lon, lat) => parseGapCell([Math.floor(lon / G), Math.floor(lat / G), 1, 1, 1,
    Math.round(99 * (lon / G - Math.floor(lon / G))), Math.round(99 * (lat / G - Math.floor(lat / G)))], G);

  // A mosque `d` metres due east of the cell's road-weighted point.
  const mosqueEast = (cell, d) => {
    const lat = cell.rep_lat;
    return { lat, lon: cell.rep_lon + d / (111320 * Math.cos(lat * Math.PI / 180)) };
  };

  it.each([17.0, 32.0])('clears at 749 m and keeps at 751 m (%s N)', lat => {
    const cell = cellAt(42.5, lat);
    expect(filterCoveredGaps([cell], [mosqueEast(cell, 749)])).toHaveLength(0);
    expect(filterCoveredGaps([cell], [mosqueEast(cell, 751)])).toHaveLength(1);
  });

  it('does nothing without points and never modifies its input', () => {
    const cells = [cellAt(42.5, 17.0), cellAt(42.6, 17.1)];
    const snapshot = JSON.stringify(cells);
    const out = filterCoveredGaps(cells, []);
    expect(out).toEqual(cells);
    expect(out).not.toBe(cells);
    filterCoveredGaps(cells, [mosqueEast(cells[0], 10)]);
    expect(JSON.stringify(cells)).toBe(snapshot);
  });

  it('matches the pipeline distance rule (golden fixture from the Python formula)', () => {
    for (const c of golden.cases) {
      const cells = c.cells.map(row => parseGapCell(row, golden.grid_size));
      const points = c.points.map(([lon, lat]) => ({ lon, lat }));
      const kept = filterCoveredGaps(cells, points, 750, golden.grid_size).map(x => [x.gx, x.gy]);
      expect(kept).toEqual(c.kept);
    }
  });
});
