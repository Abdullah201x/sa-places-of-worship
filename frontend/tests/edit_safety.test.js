import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const storage = () => {
  const s = {};
  return { getItem: k => s[k] ?? null, setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; }, clear: () => Object.keys(s).forEach(k => delete s[k]) };
};
vi.stubGlobal('localStorage', storage());
vi.stubGlobal('sessionStorage', storage());
vi.stubGlobal('document', { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, dispatchEvent() {} });

const { EditBatch } = await import('../src/editing.js');
const { OsmApi, PendingReports } = await import('../src/osm_api.js');

const fix = (id, extra = {}) => ({ type: 'way', id, fixId: 'missing_name_en', expectedVersion: 3, edits: { set: { 'name:en': 'A' } }, ...extra });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('osm_uid', '7');
  OsmApi._unconfirmedAdd = null;
});
afterEach(() => vi.useRealTimers());

describe('EditBatch.settle', () => {
  const uploaded = [fix(1), fix(2)];
  const results = [{ ...fix(1), status: 'success', newVersion: 4 }, { ...fix(2), status: 'conflict' }];

  it('keeps fixes queued while the upload was running and flags the failed ones', () => {
    EditBatch.replace([...uploaded, fix(3)]);
    EditBatch.settle(uploaded, results);
    expect(EditBatch.items().map(i => [i.id, i.lastStatus])).toEqual([[2, 'conflict'], [3, undefined]]);
  });

  it('keeps an answer changed during the upload, on top of the version just uploaded', () => {
    EditBatch.replace([fix(1, { edits: { set: { 'name:en': 'B' } } })]);
    EditBatch.settle(uploaded, results);
    expect(EditBatch.items()).toEqual([fix(1, { edits: { set: { 'name:en': 'B' } }, expectedVersion: 4 })]);
  });

  it('does not bring back a fix removed during the upload', () => {
    EditBatch.replace([fix(1)]);
    EditBatch.settle(uploaded, results);
    expect(EditBatch.items()).toEqual([]);
  });
});

it('accepting a version covers every queued fix of that element only', () => {
  EditBatch.replace([fix(1, { lastStatus: 'conflict' }), fix(1, { fixId: 'outdated_tags' }), fix(2)]);
  EditBatch.acceptVersion('way', 1, 9);
  expect(EditBatch.items().map(i => i.expectedVersion)).toEqual([9, 9, 3]);
  expect(EditBatch.items()[0].lastStatus).toBeUndefined();
});

describe('OsmApi.applyEdits versions', () => {
  const live = (version, tags = {}) => {
    vi.spyOn(OsmApi, 'canEdit').mockReturnValue(true);
    vi.spyOn(OsmApi, 'fetchElement').mockResolvedValue({ tags, version });
    vi.spyOn(OsmApi, 'openChangeset').mockResolvedValue('5');
    vi.spyOn(OsmApi, 'closeChangeset').mockResolvedValue();
    return vi.spyOn(OsmApi, '_uploadElement').mockResolvedValue(version + 1);
  };

  it('never uploads over a newer version, even for an item an older release marked force', async () => {
    const upload = live(5);
    const { results } = await OsmApi.applyEdits([fix(1, { force: true })], { deferReport: true });
    expect(results[0]).toMatchObject({ status: 'conflict', currentVersion: 5 });
    expect(upload).not.toHaveBeenCalled();
  });

  it('checks the version of every fix merged for one element', async () => {
    live(5);
    const { results } = await OsmApi.applyEdits([fix(1, { expectedVersion: 5 }), fix(1, { fixId: 'outdated_tags' })], { deferReport: true });
    expect(results.map(r => r.status)).toEqual(['conflict', 'conflict']);
  });

  it('is unchanged, not a conflict, when OSM already has the edit', async () => {
    live(5, { 'name:en': 'A' });
    const { results } = await OsmApi.applyEdits([fix(1)], { deferReport: true });
    expect(results[0].status).toBe('unchanged');
  });

  it('records what was uploaded when the login expires halfway', async () => {
    live(3).mockResolvedValueOnce(4).mockRejectedValueOnce(new Error('AUTH_EXPIRED'));
    const done = OsmApi.applyEdits([fix(1), fix(2), fix(3)], { deferReport: true });
    await vi.runAllTimersAsync();
    const { changesetId, results } = await done;
    expect(changesetId).toBe('5');
    expect(results.map(r => r.status)).toEqual(['success', 'error', 'error']);
  });
});

describe('OsmApi.addNode after a lost reply', () => {
  const add = { lat: 24.7, lon: 46.7, tags: { name: 'م' }, comment: 'c', source: 's' };
  let create, find, open;
  beforeEach(() => {
    vi.spyOn(OsmApi, 'canEdit').mockReturnValue(true);
    open = vi.spyOn(OsmApi, 'openChangeset').mockResolvedValue('9');
    vi.spyOn(OsmApi, 'closeChangeset').mockResolvedValue();
    vi.spyOn(OsmApi, 'reportEdit').mockResolvedValue();
    create = vi.spyOn(OsmApi, 'createNode').mockRejectedValue(new TypeError('Failed to fetch'));
    find = vi.spyOn(OsmApi, 'findCreatedNode');
  });

  it('returns the node when OSM did save it', async () => {
    find.mockResolvedValue({ nodeId: 100, tags: { name: 'م' } });
    expect(await OsmApi.addNode(add)).toEqual({ changesetId: '9', nodeId: 100, tags: { name: 'م' } });
  });

  it('fails normally when OSM did not save it, and a retry creates it', async () => {
    find.mockResolvedValue(null);
    await expect(OsmApi.addNode(add)).rejects.toThrow('Failed to fetch');
    create.mockResolvedValue(101);
    expect((await OsmApi.addNode(add)).nodeId).toBe(101);
  });

  it('checks the first attempt before a retry adds anything', async () => {
    find.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ nodeId: 100, tags: {} });
    await expect(OsmApi.addNode(add)).rejects.toThrow('NODE_UNCONFIRMED');
    await expect(OsmApi.addNode(add)).rejects.toThrow('NODE_UNCONFIRMED');
    expect((await OsmApi.addNode(add)).nodeId).toBe(100);
    expect(create).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('does not look for a node OSM refused', async () => {
    create.mockRejectedValue(new Error('PUT node/create: HTTP 400 bad'));
    await expect(OsmApi.addNode(add)).rejects.toThrow('HTTP 400');
    expect(find).not.toHaveBeenCalled();
  });
});

describe('PendingReports', () => {
  const reply = status => ({ ok: status < 300, status });

  it('keeps a failed report and sends it again', async () => {
    const send = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(reply(503)).mockResolvedValue(reply(200));
    vi.stubGlobal('fetch', send);
    await OsmApi.reportEdit('55');
    expect(PendingReports.list().map(r => r.id)).toEqual([55]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(PendingReports.list()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30000);
    expect(PendingReports.list()).toEqual([]);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('drops a report that is refused for good', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(403)));
    await OsmApi.reportEdit('55');
    expect(PendingReports.list()).toEqual([]);
  });

  it('sends only the reports of the signed-in user', async () => {
    const send = vi.fn().mockResolvedValue(reply(200));
    vi.stubGlobal('fetch', send);
    PendingReports.add(1);
    localStorage.setItem('osm_uid', '8');
    await PendingReports.flush();
    expect(send).not.toHaveBeenCalled();
    expect(PendingReports.list()).toHaveLength(1);
  });
});
