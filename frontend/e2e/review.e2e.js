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

test.beforeEach(async ({ page }) => {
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

test('guest queue, filters, skip, undo, mark and inspect', async ({ page }) => {
  const problems = watchPage(page);
  const restricted = [];
  page.on('request', r => { if (/suggested_mosques|ai\/detections/.test(r.url())) restricted.push(r.url()); });
  await open(page, '/#lang=en');
  await page.locator('#tab-workspace-review').click();
  await expect(page.locator('#desk-count')).toHaveText('3');
  await expect(page.locator('#desk-feedback')).toContainText('Changes');
  await expect(page.locator('.desk-card')).toContainText('Mapped twice');
  await expect(page.locator('.review-target')).toBeVisible();
  await page.locator('.desk-fixes summary').click();
  await page.locator('[data-do=fix-missing_amenity]').click();
  await expect(page.locator('#edit-overlay')).not.toHaveClass(/hidden/);
  await expect(page.locator('#edit-overlay .edit-diff')).toContainText('place_of_worship');
  await page.keyboard.press('Escape');
  await expect(page.locator('#edit-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('#desk-count')).toHaveText('3');
  await page.keyboard.press('s');
  await expect(page.locator('#desk-count')).toHaveText('2');
  await page.locator('[data-do=undo]').click();
  await expect(page.locator('#desk-count')).toHaveText('3');
  if (await page.locator('#desk-toggle').isVisible()) await page.locator('#desk-toggle').click();
  await page.locator('#desk-filters select[name=priority]').selectOption('high');
  await expect(page.locator('#desk-count')).toHaveText('1');
  await page.locator('#desk-filters select[name=priority]').selectOption('all');
  await page.locator('#desk-filters input[type=search]').fill('way/20');
  await page.locator('[data-do=fixed]').click();
  await expect(page.locator('.desk-empty')).toBeVisible();
  await page.locator('[data-do=undo]').click();
  await page.locator('[data-do=inspect]').click();
  await expect(page.locator('#review-desk')).toBeHidden();
  await expect(page.locator('#details-name-ar')).toHaveText('مسجد النور');
  expect(restricted).toEqual([]);
  expect(problems).toEqual([]);
});

test('authorized evidence, server-backed verdict, failed triage and language switch', async ({ page }) => {
  const problems = watchPage(page);
  await page.route('**/api/v1/me', r => r.fulfill({ json: { osm_uid: 42, can_view_suggestions: true } }));
  await page.route('**/api/v1/ai/detections', r => r.fulfill({
    json: { features: [feature({ id: 'det_1', confidence: .92, dual: true })] },
  }));
  await page.route('**/api/v1/changes?*', r => r.fulfill({ json: { changes: [
    { kind: 'deleted', osm_type: 'node', osm_id: 22, id: 8, coordinates: [46.61, 24.7], name: 'Removed mosque' },
  ] } }));
  await page.route('**/api/v1/ai/detections/det_1/review', r => r.fulfill({ json: { my_verdict: 'positive' } }));
  await open(page, '/review#lang=ar');
  await expect(page.locator('.desk-card')).toContainText('حرجة');
  await expect(page.locator('.desk-card')).toContainText('Q55');
  await page.locator('#topbar-btn-lang').click();
  await expect(page.locator('.desk-card')).toContainText('Road grid');
  await expect(page.locator('.desk-card')).toContainText('92%');
  const request = page.waitForRequest('**/api/v1/ai/detections/det_1/review');
  await page.locator('[data-do=positive]').click();
  expect((await request).postDataJSON()).toEqual({ verdict: 'positive' });
  await expect(page.locator('.desk-card')).toContainText('Removed mosque');
  await page.locator('[data-do=reviewed]').click();
  await expect(page.locator('#desk-content')).not.toHaveAttribute('inert', '');
  await expect(page.locator('.desk-card')).toContainText('Removed mosque');
  await page.route('**/api/v1/changes/8/triage', r => r.fulfill({ json: { status: 'ok' } }));
  await page.locator('[data-do=reviewed]').click();
  await expect(page.locator('.desk-card')).toContainText('Al Noor Mosque');
  await page.locator('#tab-workspace-qa').click();
  await expect(page.locator('#review-desk')).toBeHidden();
  await expect(page.locator('#qa-workspace')).toBeVisible();
  expect(problems).toEqual([]);
});

test('review scope remains anchored to the original map area across navigation', async ({ page }) => {
  // A resize during startup must not overwrite the incoming permalink.
  await page.route('**/data/summary.json', async route => {
    await new Promise(resolve => setTimeout(resolve, 500));
    await route.fulfill({ json: {} });
  });
  await open(page, '/#map=20/24.7121/46.6779&lang=en');
  await expect(page).toHaveURL(/map=20[/]24[.]71210[/]46[.]67790/, { timeout: 2000 });
  await page.locator('#tab-workspace-review').click();
  await expect(page.locator('#desk-count')).toHaveText('3');
  await page.keyboard.press('n');
  await expect(page.locator('.desk-card')).toContainText('Road grid');
  if (await page.locator('#desk-toggle').isVisible()) await page.locator('#desk-toggle').click();
  await page.locator('#desk-filters input[name=area]').check();
  await expect(page.locator('#desk-count')).toHaveText('1');
  await expect(page.locator('.desk-card')).toContainText('Al Noor Mosque');
  await page.locator('#desk-filters input[name=area]').uncheck();
  await expect(page.locator('#desk-count')).toHaveText('3');
  await page.locator('#desk-close').click();
  await expect(page.locator('#tab-workspace-map')).toHaveClass(/active/);
  await expect(page.locator('[data-basemap=light]')).toHaveClass(/active/);
  await expect(page.locator('#qibla-compass-toggle')).not.toBeChecked();
  await expect(page).toHaveURL(/map=20[/]24[.]71210[/]46[.]67790/);
});
