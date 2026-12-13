// Queue policy lives here, independently of the map, storage and network.
// The tiers are review priorities, never probabilities that an edit is correct.
const severity = {
  duplicate_poi: 89, missing_amenity: 86, ml_geometry_anomaly: 84,
  size_too_small: 80, size_too_large: 80, qibla_deviation: 77,
  building_yes: 43, mapped_as_node: 39, missing_name: 62, outdated_tags: 55, stale_data: 36, missing_name_en: 32, missing_denom: 25,
};

export function tier(score) {
  return score >= 95 ? 'critical' : score >= 75 ? 'high' : score >= 50 ? 'medium' : 'low';
}

function point(coords) {
  if (!Array.isArray(coords)) return null;
  const [lon, lat] = coords;
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90
    ? { lon, lat } : null;
}

export function metres(a, b) {
  const dx = (a.lon - b.lon) * Math.cos((a.lat + b.lat) * Math.PI / 360);
  return Math.hypot(dx, a.lat - b.lat) * 111195;
}

// Saudi latitudes: a 0.001° bucket is wider than the 60 m search radius.
// Bucket neighbours avoid a cross product of all candidates and suggestions.
function suggestionIndex(items) {
  const bins = new Map();
  for (const item of items) {
    const key = Math.floor(item.lon * 1000) + ',' + Math.floor(item.lat * 1000);
    if (!bins.has(key)) bins.set(key, []);
    bins.get(key).push(item);
  }
  return p => {
    let closest = null;
    let distance = 60;
    const x = Math.floor(p.lon * 1000), y = Math.floor(p.lat * 1000);
    for (let i = x - 1; i <= x + 1; i++) {
      for (let j = y - 1; j <= y + 1; j++) {
        for (const item of bins.get(i + ',' + j) || []) {
          const d = metres(item, p);
          if (d <= distance) { closest = item; distance = d; }
        }
      }
    }
    return closest;
  };
}

export function rankTasks({
  places = [], gaps = [], gridSize, changes = [], detections = [], suggestions = [],
  issuesFor, keyFor, marked, added = [],
}) {
  const tasks = new Map();
  const mapped = new Set(added);
  for (const feature of places) {
    const p = feature.properties;
    if (!p) continue;
    if (p.wikidata || p.qid) mapped.add(p.wikidata || p.qid);
    const coords = point(feature.geometry?.coordinates);
    if (!p.osm_id || !coords || marked(p)) continue;
    const issues = [...issuesFor(p)].sort((a, b) => severity[b.id] - severity[a.id]);
    if (!issues.length) continue;
    const ref = keyFor(p);
    const id = ref + '@' + (p.version || 0);
    const score = (severity[issues[0].id] || 30) + Math.min(4, issues.length - 1);
    tasks.set(id, { id, ref, kind: 'qa', score, issues, props: p, ...coords });
  }
  for (const c of changes) {
    const coords = point(c.coordinates);
    if (!coords || !c.id || (c.triage_status && c.triage_status !== 'unreviewed')) continue;
    const flagged = Array.isArray(c.flags) && c.flags.some(flag => flag !== 'issue-fixed');
    if (c.kind !== 'deleted' && !flagged) continue;
    const id = 'change/' + c.id;
    tasks.set(id, { id, kind: 'change', score: c.kind === 'deleted' ? 93 : 82,
      ref: c.osm_type + '/' + c.osm_id, props: c, ...coords });
  }
  const cells = new Map();
  if (detections.length) for (const g of gaps) cells.set(g.gx + ',' + g.gy, g);
  const linked = new Set();
  const wiki = [];
  for (const f of suggestions) {
    const coords = point(f.geometry?.coordinates);
    const ref = f.properties?.qid;
    if (!coords || !ref || mapped.has(ref)) continue;
    wiki.push({ id: 'wiki/' + ref, ref, kind: 'wiki', props: f.properties, score: 73, ...coords });
  }
  const nearest = suggestionIndex(wiki);
  for (const { props, lat, lon } of detections) {
    if (!props.id || props.my_verdict || !point([lon, lat])) continue;
    const gap = cells.get(Math.floor(lon / gridSize) + ',' + Math.floor(lat / gridSize));
    const match = nearest({ lat, lon });
    if (gap) linked.add(gap);
    if (match) linked.add(match.id);
    const confidence = Math.min(1, Math.max(0, Number(props.confidence) || 0));
    let score = props.dual ? 83 : 68;
    if (gap || match) score = gap && match ? 99 : 95;
    score += confidence * 3;
    const id = 'ai/' + props.id;
    tasks.set(id, { id, kind: 'ai', ref: props.id, score, props, lat, lon, gap, match, confidence });
  }
  // Suppress redundant prompts while an AI candidate is pending. A verdict
  // alone doesn't resolve the other sources or create an OSM feature.
  for (const item of wiki) if (!linked.has(item.id)) tasks.set(item.id, item);
  for (const g of gaps) {
    if (linked.has(g) || !(g.urgency_score >= 50)) continue;
    const coords = point([g.rep_lon ?? g.lon, g.rep_lat ?? g.lat]);
    if (!coords) continue;
    const ref = g.gx + ',' + g.gy;
    const id = 'gap/' + ref;
    tasks.set(id, { id, kind: 'gap', ref, score: 58 + Math.min(g.urgency_score, 100) / 5, gap: g, ...coords });
  }
  return [...tasks.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, 'en'));
}

export function selectTasks(tasks, { kind, priority, skipped, query, area }) {
  const term = query.trim().toLowerCase();
  return tasks.filter(task => {
    if (skipped.has(task.id)) return false;
    if (area && !area.contains([task.lat, task.lon])) return false;
    if (kind !== 'all' && kind !== task.kind) return false;
    if (priority !== 'all' && tier(task.score) !== priority) return false;
    if (!term) return true;
    const p = task.props || {};
    return [task.ref, p.name, p.name_en, p.name_ar, p.region_code, p.region_name, task.match?.ref, task.match?.props.name_ar, task.match?.props.name_en,
      ...task.issues?.map(i => i.id) || []].some(value => String(value ?? '').toLowerCase().includes(term));
  });
}
