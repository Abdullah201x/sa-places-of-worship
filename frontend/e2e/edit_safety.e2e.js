import { test, expect, open } from './helpers.js';

// A signed-in mapper and a stand-in for the OSM API; handle() answers the calls a test cares about.
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
async function fakeOsm(page, handle) {
  await page.addInitScript(() => {
    localStorage.setItem('osm_access_token', 'test');
    localStorage.setItem('osm_granted_scope', 'read_prefs write_api write_notes');
    localStorage.setItem('osm_user_display_name', 'tester');
    localStorage.setItem('osm_uid', '7');
  });
  await page.route('https://api.openstreetmap.org/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/0.6/', '');
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const answer = await handle(path, request);
    if (answer === 'drop') return route.abort('connectionreset');
    if (answer !== undefined) return route.fulfill({ headers, ...(typeof answer === 'string' ? { body: answer } : answer) });
    if (path === 'user/details.json') return route.fulfill({ headers, json: { user: { id: 7, display_name: 'tester' } } });
    if (path === 'changeset/create') return route.fulfill({ headers, body: '900' });
    return route.fulfill({ headers, body: '' });
  });
}

test('a mosque whose reply was lost is not added twice', async ({ page }) => {
  let creates = 0, offline = true;
  await fakeOsm(page, path => {
    if (path === 'node/create') { creates++; return 'drop'; } // saved, but the reply never arrives
    if (path === 'changeset/900/download') {
      return offline ? 'drop' : '<osmChange version="0.6"><create><node id="4242" version="1" lat="24.7136" lon="46.6753"><tag k="amenity" v="place_of_worship"/><tag k="name" v="مسجد التجربة"/></node></create></osmChange>';
    }
  });
  await open(page, '/#map=17/24.7136/46.6753&lang=en');
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await page.locator('.custom-context-popup .ctx-add-mosque').click();
  await page.locator('#add-mosque-name-ar').fill('مسجد التجربة');
  await page.locator('#btn-submit-add-mosque').click();
  await expect(page.getByText('not added twice')).toBeVisible();
  offline = false;
  await page.locator('#btn-submit-add-mosque').click();
  await expect(page.locator('#sb-selection')).toContainText('node/4242');
  expect(creates).toBe(1);
});

const queued = (id, version) => ({ type: 'node', id, expectedVersion: version, fixId: 'missing_name_en', label: `Mosque ${id}`,
  edits: { set: { 'name:en': 'Mine' } }, summary: 'add name:en', placeKey: `node/${id}`, source: 'survey' });
const node = (id, version, tags = '') => `<osm version="0.6"><node id="${id}" version="${version}" lat="24.7" lon="46.7">${tags}</node></osm>`;
const queue = page => page.evaluate(() => JSON.parse(localStorage.getItem('manara_pending_edits_v1')).map(i => i.id));

const mosques = [
  { osm_type: 'way', osm_id: 20, geom_type: 'Polygon', name: 'مسجد', building: 'mosque', version: 2, edited_at: '2026-01-01' },
  { osm_type: 'node', osm_id: 30, geom_type: 'Point', name: 'مسجد الحي', version: 1, edited_at: '2026-01-04' },
].map((properties, i) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [46.6779 + i / 100, 24.7121] } }));
const showMosques = page => page.route('**/data/**', route => route.fulfill({
  json: route.request().url().includes('places_of_worship_sa.geojson') ? { type: 'FeatureCollection', features: mosques } : {} }));
const stored = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem(k)) || {}, key);

test('an upload that ends late answers its own question, not the one in hand', async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await fakeOsm(page, async (path, request) => {
    if (path !== 'way/20') return undefined;
    if (request.method() === 'GET') return '<osm version="0.6"><way id="20" version="2"><tag k="building" v="mosque"/></way></osm>';
    await held;
    return '3';
  });
  await showMosques(page);
  await open(page, '/review#lang=en');
  await page.locator('[data-kind=qa]').click();
  await page.locator('.desk-areas [data-area=""]').click();
  const answer = text => page.locator('.desk-answers button', { hasText: text }).click();
  await answer('Yes, it’s a mosque');
  const uploading = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/way/20'));
  await page.locator('#edit-overlay .auth-submit-btn').click();
  await uploading;
  await page.keyboard.press('Escape');
  await answer('Leave it for someone else');
  await expect(page.locator('.desk-ask')).toContainText('know this mosque’s name');
  await answer('Yes, I know it');
  release();
  const answers = async () => Object.fromEntries(Object.entries(await stored(page, 'manara_review_answers')).map(([k, v]) => [k, v.answer]));
  await expect.poll(async () => (await answers())['issue/way/20@2/missing_amenity']).toBe('fixed');
  expect((await answers())['issue/way/20@2/missing_name']).toBe('confirmed');
  await expect(page.locator('.desk-ask')).toHaveText('Fix it now');
});

test('keys in the QA list act on its row, not on the place behind it', async ({ page }) => {
  await showMosques(page);
  let josm = 0;
  await page.route('http://127.0.0.1:8111/**', route => { josm++; return route.fulfill({ body: 'OK' }); });
  await open(page, '/#mode=improve&place=way/20&lang=en');
  await expect(page.locator('#sb-selection')).toContainText('way/20');
  await page.keyboard.press('l');
  const row = page.locator('.qa-row.selected .qa-cell-obj');
  await expect(row).toHaveText('way/20');
  while (await row.textContent() !== 'node/30') await page.keyboard.press('j');
  await page.keyboard.press('f');
  await expect(page.locator('.qa-row.selected .qa-cell-status')).toContainText('Fixed');
  expect(Object.keys(await stored(page, 'gcc_review_marks'))).toEqual(['node/30']);
  expect(josm).toBe(0);

  // Looking at a row starts focus mode; back in the list, its keys must not act either.
  await page.keyboard.press('Enter');
  await expect(page.locator('#qa-workspace')).toBeHidden();
  await page.keyboard.press('l');
  await expect(row).toHaveText('way/20');
  await page.keyboard.press('s');
  await expect.poll(async () => (await stored(page, 'gcc_review_marks'))['way/20']?.status).toBe('skipped');
  expect((await stored(page, 'gcc_review_marks'))['node/30'].status).toBe('fixed');
});

test('rejecting a sprint tile never rejects one the dialog was closed for', async ({ page }) => {
  await fakeOsm(page, () => undefined);
  const tile = (id, lon) => ({ tile_id: id, bbox: [lon, 24.7, lon + 0.02, 24.72], state: 'mapped', rev: 3, workload: 1, mapped_by: 1, lock: null });
  const tiles = [tile('1:1', 46.7), tile('2:1', 46.72)];
  const rejected = [];
  // Match nested tile routes too. A wildcard attached to "test" stops at "/".
  await page.route(url => /^\/api\/v1\/sprints\/test(?:\/tiles(?:\/[^/]+)?)?$/.test(url.pathname), route => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() === 'PUT') {
      const id = decodeURIComponent(pathname.split('/').pop());
      rejected.push(id);
      return route.fulfill({ json: { ...tiles.find(x => x.tile_id === id), state: 'invalidated', rev: 4 } });
    }
    return route.fulfill({ json: pathname.endsWith('/tiles') ? { rev_max: 3, tiles } : { id: 1, slug: 'test', title: { en: 'Test' }, hashtag: '#t', status: 'active' } });
  });
  await page.goto('/tasks?sprint=test', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.tile-cell')).toHaveCount(2);
  await page.locator('#btn-view-grid').click();
  await page.locator('[data-tile-id="1:1"]').click();
  await page.keyboard.press('x');
  await page.locator('#btn-cancel-invalidate').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#invalidate-modal')).toBeHidden();
  await page.locator('[data-tile-id="2:1"]').click();
  await page.locator('#btn-action-invalidate').click();
  await page.locator('#invalidate-reason-input').fill('Missing outline');
  await page.locator('#btn-confirm-invalidate').click();
  await expect(page.locator('.inspector-state-pill')).toHaveClass(/invalidated/);
  expect(rejected).toEqual(['2:1']);
});

test('a fix queued while a batch uploads is kept', async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await fakeOsm(page, async (path, request) => {
    if (path !== 'node/1') return undefined;
    if (request.method() === 'GET') return node(1, 3);
    await held;
    return '4';
  });
  await page.addInitScript(items => localStorage.setItem('manara_pending_edits_v1', items), JSON.stringify([queued(1, 3)]));
  await open(page, '/#lang=en');
  await page.locator('#batch-dock').click();
  const upload = page.locator('#batch-overlay .auth-submit-btn');
  await upload.click();
  await page.evaluate(item => {
    const key = 'manara_pending_edits_v1';
    localStorage.setItem(key, JSON.stringify([...JSON.parse(localStorage.getItem(key)), item]));
  }, queued(2, 1));
  release();
  await expect.poll(() => queue(page)).toEqual([2]);
});

test('retrying a conflict shows what it would replace, and cancelling changes nothing', async ({ page }) => {
  let puts = 0;
  await fakeOsm(page, (path, request) => {
    if (path !== 'node/1') return undefined;
    if (request.method() === 'GET') return node(1, 5, '<tag k="name:en" v="Theirs"/>');
    puts++;
    return '6';
  });
  await page.addInitScript(items => localStorage.setItem('manara_pending_edits_v1', items), JSON.stringify([queued(1, 3)]));
  await open(page, '/#lang=en');
  await page.locator('#batch-dock').click();
  await page.locator('#batch-overlay .auth-submit-btn').click();
  await expect(page.locator('#batch-overlay')).not.toBeVisible();
  expect(puts).toBe(0);

  await page.locator('#batch-dock').click();
  await expect(page.locator('.batch-conflict-tag')).toBeVisible();
  let asked = '';
  page.once('dialog', d => { asked = d.message(); d.dismiss(); });
  const retry = page.locator('#batch-overlay .batch-list button').first();
  await retry.click();
  await expect.poll(() => asked).toContain('name:en: Theirs → Mine');
  await expect(page.locator('.batch-conflict-tag')).toBeVisible();

  page.once('dialog', d => d.accept());
  await retry.click();
  await expect(page.locator('.batch-conflict-tag')).toHaveCount(0);
  await page.locator('#batch-overlay .auth-submit-btn').click();
  await expect.poll(() => queue(page)).toEqual([]);
  expect(puts).toBe(1);
});
