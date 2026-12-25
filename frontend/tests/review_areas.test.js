import { describe, expect, it, vi } from 'vitest';
import { countRegions, isInArea, regionFinder } from '../src/review_areas.js';

vi.stubGlobal('localStorage', { getItem: () => null });
const { cellOutline, outlineBounds, outlineFeatures } = await import('../src/review_outline.js');

const place = (region_code, lon, lat) => ({ properties: { region_code }, geometry: { coordinates: [lon, lat] } });

describe('review areas', () => {
  it('gives a spot the most common region of the places around it', () => {
    const find = regionFinder([place('SA-01', 46.6, 24.6), place('SA-01', 46.61, 24.6), place('SA-04', 46.62, 24.6),
      place('SA-02', 39.8, 21.4), { properties: {} }]);
    expect(find({ lon: 46.65, lat: 24.7 })).toBe('SA-01');
    expect(find({ lon: 40.3, lat: 21.4 })).toBe('SA-02');
    expect(find({ lon: 55, lat: 18 })).toBeNull();
  });

  it('keeps an area to its region or its part of the map', () => {
    const task = { region: 'SA-01', lon: 46.6, lat: 24.6 };
    expect(isInArea(task, { region: 'SA-01' })).toBe(true);
    expect(isInArea(task, { region: 'SA-02' })).toBe(false);
    expect(isInArea(task, { box: [46, 24, 47, 25] })).toBe(true);
    expect(isInArea(task, { box: [46, 24, 46.5, 25] })).toBe(false);
    expect(isInArea(task, {})).toBe(true);
    expect(countRegions([task, task, { region: null }])).toEqual({ 'SA-01': 2 });
  });
});

describe('review outline', () => {
  it('draws the ways of an OSM answer and skips nodes it did not get', () => {
    const nodes = [[1, 46, 24], [2, 46.1, 24], [3, 46.1, 24.2]].map(([id, lon, lat]) => ({ type: 'node', id, lon, lat }));
    const features = outlineFeatures([...nodes, { type: 'way', id: 9, nodes: [1, 2, 3, 4, 1] }, { type: 'way', id: 8, nodes: [4] }]);
    expect(features).toHaveLength(1);
    expect(features[0].geometry.coordinates).toEqual([[46, 24], [46.1, 24], [46.1, 24.2], [46, 24]]);
    expect(outlineBounds(features)).toEqual([[46, 24], [46.1, 24.2]]);
  });

  it('draws a coverage cell where the grid has it', () => {
    expect(outlineBounds(cellOutline({ gx: 10, gy: 6 }, 0.5))).toEqual([[5, 3], [5.5, 3.5]]);
  });
});
