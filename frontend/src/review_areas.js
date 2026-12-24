// Areas of the review tab: which region a task is in, and what an area holds.

const CELL = 0.25; // degrees, about 27 km
const cellOf = v => Math.floor(v / CELL);

// Coverage gaps and Wikidata suggestions carry no region. They get the most
// common region among the mapped places around them.
export function regionFinder(places) {
  const cells = new Map();
  for (const { properties, geometry } of places) {
    const code = properties?.region_code;
    if (!code || !geometry) continue;
    const key = cellOf(geometry.coordinates[0]) + ',' + cellOf(geometry.coordinates[1]);
    if (!cells.has(key)) cells.set(key, new Map());
    const tally = cells.get(key);
    tally.set(code, (tally.get(code) || 0) + 1);
  }
  return ({ lon, lat }) => {
    const x = cellOf(lon), y = cellOf(lat);
    for (let r = 0; r <= 4; r++) {
      const total = new Map();
      for (let i = x - r; i <= x + r; i++) {
        for (let j = y - r; j <= y + r; j++) {
          for (const [code, n] of cells.get(i + ',' + j) || []) total.set(code, (total.get(code) || 0) + n);
        }
      }
      if (total.size) return [...total].sort((a, b) => b[1] - a[1])[0][0];
    }
    return null;
  };
}

/** area: { region } or { box: [west, south, east, north] } or {} for everywhere. */
export function isInArea(task, area) {
  if (area.region) return task.region === area.region;
  if (!area.box) return true;
  const [west, south, east, north] = area.box;
  return task.lon >= west && task.lon <= east && task.lat >= south && task.lat <= north;
}

export function countRegions(tasks) {
  const counts = {};
  for (const { region } of tasks) if (region) counts[region] = (counts[region] || 0) + 1;
  return counts;
}
