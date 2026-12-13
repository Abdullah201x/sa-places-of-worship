import { describe, expect, it } from 'vitest';
import { rankTasks, selectTasks, tier } from '../src/review_queue.js';

const point = (properties, lon = 46.6779, lat = 24.7121) => ({ properties, geometry: { coordinates: [lon, lat] } });
const gap = { gx: 11669, gy: 6178, lat: 24.714, lon: 46.678, urgency_score: 81 };
const candidate = { props: { id: 'sat1', confidence: .97 }, lat: 24.7121, lon: 46.6779 };
const build = options => rankTasks({
  keyFor: p => p.osm_type + '/' + p.osm_id, issuesFor: p => p.issues, marked: p => p.reviewed,
  gridSize: .004, ...options,
});
const qa = { osm_type: 'way', osm_id: 1, version: 4, name: 'مسجد النور',
  issues: [{ id: 'missing_name_en' }, { id: 'duplicate_poi' }] };

describe('priority queue', () => {
  it('groups all issues of one version, respects marks and keeps types distinct', () => {
    const tasks = build({ places: [point(qa), point(qa), point({ ...qa, osm_id: 2, reviewed: true }),
      point({ ...qa, osm_type: 'node', issues: [{ id: 'missing_name_en' }] })] });
    expect(tasks.map(x => x.id)).toEqual(['way/1@4', 'node/1@4']);
    expect(tasks[0].issues.map(i => i.id)).toEqual(['duplicate_poi', 'missing_name_en']);
    expect(tasks.map(x => tier(x.score))).toEqual(['high', 'low']);
  });

  it('links adjacent buckets by metres, not just grid membership, and avoids double prompts', () => {
    const result = build({ places: [point(qa)], gaps: [gap], detections: [candidate],
      suggestions: [point({ qid: 'Q1' }, 46.6782), point({ qid: 'Q2' }, 46.679)] });
    expect(result.map(x => x.id)).toEqual(['ai/sat1', 'way/1@4', 'wiki/Q2']);
    expect(result[0].match.ref).toBe('Q1');
    expect(result[0].gap).toBe(gap);
    expect(tier(result[0].score)).toBe('critical');
  });

  it('ignores reviewed AI, mapped QIDs, low urgency gaps and invalid coordinates', () => {
    const result = build({ detections: [{ ...candidate, props: { id: 'sat1', my_verdict: 'unsure' } }],
      gaps: [gap, { ...gap, gx: 9, urgency_score: 49 }], added: ['Q1'],
      places: [point({ ...qa, wikidata: 'Q2', issues: [] })],
      suggestions: [point({ qid: 'Q1' }), point({ qid: 'Q2' }), point({ qid: 'Q3' }, null)] });
    expect(result.map(x => x.kind)).toEqual(['gap']);
  });

  it('prioritizes pending deletions and flagged changes, and matches Arabic or IDs', () => {
    const change = { id: 44, kind: 'deleted', coordinates: [46, 24], osm_type: 'way', osm_id: 79 };
    const result = build({ places: [point(qa)], changes: [change, { ...change, id: 45, triage_status: 'reviewed' },
      { ...change, id: 48, kind: 'modified', flags: ['issue-fixed'] },
      { ...change, id: 46, kind: 'modified' }, { ...change, id: 47, kind: 'modified', flags: ['name-lost'] }] });
    expect(result.map(x => x.id)).toEqual(['change/44', 'way/1@4', 'change/47']);
    const filters = { priority: 'high', kind: 'all', query: 'النور', skipped: new Set(['change/47']) };
    expect(selectTasks(result, filters).map(x => x.id)).toEqual(['way/1@4']);
    expect(selectTasks(result, { ...filters, query: 'WAY/79', kind: 'change' }).map(x => x.id)).toEqual(['change/44']);
  });
});
