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
