// Umami analytics (Manara's own instance, proxied same-origin under /stats/
// so ad blockers leave it alone). Nothing is loaded unless the build sets
// VITE_UMAMI_WEBSITE_ID. Events carry no personal data: never pass OSM user
// names, OSM object ids (they lead to the author) or anything typed by the user.

const WEBSITE_ID = import.meta.env.VITE_UMAMI_WEBSITE_ID;
const DOMAINS = import.meta.env.VITE_UMAMI_DOMAINS || 'manara.saudiosm.org';

export function trackEvent(name, data) {
  if (import.meta.env.DEV) console.debug(`[umami] ${name}`, data || {});
  try {
    if (window.umami && typeof window.umami.track === 'function') window.umami.track(name, data);
  } catch (e) {
    // Analytics must never break the app
  }
}

// Clicks on these controls are tracked as events, by delegation so the
// markup and app.js need no analytics code.
const CLICK_EVENTS = [
  ['.mode-btn[data-mode]', el => ['Mode switch', { mode: el.dataset.mode }]],
  ['.improve-item[data-improve]', el => ['Issue filter', { issue: el.dataset.improve }]],
  ['.export-btn[id^="btn-export-"]', el => ['Export', { type: el.id.slice('btn-export-'.length) }]],
  ['#btn-edit-osm, #btn-open-area-id', () => ['Open editor', { editor: 'iD' }]],
  ['#btn-edit-josm, #btn-open-area-josm', () => ['Open editor', { editor: 'JOSM' }]],
  ['.download-link-btn[href]', el => ['Dataset download', { file: el.getAttribute('href') }]],
  ['#btn-toggle-lang', () => ['Language toggle', { to: document.documentElement.lang === 'ar' ? 'en' : 'ar' }]],
];

// Reports an error the app caught itself. Uncaught ones are picked up by the
// tracker (data-errors). Waits for the tracker when it is still loading.
export function reportError(error) {
  const send = () => window.umami?.captureException?.(error);
  if (window.umami) send();
  else document.querySelector('script[src="/stats/script.js"]')?.addEventListener('load', send, { once: true });
}

export function initAnalytics() {
  document.addEventListener('click', e => {
    for (const [selector, describe] of CLICK_EVENTS) {
      const el = e.target.closest(selector);
      if (el) {
        trackEvent(...describe(el));
        return;
      }
    }
  }, true);

  if (!WEBSITE_ID) return;
  const script = document.createElement('script');
  script.defer = true;
  script.src = '/stats/script.js';
  script.dataset.websiteId = WEBSITE_ID;
  script.dataset.hostUrl = '/stats';
  script.dataset.domains = DOMAINS;
  script.dataset.doNotTrack = 'true';
  // The map keeps its position in the #fragment and rewrites it on every pan.
  // Without this each move counts as a page view and records where people look.
  script.dataset.excludeHash = 'true';
  script.dataset.performance = 'true';
  script.dataset.errors = 'true';
  document.head.appendChild(script);
}
