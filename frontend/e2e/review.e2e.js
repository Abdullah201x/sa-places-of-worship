import { test, expect, watchPage, open } from './helpers.js';

const feature = (properties, lon = 46.6779) => ({
  type: 'Feature', geometry: { type: 'Point', coordinates: [lon, 24.7121] }, properties,
});
const places = [
  feature({ osm_type: 'way', osm_id: 20, geom_type: 'Polygon', name: 'مسجد النور', name_en: 'Al Noor Mosque',
    building: 'mosque', version: 2, edited_at: '2026-01-01', duplicate_poi: true }),
  feature({ osm_type: 'node', osm_id: 30, geom_type: 'Point', name: 'مسجد الحي', name_en: 'Neighborhood Mosque',
    version: 1, edited_at: '2026-01-04' }, 46.679),
];
// The building of way/20 as the OSM API returns it.
const corners = [[46.6777, 24.712], [46.6781, 24.712], [46.6781, 24.7123], [46.6777, 24.7123]];
const building = { elements: [...corners.map(([lon, lat], id) => ({ type: 'node', id, lon, lat })),
  { type: 'way', id: 20, nodes: [0, 1, 2, 3, 0] }] };

const signIn = page => page.addInitScript(() => {
  localStorage.setItem('osm_access_token', 'test');
  localStorage.setItem('osm_granted_scope', 'read_prefs write_api');
});
const answer = (page, text) => page.locator('.desk-answers button', { hasText: text }).click();
const question = page => page.locator('.desk-ask');
const everywhere = page => page.locator('.desk-areas [data-area=""]');

test.beforeEach(async ({ page }) => {
  // Never ask the real OSM API from a test.
  await page.route('https://api.openstreetmap.org/**', route => route.fulfill(
    route.request().url().endsWith('/way/20/full.json') ? { json: building } : { status: 404, json: {} }));
  await page.route('**/data/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const data = {
      'places_of_worship_sa.geojson': { type: 'FeatureCollection', features: places },
      'worship_gaps_sa.json': { grid_size: .004, cells: [[11669, 6178, 1000, 80, 80]] },
      'suggested_mosques_sa.geojson': { features: [feature({ qid: 'Q55', name_en: 'Nearby suggestion' })] },
    };
    return route.fulfill({ json: data[name] || {} });
  });
});

test('a guest answers one question at a time and nothing is lost on reload', async ({ page }) => {
  const problems = watchPage(page);
  const requests = [];
  page.on('request', r => { if (/suggested_mosques|ai\/detections|reviews\/answers|\/changes/.test(r.url())) requests.push(r.url()); });
  await open(page, '/#lang=en');
  await page.locator('#tab-workspace-review').click();
  await expect(everywhere(page).locator('b')).toHaveText('3');
  await everywhere(page).click();

  // Three problems of one place, worst first, over its outline.
  await expect(question(page)).toContainText('the same mosque');
  await expect(page.locator('.desk-tags')).toContainText('way/20');
  await expect(page.locator('.desk-tags')).toContainText('Question 1 of 3');
  await expect(page.locator('.desk-key')).toBeVisible();
  await expect(page.locator('[data-basemap=satellite]')).toHaveClass(/active/);
  // On a small map the credits fold, so they do not cover the mosque, and open again on request.
  const credits = page.locator('#map .maplibregl-ctrl-attrib');
  if (page.viewportSize().width <= 768) {
    await expect(credits).not.toHaveClass(/compact-show/);
    await expect(credits.getByLabel('Map credits')).toBeVisible();
    await credits.locator('.maplibregl-ctrl-attrib-button').click();
  }
  await expect(credits.locator('.maplibregl-ctrl-attrib-inner')).toContainText('OpenStreetMap');
  await expect(credits.locator('.maplibregl-ctrl-attrib-inner')).toBeVisible();
  await answer(page, 'No, two different ones');
  await expect(question(page)).toContainText('in use as a mosque');
  await expect(page.locator('.desk-road')).toContainText('1 of ');

  // Look back, change the answer, and return to the same question.
  await page.keyboard.press('p');
  await expect(page.locator('.desk-answers [aria-pressed=true]')).toContainText('No, two different ones');
  await answer(page, 'I can’t tell');
  await expect(question(page)).toContainText('in use as a mosque');
  await expect(page.locator('.desk-road')).toContainText('1 of ');

  // A guest is offered a way to sign in, and the answer is already kept.
  await answer(page, 'Yes, it’s a mosque');
  await expect(question(page)).toHaveText('Fix it now');
  await expect(page.locator('[data-do=sign-in]')).toBeVisible();
  await page.locator('[data-do=leave]').click();
  await expect(question(page)).toContainText('know this mosque’s name');

  await page.reload();
  await expect(question(page)).toContainText('know this mosque’s name', { timeout: 60_000 });
  await page.keyboard.press('3');
  await expect(question(page)).toContainText('a mosque here that isn’t on the map');
  expect(await page.evaluate(() => Object.fromEntries(Object.entries(JSON.parse(localStorage.manara_review_answers)).map(([k, v]) => [k, v.answer]))))
    .toEqual({ 'issue/way/20@2/duplicate_poi': 'unsure', 'issue/way/20@2/missing_amenity': 'confirmed', 'issue/way/20@2/missing_name': 'unsure' });
  expect(requests).toEqual([]);
  expect(problems).toEqual([]);
});

test('putting a place off, the end of the road and going back to the map', async ({ page }) => {
  await open(page, '/#lang=en');
  // The panel with the big button is folded away on a phone.
  const start = page.locator('#start-review');
  await (page.viewportSize().width > 768 ? start : page.locator('#tab-workspace-review')).click();
  await page.locator('[data-kind=gap]').click();
  await expect(everywhere(page).locator('b')).toHaveText('1');
  await everywhere(page).click();
  await expect(question(page)).toContainText('a mosque here that isn’t on the map');
  await answer(page, 'No, there isn’t one');
  await expect(page.locator('.desk-rest')).toContainText('Nothing left to review here');
  await expect(page.locator('.desk-rest li')).toHaveText(/Nothing wrong\s*1/);
  await page.locator('[data-do=areas]').click();
  await page.locator('[data-kind=qa]').click();
  await everywhere(page).click();
  await expect(page.locator('.desk-tags')).toContainText('way/20');
  await page.keyboard.press('s');
  await expect(page.locator('.desk-tags')).toContainText('node/30');
  await page.keyboard.press('s');
  await expect(page.locator('.desk-tags')).toContainText('way/20');
  await page.keyboard.press('Escape');
  await expect(page.locator('#review-desk')).toBeHidden();
  await expect(page.locator('[data-basemap=light]')).toHaveClass(/active/);
  await expect(page).not.toHaveURL(/\/review/);
});

test('the next place is a near one, not the most urgent one far away', async ({ page }) => {
  // The far mosque has one problem more than the near one.
  await page.route(/\/data\/places_of_worship_sa\.geojson/, route => route.fulfill({ json: { type: 'FeatureCollection', features: [...places,
    feature({ osm_type: 'node', osm_id: 40, geom_type: 'Point', name: 'مسجد بعيد', version: 1, edited_at: '2026-01-01' }, 47.2)] } }));
  await open(page, '/#lang=en');
  await page.locator('#tab-workspace-review').click();
  await page.locator('[data-kind=qa]').click();
  await everywhere(page).click();
  await expect(page.locator('.desk-tags')).toContainText('way/20');
  for (const place of ['node/30', 'node/40', 'way/20']) {
    await page.keyboard.press('s');
    await expect(page.locator('.desk-tags')).toContainText(place);
  }
});

test('editing and adding open in the panel, with the map still in view', async ({ page }) => {
  await signIn(page);
  const sent = [];
  await page.route('**/api/v1/reviews/answers', r => {
    if (r.request().method() === 'PUT') sent.push(r.request().postDataJSON());
    return r.fulfill({ json: { answers: { 'issue/way/20@2/duplicate_poi': 'dismissed' } } });
  });
  await open(page, '/review#lang=en');
  await page.locator('[data-kind=qa]').click();
  await everywhere(page).click();
  // Answered on another device already.
  await expect(question(page)).toContainText('in use as a mosque');
  await answer(page, 'Yes, it’s a mosque');
  const form = page.locator('#edit-overlay');
  await expect(form.locator('.edit-diff')).toContainText('place_of_worship');
  const [panel, map] = [await form.boundingBox(), await page.locator('#map').boundingBox()];
  const overlap = Math.min(panel.x + panel.width, map.x + map.width) - Math.max(panel.x, map.x);
  const below = Math.min(panel.y + panel.height, map.y + map.height) - Math.max(panel.y, map.y);
  expect(Math.min(overlap, below)).toBeLessThan(2);
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(question(page)).toHaveText('Fix it now');
  await page.locator('[data-do=fixed]').click();
  await expect(question(page)).toContainText('know this mosque’s name');
  await expect.poll(() => sent.map(s => [s.kind, s.ref, s.answer])).toEqual([
    ['issue', 'way/20@2/missing_amenity', 'confirmed'], ['issue', 'way/20@2/missing_amenity', 'fixed'],
  ]);

  await page.locator('[data-do=areas]').click();
  await page.locator('[data-kind=gap]').click();
  await everywhere(page).click();
  await answer(page, 'Yes, I see one');
  await expect(page.locator('#add-mosque-name-ar')).toBeVisible();
  await expect(page.locator('.add-mosque-marker')).toBeVisible();
});

test('satellite finds and recent edits: saved on the server, kept when it fails', async ({ page }) => {
  const problems = watchPage(page);
  await signIn(page);
  await page.route('**/api/v1/me', r => r.fulfill({ json: { osm_uid: 42, can_view_suggestions: true } }));
  await page.route('**/api/v1/ai/detections', r => r.fulfill({
    json: { features: [feature({ id: 'det_1', confidence: .92, dual: true })] },
  }));
  await page.route('**/api/v1/changes?*', r => r.fulfill({ json: { changes: [
    { kind: 'deleted', osm_type: 'node', osm_id: 22, id: 8, coordinates: [46.678, 24.712], name: 'Removed mosque' },
  ] } }));
  await page.route('**/api/v1/ai/detections/det_1/review', r => r.fulfill({ json: { my_verdict: 'negative' } }));
  await open(page, '/review#lang=ar');
  await everywhere(page).click();
  await expect(question(page)).toHaveText('هل المبنى المحدد مسجد؟');
  await page.locator('#topbar-btn-lang').click();
  await expect(question(page)).toHaveText('Is the outlined building a mosque?');
  await expect(page.locator('#desk-body')).toContainText('92%');
  const request = page.waitForRequest('**/api/v1/ai/detections/det_1/review');
  await answer(page, 'No, not a mosque');
  expect((await request).postDataJSON()).toEqual({ verdict: 'negative' });

  // The server refuses the first try: the question stays.
  await expect(question(page)).toContainText('Was that right?');
  await answer(page, 'No, flag it');
  await expect(page.locator('#desk-body')).not.toHaveAttribute('inert', '');
  await expect(question(page)).toContainText('Was that right?');
  await page.route('**/api/v1/changes/8/triage', r => r.fulfill({ json: { status: 'ok' } }));
  await answer(page, 'No, flag it');
  await expect(page.locator('.desk-tags')).toContainText('way/20');

  // Other answers don't wait for the server; the page says when one didn't arrive.
  await answer(page, 'No, two different ones');
  await expect(question(page)).toContainText('in use as a mosque');
  await expect(page.locator('#desk-feedback')).toContainText('did not reach the server');
  await page.locator('#tab-workspace-qa').click();
  await expect(page.locator('#review-desk')).toBeHidden();
  await expect(page.locator('#qa-workspace')).toBeVisible();
  expect(problems).toEqual([]);
});

test('answers that did not reach the server are sent again', async ({ page }) => {
  const problems = watchPage(page);
  await signIn(page);
  // Given before signing in.
  await page.addInitScript(() => {
    localStorage.manara_review_answers ??= JSON.stringify({ 'issue/way/20@2/duplicate_poi': { answer: 'unsure' } });
  });
  const sent = [];
  let status = 503;
  await page.route('**/api/v1/reviews/answers', route => {
    if (route.request().method() !== 'PUT') return route.fulfill({ json: { answers: {} } });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status, json: {} });
  });
  await open(page, '/review#lang=en');
  const note = page.locator('#desk-feedback');
  const again = note.getByRole('button', { name: 'Send again' });

  // Opening the tab tries at once, and so does a returning connection.
  await expect(again).toBeVisible();
  expect(sent).toEqual([{ kind: 'issue', ref: 'way/20@2/duplicate_poi', answer: 'unsure' }]);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => sent.length).toBe(2);
  await expect(again).toBeVisible();

  // The question in hand and the focus stay where they are.
  await everywhere(page).click();
  await expect(question(page)).toContainText('in use as a mosque');
  await again.press('Enter');
  await expect.poll(() => sent.length).toBe(3);
  await expect(again).toBeFocused();
  await expect(page.locator('.toast-notification')).toContainText('Try again later');
  status = 200;
  await again.press('Enter');
  await expect(note).toBeEmpty();
  await expect(question(page)).toBeFocused();
  await expect(page.locator('.toast-notification')).toContainText('reached the server');
  expect(await page.evaluate(() => JSON.parse(localStorage.manara_review_answers)))
    .toEqual({ 'issue/way/20@2/duplicate_poi': { answer: 'unsure', sent: true } });

  // Nothing is left, so opening the tab again sends nothing.
  await page.reload();
  await expect(question(page)).toContainText('in use as a mosque', { timeout: 60_000 });
  expect(sent.length).toBe(4);
  expect(problems).toEqual([]);
});

test('the part of the map in view stays the area while the map moves', async ({ page }) => {
  // A resize during startup must not overwrite the incoming permalink.
  await page.route('**/data/summary.json', async route => {
    await new Promise(resolve => setTimeout(resolve, 500));
    await route.fulfill({ json: {} });
  });
  await open(page, '/#map=20/24.7121/46.6779&lang=en');
  await expect(page).toHaveURL(/map=20[/]24[.]71210[/]46[.]67790/, { timeout: 2000 });
  await page.locator('#tab-workspace-review').click();
  await expect(page.locator('[data-area=box] b')).toHaveText('1');
  await page.locator('[data-area=box]').click();
  for (let i = 0; i < 3; i++) await page.locator('.desk-answers button').last().click();
  await expect(page.locator('.desk-rest')).toContainText('Nothing left to review here');
  await page.locator('#desk-close').click();
  await expect(page.locator('#tab-workspace-map')).toHaveClass(/active/);
  await expect(page.locator('[data-basemap=light]')).toHaveClass(/active/);
  await expect(page.locator('#qibla-compass-toggle')).not.toBeChecked();
  await expect(page).toHaveURL(/map=20[/]24[.]71210[/]46[.]67790/);
});
