// Draws what a review question is about: the outline as it is in OSM right now
// (or the coverage-gap cell), over the satellite image.
import { OsmApi } from './osm_api.js';

const SOURCE = 'review-outline';
const cache = new Map();

/** The ways of a way or relation as line strings, from the OSM API's "full" answer. */
export function outlineFeatures(elements) {
  const nodes = new Map(elements.filter(e => e.type === 'node').map(n => [n.id, [n.lon, n.lat]]));
  return elements.filter(e => e.type === 'way').map(way => ({
    type: 'Feature', properties: {},
    geometry: { type: 'LineString', coordinates: (way.nodes || []).map(id => nodes.get(id)).filter(Boolean) },
  })).filter(f => f.geometry.coordinates.length > 1);
}

export async function fetchOutline(ref) {
  if (cache.has(ref)) return cache.get(ref);
  const res = await fetch(`${OsmApi.urls().api}/api/0.6/${ref}/full.json`, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const features = outlineFeatures((await res.json()).elements || []);
  cache.set(ref, features);
  return features;
}

/** After an edit the drawing may have changed. */
export function forgetOutline(ref) {
  cache.delete(ref);
}

export function cellOutline({ gx, gy }, size) {
  const [w, s, e, n] = [gx * size, gy * size, (gx + 1) * size, (gy + 1) * size];
  return [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[w, s], [e, s], [e, n], [w, n], [w, s]] } }];
}

export function outlineBounds(features) {
  const points = features.flatMap(f => f.geometry.coordinates);
  const lon = points.map(p => p[0]), lat = points.map(p => p[1]);
  return [[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]];
}

export function drawOutline(map, features) {
  map.whenReady(() => {
    const data = { type: 'FeatureCollection', features };
    const source = map.gl.getSource(SOURCE);
    if (source) return source.setData(data);
    if (!features.length) return;
    map.gl.addSource(SOURCE, { type: 'geojson', data });
    for (const [id, color, width] of [['case', '#17202a', 7], ['line', '#f6a800', 3.5]]) {
      map.addStyleLayer({ id: `${SOURCE}-${id}`, type: 'line', source: SOURCE,
        layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': color, 'line-width': width } }, 'field');
    }
  });
}
