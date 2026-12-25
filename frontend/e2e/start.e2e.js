import { test, expect, watchPage, open } from './helpers.js';

const ISSUE = {
  osm_type: 'way', osm_id: 10, version: 3, poi_node_id: 99, poi_node_version: 7,
  name: 'مسجد التقوى', name_original: 'مسجد التقوى', name_en: '', name_en_original: '',
  region_name: 'الرياض', coordinates: [46.7, 24.7],
};

for (const [lang, title, detail] of [
  ['en', 'Practice complete: nothing was uploaded', 'Nothing was sent to OpenStreetMap'],
  ['ar', 'انتهى التدريب: لم يُرفع أي تعديل', 'لم يُرسل أي شيء إلى OpenStreetMap'],
]) {
  test(`practice says nothing was uploaded in ${lang}`, async ({ page }) => {
    const problems = watchPage(page);
    await open(page, `/start#lang=${lang}`);
    await page.locator('#btn-accept-save').click();
    const step3 = page.locator('#step-3-container');
    await expect(step3).toContainText(title, { useInnerText: true });
    await expect(step3).toContainText(detail, { useInnerText: true });
    await expect(page.locator('#step-3-published')).toBeHidden();
    await expect(step3.locator('a[href*="changeset"]')).toHaveCount(0);
    expect(problems).toEqual([]);
  });
}

test('a name:en added since the queue was built is kept and the next mosque is shown', async ({ page }) => {
  const osmCalls = [];
  await page.addInitScript(() => {
    localStorage.setItem('osm_access_token', 'test');
    localStorage.setItem('osm_granted_scope', 'write_api');
  });
  await page.route('**/api/v1/issues?*', route => route.fulfill({
    json: { issues: [ISSUE, { ...ISSUE, osm_id: 11, poi_node_id: null, name: 'مسجد النور', name_original: 'مسجد النور' }] },
  }));
  await page.route('https://api.openstreetmap.org/**', route => {
    osmCalls.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.fulfill({
      contentType: 'application/xml', headers: { 'access-control-allow-origin': '*' },
      body: '<osm><node id="99" version="8" lat="24.7" lon="46.7"><tag k="name:en" v="Taqwa"/></node></osm>',
    });
  });
  await open(page, '/start#lang=en');
  await page.locator('#btn-accept-save').click();
  await expect(page.locator('.toast-notification')).toContainText('already added');
  await expect(page.locator('.queue-place-name')).toHaveText('مسجد النور');
  await expect(page.locator('#step-3-container')).toBeHidden();
  expect(osmCalls).toEqual(['GET /api/0.6/node/99']);
});
