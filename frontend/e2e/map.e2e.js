import { test, expect, watchPage, open, viewCount, mapCentre } from './helpers.js';

const POPUP = '.maplibregl-popup';
const PLACE = 'way/1305005679'; // مسجد السلولي, Riyadh
const url = hash => `/${hash}&lang=en`;

// The permalink uses the legacy zoom numbering.
const zoomInUrl = page => page.evaluate(() => Number(new URLSearchParams(location.hash.slice(1)).get('map')?.split('/')[0]));
const collection = features => ({ type: 'FeatureCollection', features });
const point = (lon, lat, properties) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties,
});

test('renders the data and counts what is in view', async ({ page }) => {
  const problems = watchPage(page);
  await open(page, url('#map=12/24.7136/46.6753'));
  await expect(page.locator('#loading-overlay')).toHaveClass(/hidden/); // faded out with opacity, which Playwright still counts as visible
  expect(await viewCount(page)).toBeGreaterThan(500);
  expect(problems).toEqual([]);
});

test('a permalinked place is selected and shown in the details panel', async ({ page }) => {
  await open(page, url(`#place=${PLACE}`));
  await expect(page.locator('#sb-selection')).toContainText(PLACE);
  await expect(page.locator('#details-name-ar')).toHaveText('مسجد السلولي');
});

test('the top bar search finds a mosque by name and selects it, from any mode', async ({ page }) => {
  await open(page, url('#map=12/24.7136/46.6753&mode=gap'));
  await page.locator('#btn-command-palette').click();
  await page.locator('#command-palette-input').fill('السلولي');
  const first = page.locator('#command-palette-results .palette-item').first();
  await expect(first).toContainText('السلولي');
  await page.keyboard.press('Enter');
  await expect(page.locator('#command-palette-dialog')).not.toBeVisible();
  await expect(page.locator('#details-name-ar')).toContainText('السلولي');
  await expect(page.locator('#mode-poi')).toHaveClass(/active/);
  await expect.poll(() => zoomInUrl(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(17);
});

test('on a phone, a searched mosque ends up on the map above the open panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, url('#map=8/21.4/39.8'));
  await page.locator('#btn-command-palette').click();
  await page.locator('#command-palette-input').fill('السلولي');
  await page.keyboard.press('Enter');
  await expect.poll(() => zoomInUrl(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(17);
  await expect.poll(() => viewCount(page)).toBeGreaterThan(0);
});

test('on a phone, the next button brings the place into view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, url('#map=12/24.7136/46.6753'));
  await page.keyboard.press('n');
  await expect.poll(() => zoomInUrl(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(17);
  await expect.poll(() => viewCount(page)).toBeGreaterThan(0);
});

test('clicking a place opens its popup and selects it', async ({ page }) => {
  await open(page, url('#map=16/24.72435/46.67189'));
  const c = await mapCentre(page);
  await page.mouse.click(c.x, c.y);
  await expect(page.locator(POPUP)).toBeVisible();
  await expect(page.locator('#sb-selection')).toContainText(PLACE);
});

test('clicking a cluster zooms in', async ({ page }) => {
  await page.route(url => url.pathname === '/data/places_of_worship_sa.geojson', route => route.fulfill({
    json: collection([
      point(46.6753, 24.7136, { osm_id: 1, osm_type: 'node', geom_type: 'Point', religion: 'muslim', edited_at: '2026-01-01' }),
      point(46.6753, 24.7156, { osm_id: 2, osm_type: 'node', geom_type: 'Point', religion: 'muslim', edited_at: '2026-01-02' }),
    ]),
  }));
  await open(page, url('#map=12/24.7136/46.6753'));
  await expect.poll(() => viewCount(page)).toBe(2);
  const before = await zoomInUrl(page);
  // A cluster on the open part of the map, clear of the sidebar and the top bar.
  const cluster = page.locator('#map .marker-cluster-custom').getByText('2', { exact: true });
  await expect(cluster).toBeVisible();
  await cluster.click();
  await expect.poll(() => zoomInUrl(page), { timeout: 15_000 }).toBeGreaterThan(before);
});

test('right-click opens the add-mosque menu and drops the pin', async ({ page }) => {
  // The add menu belongs to empty map space. An existing feature at the
  // clicked pixel can consume the event as the published dataset changes.
  await page.route('**/data/**', route => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith('/places_of_worship_sa.geojson')
      ? collection([])
      : {},
  }));
  await open(page, url('#map=14/24.7136/46.6753'));
  const centre = await mapCentre(page);
  await page.mouse.click(centre.x, centre.y, { button: 'right' });
  const addMosque = page.locator('.custom-context-popup .ctx-add-mosque');
  await expect(addMosque).toBeVisible();
  await addMosque.click();
  await expect(page.locator('.add-mosque-marker')).toBeVisible();
  await expect(page.locator('#add-mosque-coords-display')).toHaveText(/^\d+\.\d+, \d+\.\d+$/);
});

test('all four basemaps can be selected, with the compass following the satellite', async ({ page }) => {
  const problems = watchPage(page);
  await open(page, url('#map=13/24.7136/46.6753'));
  for (const key of ['light', 'streets', 'satellite', 'dark']) {
    await page.locator(`[data-basemap=${key}]`).click();
    await page.waitForTimeout(1200);
    await expect(page.locator(`[data-basemap=${key}]`)).toHaveClass(/active/);
    const compassShown = await page.evaluate(() => !document.getElementById('qibla-compass').classList.contains('hidden'));
    expect(compassShown).toBe(key === 'satellite');
  }
  expect(problems).toEqual([]);
});

test('gap and improve modes redraw, and the density sliders work', async ({ page }) => {
  const problems = watchPage(page);
  await open(page, url('#map=11/24.7136/46.6753'));
  for (const mode of ['gap', 'improve', 'poi']) {
    await page.locator(`#mode-${mode}`).click();
    await page.waitForTimeout(1200);
    await expect(page.locator(`#mode-${mode}`)).toHaveClass(/active/);
    expect(await viewCount(page)).toBeGreaterThan(0);
  }
  await page.locator('.more-settings summary').click();
  await page.locator('#slider-radius').fill('40');
  await page.locator('#slider-blur').fill('30');
  await page.waitForTimeout(500);
  expect(problems).toEqual([]);
});

test('Wikidata suggestions load, cluster and open a popup', async ({ page }) => {
  await page.route('**/api/v1/me', route => route.fulfill({
    json: { osm_uid: 42, can_view_suggestions: true },
  }));
  await page.route(url => url.pathname === '/data/suggested_mosques_sa.geojson', route => route.fulfill({
    json: collection([
      point(39.6124, 24.4784, { qid: 'Q900000001', name_en: 'Fixture mosque' }),
      point(39.6094, 24.4804, { qid: 'Q900000002', name_en: 'North fixture mosque' }),
      point(39.6095, 24.4804, { qid: 'Q900000003', name_en: 'West fixture mosque' }),
    ]),
  }));
  await open(page, url('#map=16/24.4784/39.6124'));
  await page.locator('#suggestions-section label.switch').click();
  await expect(page.locator('#suggestions-badge')).toContainText('3 suggestions');
  await expect(page.locator('.suggestion-cluster')).toHaveText('2');
  const c = await mapCentre(page);
  await page.mouse.click(c.x, c.y);
  await expect(page.locator('.suggestion-popup')).toContainText('Fixture mosque');
});

test('the permalink follows a pan', async ({ page }) => {
  await open(page, url('#map=12/24.7136/46.6753'));
  const c = await mapCentre(page);
  await page.mouse.move(c.x - 300, c.y - 100);
  await page.mouse.down();
  await page.mouse.move(c.x - 100, c.y - 40, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('map')), { timeout: 10_000 })
    .not.toBe('12/24.71360/46.67530');
});
