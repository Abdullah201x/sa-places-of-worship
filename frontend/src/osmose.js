// Osmose QA Ecosystem Integration
// Fetches nearby issues on user demand (GET https://osmose.openstreetmap.fr/api/0.3/issues.json).
import { escapeHtml } from './escape.js';
// Zero background polling; cached in sessionStorage.
import { currentLang } from './i18n.js';

export function buildOsmoseApiUrl(lat, lon, delta = 0.01) {
  const west = (lon - delta).toFixed(4);
  const south = (lat - delta).toFixed(4);
  const east = (lon + delta).toFixed(4);
  const north = (lat + delta).toFixed(4);
  return `https://osmose.openstreetmap.fr/api/0.3/issues.json?bbox=${west},${south},${east},${north}`;
}

export function buildOsmoseMapUrl(lat, lon, zoom = 16) {
  const lang = currentLang === 'ar' ? 'ar' : 'en';
  return `https://osmose.openstreetmap.fr/${lang}/map/#zoom=${zoom}&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`;
}

export async function fetchNearbyOsmoseIssues(lat, lon, delta = 0.01) {
  const cacheKey = `osmose_${lat.toFixed(3)}_${lon.toFixed(3)}`;
  try {
    if (typeof sessionStorage !== 'undefined') {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) {
        return { issues: JSON.parse(cached), cached: true };
      }
    }
  } catch {
    // Ignore storage errors
  }

  const url = buildOsmoseApiUrl(lat, lon, delta);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 6000) : null;

  try {
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json' },
      signal: controller ? controller.signal : undefined,
    });
    if (timeoutId) clearTimeout(timeoutId);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const issues = Array.isArray(data.issues) ? data.issues : [];
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(cacheKey, JSON.stringify(issues));
      }
    } catch {
      // Ignore storage quota
    }
    return { issues, cached: false };
  } catch (err) {
    if (timeoutId) clearTimeout(timeoutId);
    throw err;
  }
}

export function renderOsmoseResults(containerEl, result, lat, lon) {
  if (!containerEl) return;
  const isAr = currentLang === 'ar';
  containerEl.style.display = 'block';

  if (!result || result.error) {
    const mapUrl = buildOsmoseMapUrl(lat, lon);
    containerEl.innerHTML = `
      <div class="osmose-card error">
        <p class="warn-text">
          ${isAr ? 'تعذّر الاتصال بخادم Osmose.' : 'Could not connect to Osmose server.'}
        </p>
        <a href="${mapUrl}" target="_blank" rel="noopener noreferrer" class="osmose-link-btn">
          ${isAr ? 'عرض تنبيهات المنطقة على موقع Osmose ↗' : 'View area issues on Osmose ↗'}
        </a>
      </div>
    `;
    return;
  }

  const issues = result.issues || [];
  if (issues.length === 0) {
    const mapUrl = buildOsmoseMapUrl(lat, lon);
    containerEl.innerHTML = `
      <div class="osmose-card success">
        <span>✓ ${isAr ? 'لا توجد تنبيهات Osmose ضمن نطاق 2 كم' : 'No Osmose QA alerts within 2 km'}</span>
        <a href="${mapUrl}" target="_blank" rel="noopener noreferrer">
          ${isAr ? 'موقع Osmose ↗' : 'Osmose map ↗'}
        </a>
      </div>
    `;
    return;
  }

  const mapUrl = buildOsmoseMapUrl(lat, lon);
  const itemsHtml = issues.slice(0, 5).map(issue => {
    const title = issue.title ? (issue.title.auto || issue.title[isAr ? 'ar' : 'en'] || issue.title.en || Object.values(issue.title)[0] || 'Alert') : 'QA Alert';
    const issueUrl = `https://osmose.openstreetmap.fr/en/issue/${issue.id}`;
    return `
      <li>
        <span class="${issue.severity === 1 ? 'problem-text' : ''}">${escapeHtml(title)}</span>
        <a href="${issueUrl}" target="_blank" rel="noopener noreferrer">
          #${issue.id} ↗
        </a>
      </li>
    `;
  }).join('');

  containerEl.innerHTML = `
    <div class="osmose-card alerts">
      <div class="osmose-head">
        <span>${isAr ? `تنبيهات Osmose القريبة (${issues.length})` : `Nearby Osmose Alerts (${issues.length})`}</span>
        <a href="${mapUrl}" target="_blank" rel="noopener noreferrer">
          ${isAr ? 'عرض الكل ↗' : 'View all ↗'}
        </a>
      </div>
      <ul>
        ${itemsHtml}
      </ul>
    </div>
  `;
}
