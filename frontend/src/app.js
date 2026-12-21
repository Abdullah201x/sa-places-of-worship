import { reviewDesk } from './review_desk.js';
import { escapeHtml } from './escape.js';
import { kit } from './map_kit.js';
import { worldPixel, filterCoveredGaps, parseGapCell, GAP_COVERAGE_RADIUS_M } from './gap_field.js';
import { safeUrl, showToast, showLoadingText, openModal, closeModal } from './ui.js';
// The other map modules (editing, review, exporters) still import these from app.js.
export { safeUrl, showToast, showLoadingText, openModal, closeModal };
import { setupCommandPalette } from './palette.js';
import { setupQAWorkspace, openQAWorkspace, closeQAWorkspace, isQAWorkspaceOpen, loadQAIssues } from './qa_view.js';
import { setupChangesWorkspace, openChangesWorkspace, closeChangesWorkspace } from './changes_view.js';
import { setMode as storeSetMode, setSelection as storeSetSelection } from './store.js';
import { currentLang, t, fmtNum, fmtDate, onLanguageChange, setLanguage } from './i18n.js';
import { ArabicText } from './arabic.js';
import { ReviewMarks, hideReviewedPlaces, setHideReviewedPlaces, isHiddenByReview, markCurrentPlace, clearCurrentMark, renderReviewActions, rebuildReviewQueue, navigateReview, updateReviewNavUI, Permalink, updatePermalinkSoon, setupKeyboardShortcuts } from './review.js';
import { OsmApi, EditHistory } from './osm_api.js';
import { renderQuickFixes, setupEditing, createFieldRow, readFieldValues, showFieldErrors, openEditDialog, LocalPatches } from './editing.js';
import { FocusMode } from './focus_mode.js';
import { MOSQUE_PRESET, presetFieldIds, tagsFromValues, validateValues } from './presets.js';
import { tagsToPlaceProps, liveFeatureToPlace, mergeLivePlaces, livePoints, LocalAdds } from './live_places.js';
import { evaluateRules } from './validator.js';
import { DATA_AGE_OK_MS, DATA_AGE_WARN_MS, ageLevel, clockOffset, formatAge } from './timeago.js';
import { trackEvent } from './analytics.js';
import { canViewSuggestions, checkSuggestionsAccess } from './suggestions_access.js';
import { setupAiDetections } from './ai_detections.js';
import { fetchNearbyOsmoseIssues, renderOsmoseResults } from './osmose.js';
import { renderDuplicateInspector } from './duplicate_inspector.js';
import { findNearbyPlaces, renderFieldSurveyorUI } from './field_mode.js';
import { sendJosmCommand } from './josm.js';
export let map;
export let heatmapLayer = null;
export let markerClusterLayer = null;
export let basemaps = {};
export let currentBasemap = null;
export let currentBasemapKey = 'dark';

// Login, OAuth and API editing live in js/osm_api.js (OsmApi).
export let isOsmAnonymized = true;

// OSM Notes State
export let addNoteMode = false;
export let noteMarkersLayer = null;
export let pendingNoteLatLng = null;
export let activeNotePreset = 'freetext';

// Direct Add Mosque Node State
export let addMosqueMode = false;
export let pendingMosqueLatLng = null;
export let pendingMosqueMarker = null;
export let pendingMosqueSuggestionQid = null;

// Local record of added suggestions so they remain hidden across page reloads.
export const AddedSuggestions = {
  KEY: 'gcc_added_suggestions',

  list() {
    try {
      return JSON.parse(localStorage.getItem(this.KEY)) || [];
    } catch (_) {
      return [];
    }
  },

  has(qid) {
    if (!qid) return false;
    return this.list().includes(qid);
  },

  add(qid) {
    if (!qid) return;
    const list = this.list();
    if (!list.includes(qid)) {
      list.push(qid);
      try {
        localStorage.setItem(this.KEY, JSON.stringify(list));
      } catch (_) {}
    }
  },

  remove(qid) {
    if (!qid) return;
    const list = this.list().filter(q => q !== qid);
    try {
      localStorage.setItem(this.KEY, JSON.stringify(list));
    } catch (_) {}
  }
};

// Appended to every submitted note (preset or free text) so mappers processing
// it know which site it came from - the same convention StreetComplete/MAPS.ME
// use ("via StreetComplete", "#mapsme"), which also promotes the site itself.
export const NOTE_SIGNATURE = 'via خارطة أماكن العبادة (https://manara.saudiosm.org) #sa-worship-map';

// Temporary storage for loaded data if auth is pending
export let pendingPoiData = null;
export let pendingGapData = null;
export let pendingBoundaryData = null;
export let pendingSizeData = null;
export let pendingAnomalyData = null;

// Datasets
export let allPlaces = [];
export let filteredPlaces = [];
export let allGaps = [];
let staticGaps = []; // the parsed gap file, never mutated: allGaps is filtered from it
export let filteredGaps = [];

// Filter States
export let currentMode = 'poi'; // 'poi', 'gap', or 'improve'
export let currentReligionFilter = 'all';
export let currentImprovementFilter = 'all';
export let currentGapUrgencyFilter = 'all'; // 'all' or 'high_urgency'
export let currentSearchQuery = '';
export function setCurrentSearchQuery(q) {
  currentSearchQuery = q;
}
export let currentDateFrom = null; // day-index (see dayIndex()), set once data loads
export let currentDateTo = null;
export let DATA_MIN_DAY = 0;
export let DATA_MAX_DAY = 1;

// Size-outlier thresholds (m²), user-adjustable in Improve Mode. Defaults match
// calculate_mosque_sizes.py's DEFAULT_MIN/MAX_AREA_M2.
export const SIZE_MIN_AREA_DEFAULT = 20;
export const SIZE_MAX_AREA_DEFAULT = 15000;
export let currentSizeMinM2 = SIZE_MIN_AREA_DEFAULT;
export let currentSizeMaxM2 = SIZE_MAX_AREA_DEFAULT;

// Qibla-outlier threshold (degrees), user-adjustable in Improve Mode. Default is 20 deg (top ~10% outliers).
export const QIBLA_DEV_DEFAULT = 20.0;
export let currentQiblaDevThreshold = QIBLA_DEV_DEFAULT;
export let currentQiblaSort = 'least_accurate'; // 'least_accurate' or 'most_accurate'
export let selectedPlace = null; // { properties, lat, lon } of the place in the details panel
export let viewportCountsOnly = false;

// Map configuration
export const MAP_INITIAL_CENTER = [24.0, 45.0]; // Centered on Saudi Arabia
export const MAP_INITIAL_ZOOM = 6;
export const CLUSTER_MIN_ZOOM = 11; // Zoom level at which individual markers/clusters appear
export const KAABA_COORDS = { lat: 21.42252, lng: 39.82618 };

// Color configuration for POIs
export const RELIGION_COLORS = {
  'muslim': '#93e6c1',
  'christian': '#88c9de',
  'unknown': '#ffb03a', // Gold/Amber
  'other': '#ffd700'
};

// Localized labels for religion=* / denomination=* values (js/translations.js);
// unknown values are shown as tagged.
export function religionLabel(value) {
  const label = t(`rel_${value}`);
  return label === `rel_${value}` ? value : label;
}

export function denomLabel(value) {
  const label = t(`denom_${value}`);
  return label === `denom_${value}` ? value : label;
}

// Small utility: delay invoking fn until `ms` after the last call.
// Keeps search/pan/zoom smooth by avoiding per-keystroke/per-frame recomputes.
export function debounce(fn, ms) {
  let timer = null;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
}

// Esri's World_Imagery is a mosaic: real capture resolution varies by location, so a single
// global maxZoom either blurs out well-covered areas or shows Esri's "Map data not yet
// available" placeholder tile where it doesn't. Esri exposes a lightweight "tilemap" endpoint
// (same technique used by the iD/RapiD OSM editors) that reports tile availability without
// downloading imagery, so we can discover the true max zoom for the current view and overzoom
// up to it instead of guessing a fixed cap.
export const ESRI_TILEMAP_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tilemap';
export const ESRI_ASSUMED_MIN_ZOOM = 13; // always-available global mosaic level; skip probing below this
export const ESRI_MAX_PROBE_ZOOM = 21;   // Esri rarely publishes real imagery deeper than this

// Cache for max zoom levels. Keys are zoom-13 tile coordinates (approx. 4.4km x 4.4km grid cells).
export const esriMaxZoomCache = new Map();

export async function esriTilesAvailable(zoom, centerLatLng) {
  const point = worldPixel(centerLatLng.lat, centerLatLng.lng, zoom);
  const tileSize = 256;
  const x = Math.floor(point.x / tileSize);
  const y = Math.floor(point.y / tileSize);
  try {
    // Request a 1x1 grid instead of 4x4 for the exact tile containing the center point.
    // This is more accurate, less strict on boundary edges, and fetches less data.
    const res = await fetch(`${ESRI_TILEMAP_URL}/${zoom}/${y}/${x}/1/1`);
    if (!res.ok) return false;
    const json = await res.json();
    return Array.isArray(json.data) && json.data[0] === 1;
  } catch (e) {
    return false;
  }
}

// Binary search between the always-available floor and the probe ceiling for the deepest
// zoom with real imagery at the given point.
export async function findEsriMaxZoom(centerLatLng) {
  // Determine regional cache key at zoom level 13 to avoid redundant checks when panning locally
  const point13 = worldPixel(centerLatLng.lat, centerLatLng.lng, 13);
  const x13 = Math.floor(point13.x / 256);
  const y13 = Math.floor(point13.y / 256);
  const cacheKey = `${x13}_${y13}`;

  if (esriMaxZoomCache.has(cacheKey)) {
    return esriMaxZoomCache.get(cacheKey);
  }

  let lo = ESRI_ASSUMED_MIN_ZOOM;
  let hi = ESRI_MAX_PROBE_ZOOM;
  let best = lo;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const available = await esriTilesAvailable(mid, centerLatLng);
    if (available) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  esriMaxZoomCache.set(cacheKey, best);
  return best;
}

// Re-probes real imagery availability for the current view and raises/lowers the satellite
// layer's zoom ceiling to match, so users can overzoom exactly as far as real data allows.
export async function updateSatelliteZoomCap() {
  if (currentBasemapKey !== 'satellite') return;
  const layer = basemaps['satellite'];
  const maxFound = await findEsriMaxZoom(map.getCenter());
  if (currentBasemapKey !== 'satellite') return; // basemap may have changed while awaiting
  
  // Only update and redraw if the zoom capability has actually changed
  if (layer.options.maxNativeZoom !== maxFound) {
    const oldMax = layer.options.maxNativeZoom;
    layer.options.maxNativeZoom = maxFound;
    map.setMaxZoom(maxFound + 1); // small CSS-upscale buffer past the last confirmed real tile
    
    // Only redraw if we are currently at a zoom level that relies on tile scaling
    if (map.hasLayer(layer) && map.getZoom() >= Math.min(oldMax, maxFound)) {
      layer.redraw();
    }
  }
}

export const debouncedUpdateSatelliteZoomCap = debounce(updateSatelliteZoomCap, 400);

// Convert an ISO edited_at timestamp to a whole-day index for slider bounds/comparison.
export function dayIndex(isoString) {
  return Math.floor(new Date(isoString).getTime() / 86400000);
}

// Render a day-index back to a localized short date for slider labels.
export function formatDay(day) {
  return new Date(day * 86400000).toLocaleDateString(currentLang === 'ar' ? 'ar-SA' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
}


// Returns the URL only if it uses http(s); blocks javascript: and similar schemes.

// OSM element type ('node' | 'way' | 'relation') for a place's properties.
export function osmTypeOf(props) {
  if (props.osm_type) return props.osm_type;
  if (props.geom_type === 'Point') return 'node';
  if (props.geom_type === 'Relation') return 'relation';
  return 'way';
}

// Mapping issues for a place, judged with the current user-adjustable
// size and Qibla thresholds. The rules themselves live in validator.js.
export function getQualityIssues(props) {
  return evaluateRules(props, {
    sizeMinM2: currentSizeMinM2,
    sizeMaxM2: currentSizeMaxM2,
    qiblaDevThreshold: currentQiblaDevThreshold,
    now: Date.now(),
  });
}

// getQualityIssues() depends on the size/Qibla thresholds; cache its result
// per place and bump issuesVersion whenever a threshold changes, so counts,
// filtering, popups and the details panel don't recompute it 14k times each.
export let issuesVersion = 0;
export function getIssues(props) {
  if (props._issuesVersion !== issuesVersion) {
    props._issues = getQualityIssues(props);
    props._issuesVersion = issuesVersion;
  }
  return props._issues;
}

export function invalidateIssues() {
  issuesVersion++;
}

// Calculate and update the dynamic counts badge for each quality issue filter
export function updateImprovementIssueCounts() {
  if (!allPlaces || allPlaces.length === 0) return;

  // One badge per filter button in index.html; counts start at zero so a
  // check with no hits shows 0 rather than a stale value.
  const counts = { all: 0 };
  document.querySelectorAll('[data-improve]').forEach(btn => {
    counts[btn.getAttribute('data-improve')] = 0;
  });

  // Optionally only count what's on screen; places already marked as
  // reviewed are left out while they're hidden, so counts show what remains.
  const bounds = viewportCountsOnly && map ? map.getBounds() : null;
  for (let i = 0; i < allPlaces.length; i++) {
    const f = allPlaces[i];
    if (bounds && !bounds.contains([f.geometry.coordinates[1], f.geometry.coordinates[0]])) continue;
    if (hideReviewedPlaces && ReviewMarks.get(f.properties)) continue;
    const issues = getIssues(f.properties);
    if (issues.length > 0) {
      counts.all++;
      for (let j = 0; j < issues.length; j++) {
        const id = issues[j].id;
        if (counts[id] !== undefined) {
          counts[id]++;
        }
      }
    }
  }

  // Populate counts in badges
  Object.keys(counts).forEach(key => {
    const el = document.getElementById(`count-improve-${key}`);
    if (el) {
      el.textContent = fmtNum(counts[key]);
    }
  });

  const totalBadge = document.getElementById('quality-total-issues-badge');
  if (totalBadge) {
    totalBadge.textContent = t('issuesNeedReview', { n: fmtNum(counts.all) });
  }
}

// Send load_and_zoom request to JOSM Remote Control (8111 HTTP / 8112 HTTPS fallback)
export function editInJOSM(lat, lon, props) {
  // Merged places select both the building and the POI node inside it.
  const select = [`${osmTypeOf(props)}${props.osm_id}`];
  if (props.poi_node_id) select.push(`node${props.poi_node_id}`);
  const delta = 0.0015;
  const path = `/load_and_zoom?left=${lon - delta}&right=${lon + delta}&top=${lat + delta}&bottom=${lat - delta}&select=${select.join(',')}`;

  sendJosmCommand(path).then(res => {
    if (res.ok) {
      showToast(t('josmSent'));
    } else if (res.reachable) {
      showToast(t('josmLoadFailed'), 'error');
    } else {
      showToast(t('josmUnreachable'), 'error');
    }
  });
}

// Send the currently visible map viewport (used in Gap Mode after locating an
// underserved area via the heatmap + Qibla compass) to JOSM Remote Control so
// the user can survey the area and add a new mosque node with its own ID.
export function openAreaInJOSM() {
  const bounds = map.getBounds();
  const path = `/load_and_zoom?left=${bounds.getWest()}&right=${bounds.getEast()}&top=${bounds.getNorth()}&bottom=${bounds.getSouth()}`;

  sendJosmCommand(path).then(res => {
    if (res.ok) {
      showToast(t('josmAreaSent'));
    } else if (res.reachable) {
      showToast(t('josmAreaFailed'), 'error');
    } else {
      showToast(t('josmUnreachable'), 'error');
    }
  });
}

// Update the iD Editor link for the currently viewed map area so that the user
// can open the area in iD Editor and add a new mosque node.
export function updateIdEditorAreaLink() {
  const idBtn = document.getElementById('btn-open-area-id');
  if (idBtn && map) {
    const isDev = OsmApi.environment() === 'dev';
    const base = isDev ? 'https://master.apis.dev.openstreetmap.org' : 'https://www.openstreetmap.org';
    const center = map.getCenter();
    const zoom = Math.max(16, Math.round(map.getZoom()));
    idBtn.href = `${base}/edit?editor=id#map=${zoom}/${center.lat.toFixed(5)}/${center.lng.toFixed(5)}`;
  }
}

// === Wikidata Suggested Mosques Layer ===
export let suggestionsLayer = null;
export let suggestionsLoading = false;
export let suggestionsAllFeatures = [];
export let suggestionsMarkers = [];
export const suggestionsByQid = {};
export let currentSuggestionFilter = 'all'; // 'all' | 'named' | 'unnamed'

export function pendingSuggestions(data) {
  const rawFeatures = data.features || [];
  const addedSet = new Set(AddedSuggestions.list());
  allPlaces.forEach(p => {
    const wd = p.properties && (p.properties.wikidata || p.properties.qid);
    if (wd) addedSet.add(wd);
  });
  try {
    const addedNames = new Set();
    EditHistory.list().forEach(h => {
      (h.items || []).forEach(it => {
        if (it.wikidata) addedSet.add(it.wikidata);
        if (it.ref && it.ref.startsWith('node/') && it.label) {
          addedNames.add(ArabicText.normalize(it.label, true));
        }
      });
    });
    if (addedNames.size) {
      for (const { properties: p } of rawFeatures) {
        if (p?.name_ar && addedNames.has(ArabicText.normalize(p.name_ar, true))) {
          addedSet.add(p.qid);
          AddedSuggestions.add(p.qid);
        }
      }
    }
  } catch (_) {}

  return rawFeatures.filter(f => {
    const qid = f.properties && f.properties.qid;
    return qid && !addedSet.has(qid);
  });
}

export function setSuggestionsVisible(visible) {
  if (visible && !canViewSuggestions()) return;
  const toggle = document.getElementById('suggestions-toggle');
  const subcontrols = document.getElementById('suggestions-subcontrols');

  if (!visible) {
    if (suggestionsLayer && map.hasLayer(suggestionsLayer)) {
      map.removeLayer(suggestionsLayer);
    }
    if (subcontrols) subcontrols.style.display = 'none';
    return;
  }

  if (subcontrols) subcontrols.style.display = 'flex';

  if (suggestionsLayer) {
    if (!map.hasLayer(suggestionsLayer)) {
      map.addLayer(suggestionsLayer);
    }
    updateSuggestionsViewportCount();
    return;
  }

  if (suggestionsLoading) return;
  suggestionsLoading = true;

  const label = document.getElementById('suggestions-switch-label');
  const originalLabel = label ? label.innerText : '';
  if (label) label.innerText = t('sugLoading');

  fetchJson('suggested_mosques_sa.geojson')
    .then(data => {
      suggestionsAllFeatures = pendingSuggestions(data);
      updateSuggestionsCounts();

      suggestionsLayer = kit.createSuggestionLayer({ formatCount: fmtNum });

      suggestionsMarkers = [];
      suggestionsAllFeatures.forEach(f => {
        const [lon, lat] = f.geometry.coordinates;
        const props = f.properties;
        const isUnnamed = props.is_unnamed;
        suggestionsByQid[props.qid] = { ...props, lat, lon };

        const marker = kit.createSuggestionMarker({
          lat, lon,
          unnamed: Boolean(isUnnamed),
          popupContent: () => buildSuggestionPopup(props, lat, lon)
        });

        marker.qid = props.qid;
        marker._sugProperties = props;
        marker._sugCoords = [lat, lon];
        suggestionsMarkers.push(marker);
      });

      applySuggestionsFilter();

      const currentToggle = document.getElementById('suggestions-toggle');
      if (!currentToggle || currentToggle.checked) {
        map.addLayer(suggestionsLayer);
      }
      if (subcontrols) subcontrols.style.display = 'flex';

      showToast(t('sugLoaded', { n: fmtNum(suggestionsAllFeatures.length) }));
      updateSuggestionsViewportCount();
    })
    .catch(err => {
      console.error('Error loading suggestions:', err);
      showToast(t('sugLoadFailed'), 'error');
      if (toggle) toggle.checked = false;
      if (subcontrols) subcontrols.style.display = 'none';
    })
    .finally(() => {
      suggestionsLoading = false;
      if (label) label.innerText = originalLabel;
    });
}

export function updateSuggestionsCounts() {
  const total = suggestionsAllFeatures.length;
  const named = suggestionsAllFeatures.filter(f => !f.properties?.is_unnamed).length;
  const unnamed = total - named;

  const badge = document.getElementById('suggestions-badge');
  if (badge) {
    badge.innerText = t('sugBadge', { n: fmtNum(total) });
    badge.style.display = total > 0 ? 'inline-block' : 'none';
  }
  const elAll = document.getElementById('sug-count-all');
  const elNamed = document.getElementById('sug-count-named');
  const elUnnamed = document.getElementById('sug-count-unnamed');
  if (elAll) elAll.innerText = fmtNum(total);
  if (elNamed) elNamed.innerText = fmtNum(named);
  if (elUnnamed) elUnnamed.innerText = fmtNum(unnamed);

  updateSuggestionsViewportCount();
}

export function removeSuggestion(qid) {
  if (!qid) return;

  AddedSuggestions.add(qid);

  const markerIdx = suggestionsMarkers.findIndex(m => (m.qid || m._sugProperties?.qid) === qid);
  if (markerIdx !== -1) {
    const marker = suggestionsMarkers[markerIdx];
    if (suggestionsLayer && suggestionsLayer.hasLayer(marker)) {
      suggestionsLayer.removeLayer(marker);
    }
    suggestionsMarkers.splice(markerIdx, 1);
  }

  const featIdx = suggestionsAllFeatures.findIndex(f => f.properties?.qid === qid);
  if (featIdx !== -1) {
    suggestionsAllFeatures.splice(featIdx, 1);
  }

  delete suggestionsByQid[qid];

  if (map) {
    map.closePopup();
  }

  updateSuggestionsCounts();
}

export function applySuggestionsFilter() {
  if (!suggestionsLayer) return;
  suggestionsLayer.clearLayers();

  const searchQuery = ArabicText.normalize(currentSearchQuery, true);

  const filteredMarkers = suggestionsMarkers.filter(m => {
    const props = m._sugProperties;
    if (currentSuggestionFilter === 'named' && props.is_unnamed) return false;
    if (currentSuggestionFilter === 'unnamed' && !props.is_unnamed) return false;

    if (searchQuery) {
      if (props._searchKey === undefined) {
        props._searchKey = ArabicText.normalize(`${props.name_ar || ''} ${props.name_en || ''} ${props.qid || ''}`, true);
      }
      if (!props._searchKey.includes(searchQuery)) return false;
    }
    return true;
  });

  suggestionsLayer.addLayers(filteredMarkers);
  updateSuggestionsViewportCount();
}

export function updateSuggestionsViewportCount() {
  if (!map || !suggestionsLayer || !map.hasLayer(suggestionsLayer)) return;
  const countEl = document.getElementById('suggestions-viewport-count');
  if (!countEl) return;

  const bounds = map.getBounds();
  let inView = 0;
  for (let i = 0; i < suggestionsMarkers.length; i++) {
    const m = suggestionsMarkers[i];
    const props = m._sugProperties;
    if (currentSuggestionFilter === 'named' && props.is_unnamed) continue;
    if (currentSuggestionFilter === 'unnamed' && !props.is_unnamed) continue;

    const [lat, lon] = m._sugCoords;
    if (bounds.contains([lat, lon])) {
      inView++;
    }
  }
  countEl.innerText = fmtNum(inView);
}

export function buildSuggestionPopup(props, lat, lon) {
  const isUnnamed = props.is_unnamed;
  const displayName = (currentLang === 'en' ? props.name_en || props.name_ar : props.name_ar || props.name_en) || t('sugUnnamed');
  const subtitle = currentLang === 'en' ? props.name_ar : props.name_en;
  const nearest = props.nearest_osm_m == null ? t('sugOverKm') : t('sugMetres', { n: fmtNum(props.nearest_osm_m) });
  const idUrl = `https://www.openstreetmap.org/edit?editor=id#map=19/${lat}/${lon}`;

  return `
    <div class="suggestion-popup" dir="${currentLang === 'ar' ? 'rtl' : 'ltr'}">
      <div class="suggestion-popup-header">
        <h3 class="suggestion-title">🕌 ${escapeHtml(displayName)}</h3>
        ${props.name_en && props.name_ar ? `<div class="suggestion-subtitle"><bdi>${escapeHtml(subtitle)}</bdi></div>` : ''}
      </div>

      <div>
        ${isUnnamed 
          ? `<span class="badge-sug-generic">${t('sugGeneric')}</span>`
          : `<span class="badge-sug-verified">${t('sugVerified')}</span>`
        }
      </div>

      <div class="suggestion-meta-list">
        <div class="suggestion-meta-item">
          <span class="suggestion-meta-label">${t('sugQid')}</span>
          <span class="suggestion-meta-val"><a href="https://www.wikidata.org/wiki/${escapeHtml(props.qid)}" target="_blank" rel="noopener noreferrer">${escapeHtml(props.qid)} ↗</a></span>
        </div>
        <div class="suggestion-meta-item">
          <span class="suggestion-meta-label">${t('sugNearest')}</span>
          <span class="suggestion-meta-val">${nearest}</span>
        </div>
        <div class="suggestion-meta-item">
          <span class="suggestion-meta-label">${t('sugCoords')}</span>
          <span class="suggestion-meta-val" dir="ltr">${lat.toFixed(5)}, ${lon.toFixed(5)}</span>
        </div>
      </div>

      <div class="suggestion-actions">
        <button type="button" class="btn-sug-action btn-sug-satellite" data-sug-action="satellite" data-qid="${escapeHtml(props.qid)}" title="${t('sugSatelliteTitle')}">
          ${t('sugSatellite')}
        </button>
        <button type="button" class="btn-sug-action btn-sug-copy" data-sug-action="copy" data-qid="${escapeHtml(props.qid)}" title="${t('sugCopyTitle')}">
          ${t('sugCopy')}
        </button>
        <button type="button" class="btn-sug-action btn-sug-direct" data-sug-action="direct" data-qid="${escapeHtml(props.qid)}" title="${t('sugDirectTitle')}">
          ${t('sugDirect')}
        </button>
        <a href="${idUrl}" target="_blank" rel="noopener noreferrer" class="btn-sug-action btn-sug-id" title="${t('sugIdTitle')}">
          ${t('sugId')}
        </a>
        <button type="button" class="btn-sug-action btn-sug-josm" data-sug-action="josm" data-qid="${escapeHtml(props.qid)}" title="${t('sugJosmTitle')}">
          ${t('sugJosm')}
        </button>
      </div>
    </div>`;
}

// Popup buttons carry data-sug-action/data-qid instead of inline onclick
// strings, so popup HTML never has to embed values inside JavaScript.
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sug-action]');
    if (!btn) return;
    e.preventDefault();
    const qid = btn.getAttribute('data-qid');
    const action = btn.getAttribute('data-sug-action');
    if (action === 'copy') {
      copySuggestionTags(qid);
    } else if (action === 'josm') {
      addSuggestionInJOSM(qid);
    } else if (action === 'direct') {
      openAddMosqueFromSuggestion(qid);
    } else if (action === 'satellite') {
      const s = suggestionsByQid[qid];
      if (s) previewSuggestionSatellite(s.lat, s.lon);
    }
  });
}

// Switches to satellite imagery (and its chip) and centres on a point at building zoom.
export function showSatelliteAt(lat, lon, zoom = 18) {
  if (!map) return;
  setBasemap('satellite');
  const satChip = document.querySelector('#basemap-filters .chip[data-basemap="satellite"]');
  if (satChip) {
    document.querySelectorAll('#basemap-filters .chip').forEach(c => c.classList.remove('active'));
    satChip.classList.add('active');
  }
  map.setView([lat, lon], zoom, { animate: true });
}

export function previewSuggestionSatellite(lat, lon) {
  if (!map) return;
  showSatelliteAt(lat, lon);
  showToast(t('sugSatelliteToast'));
}

export function copySuggestionTags(qid) {
  const s = suggestionsByQid[qid];
  if (!s) return;
  const lines = [
    'amenity=place_of_worship',
    'religion=muslim',
  ];
  if (!s.is_unnamed) {
    if (s.name_ar) {
      lines.push(`name=${s.name_ar}`);
      lines.push(`name:ar=${s.name_ar}`);
    } else if (s.name_en) {
      lines.push(`name=${s.name_en}`);
    }
    if (s.name_en) {
      lines.push(`name:en=${s.name_en}`);
    }
  }
  lines.push(`wikidata=${qid}`);

  const text = lines.join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => showToast(t('tagsCopied')))
      .catch(() => showToast(t('copyFailed'), 'error'));
  } else {
    showToast(t('copyUnsupported'), 'error');
  }
}

export function addSuggestionInJOSM(qid) {
  const s = suggestionsByQid[qid];
  if (!s) return;
  const { lat, lon } = s;
  const delta = 0.0015;
  const loadPath = `/load_and_zoom?left=${lon - delta}&right=${lon + delta}&top=${lat + delta}&bottom=${lat - delta}`;
  
  let tags = `amenity=place_of_worship|religion=muslim|wikidata=${qid}`;
  if (!s.is_unnamed) {
    const clean = str => String(str).replace(/\|/g, ' ');
    if (s.name_ar) tags += `|name=${clean(s.name_ar)}|name:ar=${clean(s.name_ar)}`;
    else if (s.name_en) tags += `|name=${clean(s.name_en)}`;
    if (s.name_en) tags += `|name:en=${clean(s.name_en)}`;
  }
  const addPath = `/add_node?lon=${lon}&lat=${lat}&addtags=${encodeURIComponent(tags)}`;

  showToast(t('sugJosmWorking'));
  sendJosmCommand(loadPath)
    .then(res => {
      if (!res.reachable) {
        showToast(t('josmUnreachable'), 'error');
        return null;
      }
      if (!res.ok) {
        showToast(t('josmLoadFailed'), 'error');
        return null;
      }
      return new Promise(resolve => setTimeout(resolve, 700))
        .then(() => sendJosmCommand(addPath));
    })
    .then(res => {
      if (!res) return;
      if (res.ok) {
        showToast(t('sugJosmAdded'));
      } else if (res.reachable) {
        showToast(t('sugJosmAddFailed'), 'error');
      } else {
        showToast(t('josmUnreachable'), 'error');
      }
    });
}


// Show animated non-blocking toast notification. The message is plain text
// (it can contain server error text); pass { link: { href, text } } to append a link.
// Calculate Great Circle bearing between two lat/lon points
export function calculateBearing(lat1, lon1, lat2, lon2) {
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const lat1Rad = lat1 * Math.PI / 180;
  const lat2Rad = lat2 * Math.PI / 180;
  
  const y = Math.sin(dLon) * Math.cos(lat2Rad);
  const x = Math.cos(lat1Rad) * Math.sin(lat2Rad) -
            Math.sin(lat1Rad) * Math.cos(lat2Rad) * Math.cos(dLon);
  
  let brng = Math.atan2(y, x) * 180 / Math.PI;
  return (brng + 360) % 360;
}

// Calculate Haversine distance in kilometers
export function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // Radius of the Earth in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon/2) * Math.sin(dLon/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

// Update the rotation of the Qibla Compass needle
export function updateQiblaCompass() {
  const compassEl = document.getElementById('qibla-compass');
  if (!compassEl || compassEl.classList.contains('hidden')) return;

  const center = map.getCenter();
  const bearing = calculateBearing(center.lat, center.lng, KAABA_COORDS.lat, KAABA_COORDS.lng);

  // Rotate the needle container
  const needleContainer = compassEl.querySelector('.compass-needle-container');
  if (needleContainer) {
    needleContainer.style.transform = `rotate(${bearing}deg)`;
  }
}

// Controls sidebar collapsed state and persists preference
export function setSidebarCollapsed(isCollapsed) {
  const container = document.getElementById('app-container');
  const toggleBtn = document.getElementById('sidebar-toggle');
  if (!container) return;

  container.classList.toggle('sidebar-collapsed', isCollapsed);
  if (isCollapsed) document.getElementById('sidebar').scrollTop = 0;
  map?.gl?.resize();
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', String(!isCollapsed));
  }
  try {
    localStorage.setItem('sidebar_collapsed', String(isCollapsed));
  } catch (e) {
    // Ignore storage errors in private browsing
  }
}

// Applies persisted (or, on a first-ever mobile visit, defaulted-collapsed)
// sidebar state and wires the toggle button. The auth overlay is a fixed,
// higher-z-index full-viewport modal, so it already covers this button
// whenever it's shown - no extra guard needed there.
export function initSidebarToggle() {
  const container = document.getElementById('app-container');
  const toggleBtn = document.getElementById('sidebar-toggle');
  if (!container || !toggleBtn) return;

  let initialCollapsed = false;
  try {
    const stored = localStorage.getItem('sidebar_collapsed');
    initialCollapsed = stored !== null
      ? stored === 'true'
      : window.matchMedia('(max-width: 768px)').matches;
  } catch (e) {
    initialCollapsed = window.matchMedia('(max-width: 768px)').matches;
  }
  setSidebarCollapsed(initialCollapsed);
  document.querySelector('#sidebar header').addEventListener('click', () => {
    if (container.classList.contains('sidebar-collapsed')) setSidebarCollapsed(false);
  });

  toggleBtn.addEventListener('click', () => {
    setSidebarCollapsed(!container.classList.contains('sidebar-collapsed'));
  });
}


export async function triageChange(ch, status) {
  const ar = currentLang === 'ar';
  let message = ar ? 'تعذر حفظ المراجعة. حاول مجدداً.' : 'Could not save the triage decision. Try again.';
  try {
    const res = await fetch(`/api/v1/changes/${ch.id}/triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Manara-CSRF': '1' },
      body: JSON.stringify({ status }),
    });
    if (res.ok) return true;
    if (res.status === 401) {
      message = ar ? 'سجّل الدخول عبر OpenStreetMap لحفظ المراجعة.' : 'Log in with OpenStreetMap to save triage decisions.';
    } else if (res.status === 403) {
      message = ar ? 'راجع مُحرر آخر هذا التغيير مسبقاً.' : 'Another mapper already triaged this change.';
    }
  } catch (_) { /* network error: keep the generic message */ }
  showToast(message, 'warning');
  return false;
}

export function setupAppShell() {
  const topbarLangBtn = document.getElementById('topbar-btn-lang');
  if (topbarLangBtn) {
    topbarLangBtn.addEventListener('click', () => {
      setLanguage(currentLang === 'ar' ? 'en' : 'ar');
    });
  }

  const topbarAuthBtn = document.getElementById('topbar-btn-auth');
  if (topbarAuthBtn) {
    topbarAuthBtn.addEventListener('click', () => {
      const overlay = document.getElementById('osm-auth-overlay');
      if (overlay) overlay.classList.toggle('hidden');
    });
  }

  reviewDesk.setup();
  const tabMap = document.getElementById('tab-workspace-map');
  const tabQa = document.getElementById('tab-workspace-qa');
  const tabChanges = document.getElementById('tab-workspace-changes');
  if (tabMap) {
    tabMap.addEventListener('click', () => {
      reviewDesk.close();
      closeQAWorkspace();
      closeChangesWorkspace();
      tabMap.classList.add('active');
      tabQa?.classList.remove('active');
      tabChanges?.classList.remove('active');
      if (window.location.pathname === '/qa' || window.location.pathname === '/changes') {
        history.replaceState(null, '', '/' + window.location.search + window.location.hash);
      }
    });
  }
  if (tabQa) {
    tabQa.addEventListener('click', () => {
      reviewDesk.close();
      closeChangesWorkspace();
      openQAWorkspace();
      if (window.location.pathname !== '/qa') {
        history.replaceState(null, '', '/qa' + window.location.search + window.location.hash);
      }
    });
  }
  if (tabChanges) {
    tabChanges.addEventListener('click', () => {
      reviewDesk.close();
      closeQAWorkspace();
      openChangesWorkspace();
      if (window.location.pathname !== '/changes') {
        history.replaceState(null, '', '/changes' + window.location.search + window.location.hash);
      }
    });
  }

  setupChangesWorkspace({
    fetchChanges: async (sinceId = null) => {
      try {
        const url = sinceId ? `/api/v1/changes?since_id=${sinceId}` : '/api/v1/changes?limit=100';
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          return data.changes || [];
        }
      } catch (_) {}
      return [];
    },
    onInspectChange: (ch) => {
      if (ch.coordinates && ch.coordinates.length === 2) {
        const [lon, lat] = ch.coordinates;
        if (map) map.flyTo([lat, lon], 17);
        const matched = allPlaces.find(p => {
          const props = p.properties || {};
          return props.osm_id === ch.osm_id && (!ch.osm_type || osmTypeOf(props) === ch.osm_type);
        });
        if (matched) {
          showDetails(matched.properties, lat, lon);
        } else {
          showDetails({
            osm_id: ch.osm_id,
            osm_type: ch.osm_type,
            name: ch.name,
            region_code: ch.region_code,
          }, lat, lon);
        }
      }
    },
    // Resolves true when the server saved the decision, false when it refused
    // (the view then rolls back its optimistic update).
    onTriageChange: triageChange,
  });

  setupQAWorkspace({
    fetchIssues: async () => {
      // If places are still loading, await them
      if (!allPlaces || !allPlaces.length) {
        if (dataLoadedPromise) {
          try {
            await dataLoadedPromise;
          } catch (_) {}
        }
      }

      if (allPlaces && allPlaces.length) {
        const issues = [];
        const ruleSeverities = {
          missing_amenity: 'high',
          missing_name: 'medium',
          missing_name_en: 'medium',
          missing_denom: 'medium',
          size_too_small: 'low',
          size_too_large: 'low',
          stale_data: 'low',
          building_yes: 'medium',
          mapped_as_node: 'low',
          ml_geometry_anomaly: 'high',
          duplicate_poi: 'high',
          outdated_tags: 'low',
          qibla_deviation: 'high',
        };
        for (const p of allPlaces) {
          const props = p.properties || {};
          const ruleIssues = getIssues(props);
          for (const r of ruleIssues) {
            const revMark = ReviewMarks.get(props);
            issues.push({
              rule_id: r.id,
              severity: ruleSeverities[r.id] || 'medium',
              osm_type: osmTypeOf(props),
              osm_id: props.osm_id || p.id,
              name: props.name || '',
              name_en: props.name_en || '',
              religion: props.religion || '',
              denomination: props.denomination || '',
              region_code: props.region_code || '',
              coordinates: p.geometry ? p.geometry.coordinates : null,
              review_status: revMark ? revMark.status : null,
            });
          }
        }
        return issues;
      }

      try {
        const res = await fetch('/api/v1/issues?limit=200');
        if (res.ok) {
          const data = await res.json();
          if (data.issues && data.issues.length) {
            return data.issues;
          }
        }
      } catch (_) {}

      return [];
    },
    onInspectIssue: (issue) => {
      const matched = allPlaces.find(p => {
        const props = p.properties || {};
        return (props.osm_id === issue.osm_id || p.id === issue.osm_id) &&
               (!issue.osm_type || osmTypeOf(props) === issue.osm_type);
      });

      let inspectedPlace = matched;
      if (matched) {
        const lat = matched.geometry.coordinates[1];
        const lon = matched.geometry.coordinates[0];
        if (map) map.flyTo([lat, lon], 17);
        showDetails(matched.properties, lat, lon);
      } else if (issue.coordinates) {
        const [lon, lat] = issue.coordinates;
        if (map) map.flyTo([lat, lon], 17);
        inspectedPlace = {
          properties: {
            osm_id: issue.osm_id,
            osm_type: issue.osm_type,
            name: issue.name,
            name_en: issue.name_en,
            religion: issue.religion,
            denomination: issue.denomination,
            region_code: issue.region_code,
          },
          geometry: {
            type: 'Point',
            coordinates: [lon, lat],
          }
        };
        showDetails(inspectedPlace.properties, lat, lon);
      }

      if (issue.rule_id && inspectedPlace) {
        FocusMode.enter({
          ruleId: issue.rule_id,
          place: inspectedPlace,
          placesList: allPlaces,
        });
      }
    },
    onMarkIssue: (issue, status) => {
      const matched = allPlaces.find(p => {
        const props = p.properties || {};
        return (props.osm_id === issue.osm_id || p.id === issue.osm_id);
      });
      const props = matched ? matched.properties : { osm_id: issue.osm_id, osm_type: issue.osm_type };
      ReviewMarks.set(props, status);
    },
    getMapCenter: () => {
      if (map) {
        const c = map.getCenter();
        return [c.lat, c.lng];
      }
      return [24.7136, 46.6753];
    },
  });

  FocusMode.setup({
    getPlaces: () => allPlaces,
    onNavigateToPlace: (place, lat, lon) => {
      if (map) map.flyTo([lat, lon], 18, { duration: 0.8 });
      showDetails(place.properties, lat, lon);
    },
    onOpenEditDialog: (props, fixId) => {
      openEditDialog(props, fixId);
    },
  });

  const sbShortcutsBtn = document.getElementById('sb-btn-shortcuts');
  if (sbShortcutsBtn) {
    sbShortcutsBtn.addEventListener('click', () => {
      document.getElementById('shortcuts-overlay')?.classList.remove('hidden');
    });
  }

  updateFreshnessLabels();
  setInterval(() => {
    if (!document.hidden) updateFreshnessLabels();
  }, 60000);
  window.addEventListener('focus', () => updateFreshnessLabels());

  setupCommandPalette({
    onSelectRegion: (reg) => {
      reviewDesk.close();
      if (map) map.flyTo(reg.center, reg.zoom);
    },
    onSelectRule: (ruleId) => {
      reviewDesk.close();
      document.getElementById('mode-improve')?.click();
      const chip = document.querySelector(`[data-improve="${ruleId}"]`);
      if (chip) chip.click();
    },
    onExecuteAction: (actionId) => {
      if (actionId === 'review') return reviewDesk.open();
      if (actionId.startsWith('mode_')) reviewDesk.close();
      if (actionId === 'mode_poi') document.getElementById('mode-poi')?.click();
      else if (actionId === 'mode_gap') document.getElementById('mode-gap')?.click();
      else if (actionId === 'mode_improve') document.getElementById('mode-improve')?.click();
      else if (actionId === 'toggle_satellite') {
        const satBtn = document.querySelector('#basemap-filters [data-basemap="satellite"]');
        const isSat = satBtn?.classList.contains('active');
        const target = isSat ? document.querySelector('#basemap-filters [data-basemap="dark"]') : satBtn;
        target?.click();
      } else if (actionId === 'toggle_qibla') {
        document.getElementById('qibla-compass-toggle')?.click();
      } else if (actionId === 'toggle_wikidata') {
        // The suggestions section is only shown to allowlisted mappers.
        const section = document.getElementById('suggestions-section');
        if (section && section.style.display !== 'none') {
          document.getElementById('suggestions-toggle')?.click();
        }
      } else if (actionId === 'export_csv') {
        document.getElementById('btn-export-csv')?.click();
      } else if (actionId === 'edit_history') {
        document.getElementById('btn-edit-history')?.click();
      } else if (actionId === 'shortcuts') {
        document.getElementById('shortcuts-overlay')?.classList.remove('hidden');
      } else if (actionId === 'start') {
        window.location.href = '/start';
      } else if (actionId === 'guides') {
        window.location.href = '/guides';
      } else if (actionId === 'tasks') {
        window.location.href = '/tasks';
      } else if (actionId === 'tags') {
        window.location.href = '/tags';
      } else if (actionId === 'data_hub') {
        window.location.href = '/data';
      } else if (actionId === 'community') {
        window.location.href = '/community';
      } else if (actionId === 'toggle_lang') {
        setLanguage(currentLang === 'ar' ? 'en' : 'ar');
      } else if (actionId === 'auth_login') {
        document.getElementById('osm-auth-overlay')?.classList.remove('hidden');
      }
    },
  });
}

// main.js loads the map kit first, then imports app.js and calls boot().
export function boot() {
  if (!document.getElementById('map')) return;
  onLanguageChange(refreshLanguageDependentUI);
  if (currentLang !== 'ar') setLanguage(currentLang);
  initMap();
  setupEventListeners();
  setupKeyboardShortcuts();
  initSidebarToggle();
  setupAppShell();
  // Handle OAuth callback first, then load the data
  setupEditing();
  return OsmApi.handleCallback().then(loadData);
}

// Build basemap layers according to whether a CARTO API key is provided
export function createBasemapLayers() {
  const cartoKey = (localStorage.getItem('carto_api_key') || '').trim();
  return kit.createBasemaps({ cartoKey });
}

// Switches the active basemap on the map
export function setBasemap(key) {
  if (basemaps[key] && (currentBasemap !== basemaps[key] || !map.hasLayer(basemaps[key]))) {
    if (currentBasemap) {
      map.removeLayer(currentBasemap);
    }
    currentBasemapKey = key;
    currentBasemap = basemaps[key];
    currentBasemap.addTo(map);

    if (key === 'satellite') {
      updateSatelliteZoomCap();
    } else {
      const maxZoom = currentBasemap.options?.maxZoom || 20;
      map.setMaxZoom(maxZoom);
    }
  }

  // Automatic Qibla compass visibility triggers based on basemap
  const compassToggle = document.getElementById('qibla-compass-toggle');
  const compassEl = document.getElementById('qibla-compass');
  if (compassToggle && compassEl) {
    if (key === 'satellite') {
      if (!compassToggle.checked) {
        compassToggle.checked = true;
        compassEl.classList.remove('hidden');
        updateQiblaCompass();
      }
    } else {
      if (compassToggle.checked) {
        compassToggle.checked = false;
        compassEl.classList.add('hidden');
      }
    }
  }
}

// Rebuilds basemaps when CARTO API key is saved or cleared, without losing state
export function reloadBasemapLayers() {
  const activeKey = currentBasemapKey || 'dark';
  if (currentBasemap) {
    map.removeLayer(currentBasemap);
  }
  basemaps = createBasemapLayers();
  currentBasemap = basemaps[activeKey];
  currentBasemap.addTo(map);

  if (activeKey === 'satellite') {
    updateSatelliteZoomCap();
  } else {
    const maxZoom = currentBasemap.options?.maxZoom || 20;
    map.setMaxZoom(maxZoom);
  }
  updateCartoBadgeStatus();
}

// Updates UI badge and modal fields based on stored CARTO key
export function updateCartoBadgeStatus() {
  const cartoKey = (localStorage.getItem('carto_api_key') || '').trim();
  const btn = document.getElementById('btn-carto-config');
  const inputEl = document.getElementById('carto-api-key-input');
  const statusEl = document.getElementById('carto-key-status');
  const statusText = document.getElementById('carto-status-text');
  const clearBtn = document.getElementById('btn-clear-carto-key');
  const badgeText = document.getElementById('carto-badge-text');

  if (inputEl) {
    inputEl.value = cartoKey;
  }

  if (cartoKey) {
    if (btn) btn.classList.add('active-key');
    if (badgeText) badgeText.innerText = t('cartoBadgeOn');
    if (clearBtn) clearBtn.style.display = 'block';
    if (statusEl) {
      statusEl.className = 'carto-status-box active';
      const dot = statusEl.querySelector('.status-dot');
      if (dot) dot.className = 'status-dot green';
    }
    if (statusText) {
      statusText.innerText = t('cartoStatusOn');
    }
  } else {
    if (btn) btn.classList.remove('active-key');
    if (badgeText) badgeText.innerText = t('cartoBadgeOff');
    if (clearBtn) clearBtn.style.display = 'none';
    if (statusEl) {
      statusEl.className = 'carto-status-box default';
      const dot = statusEl.querySelector('.status-dot');
      if (dot) dot.className = 'status-dot neutral';
    }
    if (statusText) {
      statusText.innerText = t('cartoStatusOff');
    }
  }
}

// Sets up CARTO API Key modal event listeners
export function setupCartoModalEvents() {
  const configBtn = document.getElementById('btn-carto-config');
  const modal = document.getElementById('carto-settings-overlay');
  const closeBtn = document.getElementById('btn-close-carto-modal');
  const saveBtn = document.getElementById('btn-save-carto-key');
  const clearBtn = document.getElementById('btn-clear-carto-key');
  const inputEl = document.getElementById('carto-api-key-input');

  if (configBtn && modal) {
    configBtn.addEventListener('click', () => {
      updateCartoBadgeStatus();
      openModal(modal);
    });
  }

  if (closeBtn && modal) {
    closeBtn.addEventListener('click', () => {
      closeModal(modal);
    });
  }

  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeModal(modal);
      }
    });
  }

  if (saveBtn && inputEl && modal) {
    saveBtn.addEventListener('click', () => {
      const key = inputEl.value.trim();
      if (key) {
        localStorage.setItem('carto_api_key', key);
        reloadBasemapLayers();
        closeModal(modal);
        showToast(t('cartoEnabled'));
      } else {
        localStorage.removeItem('carto_api_key');
        reloadBasemapLayers();
        closeModal(modal);
        showToast(t('cartoDefault'));
      }
    });
  }

  if (clearBtn && modal) {
    clearBtn.addEventListener('click', () => {
      localStorage.removeItem('carto_api_key');
      if (inputEl) inputEl.value = '';
      reloadBasemapLayers();
      closeModal(modal);
      showToast(t('cartoRestored'));
    });
  }
}

// Initialize the map through the active kit (Leaflet or MapLibre)
export function initMap() {
  map = kit.createMap('map', { center: MAP_INITIAL_CENTER, zoom: MAP_INITIAL_ZOOM });

  // Define available basemaps (uses keyless Esri Dark/Light by default, or CARTO if API key is provided)
  basemaps = createBasemapLayers();

  // Add default (dark) basemap
  currentBasemapKey = 'dark';
  currentBasemap = basemaps[currentBasemapKey];
  currentBasemap.addTo(map);

  // Initialize Marker Cluster Layer for POI/Improve mode
  markerClusterLayer = kit.createPlaceLayer({ getMode: () => currentMode });

  // Track map movements/zooming to update stats.
  // Stat recomputation loops over every feature, so debounce it to keep panning smooth.
  const debouncedUpdateStats = debounce(updateStats, 150);
  map.on('moveend', debouncedUpdateStats);
  map.on('moveend', debouncedUpdateSatelliteZoomCap);
  map.on('moveend', updateIdEditorAreaLink);
  map.on('moveend', () => {
    if (suggestionsLayer && map.hasLayer(suggestionsLayer)) {
      updateSuggestionsViewportCount();
    }
  });
  map.on('moveend', updatePermalinkSoon);
  const debouncedViewportCounts = debounce(() => {
    if (viewportCountsOnly && currentMode === 'improve') updateImprovementIssueCounts();
  }, 250);
  map.on('moveend', debouncedViewportCounts);
  map.on('zoomend', () => {
    debouncedUpdateStats();
    toggleLayersByZoom(); // layer swap must stay immediate
    updateIdEditorAreaLink();
  });

  // OSM Notes: layer for existing + newly-created note markers, click-to-place
  // handling in Add Note mode, and refetching nearby notes as the view moves.
  noteMarkersLayer = kit.createNoteLayer(map);
  map.on('click', (e) => {
    if (addMosqueMode) {
      handleMapClickForAddMosque(e);
    } else if (addNoteMode) {
      handleMapClickForNotes(e);
    }
  });

  // Context menu on map (right-click / long-press) for quick actions
  map.on('contextmenu', (e) => {
    const lat = e.latlng.lat;
    const lon = e.latlng.lng;
    const container = document.createElement('div');
    container.className = 'map-context-menu';
    container.innerHTML = `
      <button type="button" class="context-menu-btn ctx-add-mosque">${t('addMosqueContextAction')}</button>
      <button type="button" class="context-menu-btn ctx-add-note">${t('noteContextAction')}</button>
    `;
    const popup = kit.openPopup(map, e.latlng, container, { className: 'custom-context-popup' });

    container.querySelector('.ctx-add-mosque').addEventListener('click', () => {
      map.closePopup(popup);
      openAddMosqueComposer(lat, lon);
    });
    container.querySelector('.ctx-add-note').addEventListener('click', () => {
      map.closePopup(popup);
      openNoteComposer(lat, lon);
    });
  });
  const debouncedLoadNearbyNotes = debounce(loadNearbyNotes, 400);
  map.on('moveend', debouncedLoadNearbyNotes);

  // Update Qibla compass dynamically as the map moves
  map.on('move', updateQiblaCompass);
}

// summary.json is tiny and always fetched fresh; its updated_at is then used
// as the version for the big data files, so browsers cache them until the
// pipeline publishes new data instead of re-downloading ~20 MB every visit.
// Published datasets live under /data/ (served by Caddy in production and by
// vite.config.js in development), never next to the app's own files.
const DATA_BASE = '/data/';
export let dataSummary = {};
export let dataVersion = String(Date.now());

export function fetchJson(path, required = true, options) {
  const req = fetch(`${DATA_BASE}${path}?v=${encodeURIComponent(dataVersion)}`, options).then(r => {
    if (!r.ok) throw new Error(`Failed to load ${path} (HTTP ${r.status})`);
    return r.json();
  });
  return required ? req : req.catch(() => ({}));
}

// Browser clock minus server clock, from the Date header of summary.json, so
// a phone with a wrong clock still shows the right data age.
let clockSkewMs = 0;
const AGE_GLYPHS = { ok: '●', warn: '▲', stale: '✕' };

// Shows how old the published OSM data is, Osmose-style ("OSM data · 20h"),
// with the exact time on hover. Summaries from before pbf_timestamp existed
// only have pbf_date, so they keep the plain date.
export function renderDataUpdatedLabel() {
  const el = document.getElementById('data-updated');
  if (!el) return;
  const stamp = Date.parse(dataSummary.pbf_timestamp || '');
  if (!Number.isFinite(stamp)) {
    const date = dataSummary.pbf_date || (dataSummary.updated_at || '').slice(0, 10);
    el.className = 'data-updated';
    el.textContent = date ? t('dataUpdated', { date }) : '';
    el.removeAttribute('title');
    el.hidden = !date;
    return;
  }

  const ageMs = Date.now() + clockSkewMs - stamp;
  const level = ageLevel(ageMs, DATA_AGE_OK_MS, DATA_AGE_WARN_MS);
  const when = new Date(stamp);
  const locale = currentLang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB';
  const riyadh = when.toLocaleString(locale, { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' });
  const utc = `${when.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

  const glyph = document.createElement('span');
  glyph.className = 'age-glyph';
  glyph.setAttribute('aria-hidden', 'true');
  glyph.textContent = AGE_GLYPHS[level];
  const time = document.createElement('time');
  time.dateTime = when.toISOString();
  time.textContent = formatAge(ageMs, currentLang, fmtNum);
  const [before, after] = t('dataAge').split('{age}');
  el.replaceChildren(glyph, before, time, after || '');
    const topbarAge = document.getElementById('topbar-data-age');
  if (topbarAge) {
    if (!Number.isFinite(stamp)) {
      const date = dataSummary.pbf_date || (dataSummary.updated_at || '').slice(0, 10);
      topbarAge.textContent = date ? (currentLang === 'ar' ? `بيانات ${date}` : `Data ${date}`) : 'OSM Data';
    } else {
      topbarAge.textContent = `${currentLang === 'ar' ? 'بيانات' : 'Data'} ${formatAge(ageMs, currentLang, fmtNum)}`;
      topbarAge.title = t('dataAgeTitle', { riyadh, utc });
    }
  }
  el.className = `data-updated age-${level}`;
  el.title = t('dataAgeTitle', { riyadh, utc });
  el.hidden = false;
}

export let dataLoadedPromise = null;

export function refreshSummary() {
  return fetch(`${DATA_BASE}summary.json`, { cache: 'no-store' })
    .then(r => {
      if (!r.ok) return null;
      clockSkewMs = clockOffset(r.headers.get('Date'), Date.now());
      return r.json();
    })
    .then(summary => {
      if (!summary || !summary.updated_at) return;
      dataSummary = summary;
      dataVersion = summary.updated_at;
      const pbfTime = Date.parse(dataSummary.pbf_timestamp || dataSummary.published_at || dataSummary.updated_at || '');
      if (pbfTime) { LocalPatches.prune(pbfTime); LocalAdds.prune(pbfTime); }
      renderDataUpdatedLabel();
    })
    .catch(() => {});
}

export function loadData() {
  dataLoadedPromise = fetch(`${DATA_BASE}summary.json`, { cache: 'no-store', signal: AbortSignal.timeout(10000) })
    .then(r => {
      clockSkewMs = clockOffset(r.headers.get('Date'), Date.now());
      return r.ok ? r.json() : {};
    })
    .catch(() => ({}))
    .then(summary => {
      dataSummary = summary || {};
      if (dataSummary.updated_at) dataVersion = dataSummary.updated_at;
      const pbfTime = Date.parse(dataSummary.pbf_timestamp || dataSummary.published_at || dataSummary.updated_at || '');
      if (pbfTime) { LocalPatches.prune(pbfTime); LocalAdds.prune(pbfTime); }
      renderDataUpdatedLabel();
      // Keep the age current while the page stays open.
      setInterval(renderDataUpdatedLabel, 30 * 1000);
      setInterval(refreshSummary, 15 * 60 * 1000);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') refreshSummary();
        });
      }
      const options = { signal: AbortSignal.timeout(45000) };
      return Promise.all([
        fetchJson('places_of_worship_sa.geojson', true, options),
        fetchJson('worship_gaps_sa.json', true, options),
        fetchJson('sa_boundary.geojson', true, options),
        // Best-effort: building footprint areas (calculate_mosque_sizes.py)
        fetchJson('mosque_sizes.json', false, options),
        // Best-effort: ML spatial anomaly detection (detect_geometry_anomalies.py)
        fetchJson('mosque_anomalies.json', false, options)
      ]);
    })
  .then(([poiData, gapData, boundaryData, sizeData, anomalyData]) => {
    // Store data in pending variables
    pendingPoiData = poiData;
    pendingGapData = gapData;
    pendingBoundaryData = boundaryData;
    pendingSizeData = sizeData;
    pendingAnomalyData = anomalyData;

    // Check if user is logged in via OSM OAuth; default directly to guest mode if not
    return OsmApi.checkAuth().then(isAuthenticated => {
      isOsmAnonymized = !isAuthenticated;
      initializeDashboard(poiData, gapData, boundaryData, sizeData, anomalyData);
      startLiveUpdates();
      return allPlaces;
    });
  })
  .catch(error => {
    console.error('Error loading GeoJSON datasets:', error);
    showLoadingError(t('loadError'));
    throw error;
  });
  return dataLoadedPromise;
}

export function initializeDashboard(poiData, gapData, boundaryData, sizeData, anomalyData) {
  allPlaces = poiData.features;
  allPlaces.forEach(f => LocalPatches.apply(f.properties));
  if (isQAWorkspaceOpen()) {
    loadQAIssues();
  }
  // Merge in weekly-computed building footprint areas (calculate_mosque_sizes.py),
  // keyed by osm_id; features with no entry simply have no size data. The
  // too_small/too_large classification itself is computed dynamically in
  // getQualityIssues() against the user-adjustable currentSizeMinM2/MaxM2.
  // Both files are keyed by way id, so only ways may look them up (a relation
  // or node with the same numeric id is a different object).
  if (sizeData) {
    allPlaces.forEach(f => {
      if (f.properties.geom_type !== 'Polygon') return;
      const sizeInfo = sizeData[f.properties.osm_id];
      if (sizeInfo) {
        f.properties.size_area_m2 = sizeInfo.area_m2;
      }
    });
  }

  // Merge in ML geometry anomalies (Isolation Forest from detect_geometry_anomalies.py)
  if (anomalyData) {
    allPlaces.forEach(f => {
      if (f.properties.geom_type !== 'Polygon') return;
      const anomInfo = anomalyData[String(f.properties.osm_id)];
      if (anomInfo) {
        f.properties.ml_anomaly = anomInfo;
      }
    });
  }
  filteredPlaces = [...allPlaces];
  updateImprovementIssueCounts();

  staticGaps = parseGapGrid(gapData);
  allGaps = staticGaps;
  filteredGaps = [...allGaps];

  // Reconfigure Esri Satellite as a BoundaryCanvas layer restricted to the Saudi Arabia boundary
  if (boundaryData && boundaryData.geometry) {
    basemaps['satellite'] = kit.createClippedSatellite(boundaryData.geometry);
  }

  // Derive the date-slider bounds from the real edited_at range in the data (single pass, no stack overflow).
  let minDay = Infinity;
  let maxDay = -Infinity;
  for (let i = 0; i < allPlaces.length; i++) {
    const d = dayIndex(allPlaces[i].properties.edited_at);
    if (d < minDay) minDay = d;
    if (d > maxDay) maxDay = d;
  }
  DATA_MIN_DAY = Number.isFinite(minDay) ? minDay : 0;
  DATA_MAX_DAY = Number.isFinite(maxDay) ? maxDay : 0;
  currentDateFrom = DATA_MIN_DAY;
  currentDateTo = DATA_MAX_DAY;
  initDateSliders();

  ReviewMarks.prune(allPlaces);
  ReviewMarks.sync().then(() => { updateDashboardUI(); reviewDesk.refresh(); }).catch(() => {});

  // Initial display
  updateDashboardUI();
  hideLoadingOverlay();
  updateUserWidgetUI();
  Permalink.apply();

  // Open the requested workspace after the initial map and filters are ready.
  const currentPath = window.location.pathname.replace(/\/$/, '');
  const urlParams = new URLSearchParams(window.location.search);
  const wsParam = urlParams.get('workspace');
  if (currentPath === '/review' || wsParam === 'review') {
    reviewDesk.open();
  } else if (currentPath === '/qa' || wsParam === 'qa') {
    openQAWorkspace();
  } else if (currentPath === '/changes' || wsParam === 'changes') {
    openChangesWorkspace();
  }
}

// === Live mosque updates (docs/live-gap-updates-plan.md) ===
// The static files are rebuilt daily. New/changed/deleted mosques since then come
// from GET /api/v1/places/live; every path goes through applyLiveDelta.
let liveEtag = null;
let liveUpdatesStarted = false;

// Widen the date slider when live mosques are newer than the snapshot, so the
// date filter does not hide them.
function extendDateRange(features) {
  let maxDay = DATA_MAX_DAY;
  features.forEach(f => {
    const d = dayIndex(f.properties.edited_at);
    if (Number.isFinite(d) && d > maxDay) maxDay = d;
  });
  if (maxDay <= DATA_MAX_DAY) return;
  const atEnd = currentDateTo === null || currentDateTo >= DATA_MAX_DAY;
  DATA_MAX_DAY = maxDay;
  if (atEnd) currentDateTo = maxDay;
  const fromSlider = document.getElementById('slider-date-from');
  const toSlider = document.getElementById('slider-date-to');
  if (fromSlider) fromSlider.max = maxDay;
  if (toSlider) {
    toSlider.max = maxDay;
    if (atEnd) toSlider.value = maxDay;
  }
  const toLabel = document.getElementById('date-to-val');
  if (toLabel && currentDateTo !== null) toLabel.innerText = formatDay(currentDateTo);
}

// Merge a live delta into the map data and clear the gap cells the live mosques
// cover. `delta.features` are either server features ({properties.tags}) or ready
// place features. Returns true when anything changed.
export function applyLiveDelta(delta) {
  const features = ((delta && delta.features) || []).map(f => (f.properties && f.properties.tags ? liveFeatureToPlace(f) : f));
  if (!mergeLivePlaces(allPlaces, { features, removed: (delta && delta.removed) || [] })) return false;
  extendDateRange(features);
  allGaps = filterCoveredGaps(staticGaps, livePoints(allPlaces), GAP_COVERAGE_RADIUS_M, GAP_GRID_SIZE_DEG);
  filterData();
  reviewDesk.refresh();
  return true;
}

// Best-effort: static and preview deployments have no API and simply answer 404.
export async function fetchLiveDelta() {
  const since = dataSummary.pbf_timestamp || dataSummary.published_at;
  const url = '/api/v1/places/live' + (since ? `?since=${encodeURIComponent(since)}` : '');
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: liveEtag ? { 'If-None-Match': liveEtag } : {},
    });
    if (res.status === 304 || !res.ok) return false;
    const delta = await res.json();
    liveEtag = res.headers.get('ETag');
    return applyLiveDelta(delta);
  } catch (_) {
    return false;
  }
}

function startLiveUpdates() {
  if (liveUpdatesStarted) return;
  liveUpdatesStarted = true;
  // The uploader's own mosques survive a reload even when the backend is down.
  const local = LocalAdds.asDelta();
  if (local.features.length) applyLiveDelta(local);
  fetchLiveDelta();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') fetchLiveDelta();
    });
    setInterval(() => {
      if (document.visibilityState === 'visible') fetchLiveDelta();
    }, 5 * 60 * 1000);
  }
}

// Set the date-range slider bounds/values to the real data span and update their labels.
export function initDateSliders() {
  const fromSlider = document.getElementById('slider-date-from');
  const toSlider = document.getElementById('slider-date-to');

  [fromSlider, toSlider].forEach(slider => {
    slider.min = DATA_MIN_DAY;
    slider.max = DATA_MAX_DAY;
  });
  fromSlider.value = DATA_MIN_DAY;
  toSlider.value = DATA_MAX_DAY;

  document.getElementById('date-from-val').innerText = formatDay(DATA_MIN_DAY);
  document.getElementById('date-to-val').innerText = formatDay(DATA_MAX_DAY);
}

// Hide the loading overlay once data has rendered.
export function hideLoadingOverlay() {
  const overlay = document.getElementById('loading-overlay');
  if (overlay) overlay.classList.add('hidden');
}

// Keep the overlay visible and show an inline error instead of a blocking alert().
export function showLoadingError(message) {
  const overlay = document.getElementById('loading-overlay');
  const text = document.getElementById('loading-text');
  if (overlay) overlay.classList.add('error');
  if (text) text.innerText = message;
}

// Switch display logic based on current zoom level
export function toggleLayersByZoom() {
  const zoom = map.getZoom();
  
  // Individual markers are only displayed in POI/Improve Density mode at high zoom levels
  if ((currentMode === 'poi' || currentMode === 'improve') && zoom >= CLUSTER_MIN_ZOOM) {
    if (!map.hasLayer(markerClusterLayer)) {
      map.addLayer(markerClusterLayer);
    }
  } else {
    if (map.hasLayer(markerClusterLayer)) {
      map.removeLayer(markerClusterLayer);
    }
  }
}

// === Coverage Gap Gradient Layer ===
// Renders coverage-gap scores as a continuous, zoom-independent gradient by
// bilinearly interpolating gap_score across the underlying ~440m analysis
// grid (calculate_gaps.py's GRID_SIZE), instead of leaflet.heat's
// fixed-pixel-radius blobs. Those blobs stop overlapping - and read as
// scattered dots rather than a smooth field - once the grid spacing exceeds
// the blob radius on screen, which is exactly what happens when zoomed into
// dense cities to inspect detail.
export let GAP_GRID_SIZE_DEG = 0.004; // overridden by worship_gaps_sa.json's grid_size
// worship_gaps_sa.json stores one [gx, gy, road_length_m, gap_score] row per
// cell; a cell's position is implied by its grid index, so expand each row to
// a small object with the cell-centre coordinates used for viewport counts.
export function parseGapGrid(gapData) {
  if (gapData.grid_size) GAP_GRID_SIZE_DEG = gapData.grid_size;
  const g = GAP_GRID_SIZE_DEG;
  return (gapData.cells || []).map(cell => parseGapCell(cell, g));
}

// Builds a sparse Map<"x,y", gap_score> from the gap grid's own cell
// coordinates, so interpolation always lines up with the real analysis grid
// regardless of zoom.
export function buildGapScoreLookup(gapCells) {
  const scoreByCell = new Map();
  let maxScore = 0;
  gapCells.forEach(c => {
    scoreByCell.set(c.gx + ',' + c.gy, c.gap_score);
    if (c.gap_score > maxScore) maxScore = c.gap_score;
  });
  return { scoreByCell, maxScore };
}

// Dilates + box-averages the raw lookup over a (2r+1)x(2r+1) cell
// neighborhood, used to drive the "smoothing" slider. Computed once per
// filter/slider change rather than per pixel, so tile rendering stays fast.
// Returns its own max so color contrast doesn't wash out under heavy
// smoothing (averaging with many zero neighbors shrinks every score, so
// normalizing against the *pre-smoothing* max would make the whole layer
// fade to near-invisible).
export function buildSmoothedLookup(rawMap, rawMaxScore, radiusCells) {
  if (radiusCells <= 0) return { scoreByCell: rawMap, maxScore: rawMaxScore };

  const offsets = [];
  for (let dx = -radiusCells; dx <= radiusCells; dx++) {
    for (let dy = -radiusCells; dy <= radiusCells; dy++) {
      offsets.push([dx, dy]);
    }
  }

  const visited = new Set();
  rawMap.forEach((_, key) => {
    const [gx, gy] = key.split(',').map(Number);
    offsets.forEach(([dx, dy]) => visited.add((gx + dx) + ',' + (gy + dy)));
  });

  const smoothed = new Map();
  let maxScore = 0;
  visited.forEach(key => {
    const [gx, gy] = key.split(',').map(Number);
    let sum = 0;
    offsets.forEach(([dx, dy]) => {
      sum += rawMap.get((gx + dx) + ',' + (gy + dy)) || 0;
    });
    const avg = sum / offsets.length;
    smoothed.set(key, avg);
    if (avg > maxScore) maxScore = avg;
  });
  return { scoreByCell: smoothed, maxScore };
}

// Display name in the UI language (the Arabic name when no name:en exists).
export function placeName(props) {
  return currentLang === 'en' ? props.name_en || props.name : props.name;
}

export function buildPlacePopup(props, mode) {
  if (mode === 'improve') {
    const issues = getIssues(props);
    return `
      <div style="font-family: var(--font-body); text-align: start; padding: 2px;">
        <h4 style="margin: 0 0 5px 0; font-size: 13px; font-weight: 700; color: #f1f5f9;">${escapeHtml(placeName(props))}</h4>
        <span style="font-size: 10px; padding: 2px 6px; border-radius: 10px; background: rgba(255, 59, 48, 0.1); font-weight: 600; color: #ff3b30; border: 1px solid rgba(255, 59, 48, 0.2); display: inline-block; margin-top: 4px;">
          ${t('popupIssueCount', { n: fmtNum(issues.length) })}
        </span>
      </div>
    `;
  }
  return `
    <div style="font-family: var(--font-body); text-align: start; padding: 2px;">
      <h4 style="margin: 0 0 5px 0; font-size: 13px; font-weight: 700; color: #f1f5f9;">${escapeHtml(placeName(props))}</h4>
      <p style="margin: 0 0 5px 0; font-size: 11px; color: #94a3b8;">${props.name_en !== props.name ? escapeHtml(currentLang === 'en' ? props.name : props.name_en) : ''}</p>
      <span style="font-size: 10px; padding: 2px 6px; border-radius: 10px; background: #eee; font-weight: 600; color: #333;">
        ${escapeHtml(religionLabel(props.religion))}
      </span>
    </div>
  `;
}

// Markers are built once per place and mode and then reused: filtering only
// changes which of them are handed to the cluster layer. Popup content is
// generated when opened, so issue counts always reflect current thresholds.
export function getPlaceMarker(f) {
  const mode = currentMode === 'improve' ? 'improve' : 'poi';
  f._markers = f._markers || {};
  if (f._markers[mode]) return f._markers[mode];

  const [lon, lat] = f.geometry.coordinates;
  const props = f.properties;
  let markerClass = 'unknown';
  if (mode === 'improve') {
    markerClass = 'improve';
  } else {
    if (props.religion === 'muslim') markerClass = 'muslim';
    if (props.religion === 'christian') markerClass = 'christian';
  }

  const marker = kit.createPlaceMarker({
    lat, lon, markerClass,
    popupHtml: () => buildPlacePopup(props, mode),
    onClick: () => showDetails(props, lat, lon)
  });
  f._markers[mode] = marker;
  return marker;
}

// Re-generate Heatmap and Marker Clusters based on selected mode
export function updateMapLayers() {
  // 1. Remove previous heatmap & clusters
  if (heatmapLayer) {
    map.removeLayer(heatmapLayer);
  }
  markerClusterLayer.clearLayers();

  const radiusVal = parseInt(document.getElementById('slider-radius').value, 10);
  const blurVal = parseInt(document.getElementById('slider-blur').value, 10);

  if (currentMode === 'poi' || currentMode === 'improve') {
    // === POI Density or Quality Improvement Mode ===
    const heatPoints = [];
    const markers = [];

    filteredPlaces.forEach(f => {
      const coords = f.geometry.coordinates;
      // Standard heatmap coordinates (lat, lon, weight)
      heatPoints.push([coords[1], coords[0], 1.0]);
      markers.push(getPlaceMarker(f));
    });

    // Render heatmap (different gradients for POI vs Improve)
    const poiGradient = {
      0.2: '#287873',
      0.4: '#44bd99',
      0.6: '#b7ed9d',
      0.9: '#ffcd74',
      1.0: '#ff745a'
    };

    const improveGradient = {
      0.2: '#ffd700',  // Gold
      0.6: '#ff9500',  // Amber
      1.0: '#ff3b30'   // Red
    };

    heatmapLayer = kit.createHeatLayer(heatPoints, {
      radius: radiusVal,
      blur: blurVal,
      maxZoom: 14,
      gradient: currentMode === 'improve' ? improveGradient : poiGradient
    });
    if (!reviewDesk.isOpen()) heatmapLayer.addTo(map);

    markerClusterLayer.addLayers(markers);
    toggleLayersByZoom();

  } else {
    // === Coverage Gaps Mode (Continuous Gradient) ===
    // Interpolated directly from the analysis grid rather than fed through
    // leaflet.heat, so the field stays smooth at any zoom instead of
    // resolving into scattered dots once grid spacing exceeds a fixed pixel
    // blob radius (the issue in dense cities).
    const { scoreByCell, maxScore } = buildGapScoreLookup(filteredGaps);

    // Reuse the blur/"smoothing" slider (5-40) as a 0-3 grid-cell smoothing radius.
    const smoothingRadius = Math.round((blurVal - 5) / 35 * 3);
    const smoothed = buildSmoothedLookup(scoreByCell, maxScore, smoothingRadius);

    // Explicit zIndex keeps the heatmap above whichever basemap tile layer is active, since
    // GridLayer has no bringToFront/bringToBack (those only exist on L.Path) and basemap
    // swaps re-append a fresh tile container that would otherwise stack on top by DOM order.
    heatmapLayer = kit.createGapLayer(smoothed.scoreByCell, smoothed.maxScore, { gridSize: GAP_GRID_SIZE_DEG });
    if (!reviewDesk.isOpen()) heatmapLayer.addTo(map);

    // Disable marker clusters in gap mode since points are virtual grid cells
    toggleLayersByZoom();
  }
}

// Show detailed information about a single place of worship in the sidebar
export function showDetails(props, lat, lon) {
  props = LocalPatches.apply(props);
  const sbSel = document.getElementById('sb-selection');
  if (sbSel) {
    const pName = props.name || props.name_en || (currentLang === 'ar' ? 'مكان بدون اسم' : 'Unnamed place');
    sbSel.textContent = `${osmTypeOf(props)}/${props.osm_id} — ${pName}`;
  }
  selectedPlace = { properties: props, lat, lon };
  storeSetSelection(selectedPlace);
  const panel = document.getElementById('details-panel');
  panel.style.display = 'block';
  renderReviewActions();
  renderQuickFixes(props);
  if (FocusMode.isActive()) {
    FocusMode.setCurrentPlace({ properties: props, geometry: { type: 'Point', coordinates: [lon, lat] } });
  }
  updatePermalinkSoon();

  // Ensure sidebar is expanded so user sees the details immediately
  setSidebarCollapsed(false);
  setTimeout(() => {
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, 100);

  document.getElementById('details-name-ar').innerText = props.name || t('unnamed');
  document.getElementById('details-name-en').innerText = props.name_en || 'Unnamed';
  
  const relSpan = document.getElementById('details-religion');
  relSpan.innerText = religionLabel(props.religion);
  relSpan.style.color = RELIGION_COLORS[props.religion] || RELIGION_COLORS.unknown;
  
  document.getElementById('details-denom').innerText = props.denomination !== 'unknown' ? denomLabel(props.denomination) : t('unspecified');
  
  document.getElementById('details-city').innerText = props.addr_city || t('saudiArabia');
  const type = osmTypeOf(props);
  const isDev = OsmApi.environment() === 'dev';
  const osmBase = isDev ? 'https://master.apis.dev.openstreetmap.org' : 'https://www.openstreetmap.org';

  document.getElementById('details-coords').innerText = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  // Merged places are a building outline plus the POI node inside it.
  document.getElementById('details-osm-id').innerText = `${type}/${props.osm_id}` +
    (props.poi_node_id ? ` + node/${props.poi_node_id}` : '');

  const userLink = document.getElementById('details-user');
  const changesetLink = document.getElementById('details-changeset');
  const mapperTools = document.getElementById('details-mapper-tools');
  const guestToolsNotice = document.getElementById('details-guest-tools-notice');

  if (isOsmAnonymized) {
    userLink.innerText = t('guestContributor');
    userLink.href = '#';
    userLink.style.pointerEvents = 'auto';
    userLink.style.opacity = '0.85';
    userLink.style.textDecoration = 'underline';
    userLink.style.cursor = 'pointer';
    userLink.onclick = (e) => {
      e.preventDefault();
      const authOverlay = document.getElementById('osm-auth-overlay');
      if (authOverlay) authOverlay.classList.remove('hidden');
    };

    document.getElementById('details-uid').innerText = t('hiddenGdpr');

    changesetLink.innerText = t('hiddenGdpr');
    changesetLink.href = '#';
    changesetLink.style.pointerEvents = 'none';
    changesetLink.style.opacity = '0.6';
    changesetLink.style.textDecoration = 'none';

    if (guestToolsNotice) guestToolsNotice.style.display = 'flex';
  } else {
    userLink.onclick = null;
    if (guestToolsNotice) guestToolsNotice.style.display = 'none';

    if (props.last_edited_by) {
      userLink.innerText = props.last_edited_by;
      userLink.href = `${osmBase}/user/${encodeURIComponent(props.last_edited_by)}`;
      userLink.style.pointerEvents = 'auto';
      userLink.style.opacity = '1';
      userLink.style.textDecoration = '';

      document.getElementById('details-uid').innerText = props.user_id ?? '-';

      changesetLink.innerText = props.changeset_id ?? '-';
      changesetLink.href = props.changeset_id ? `${osmBase}/changeset/${props.changeset_id}` : '#';
      changesetLink.style.pointerEvents = props.changeset_id ? 'auto' : 'none';
      changesetLink.style.opacity = '1';
      changesetLink.style.textDecoration = '';
    } else {
      userLink.innerText = '…';
      userLink.href = '#';
      userLink.style.pointerEvents = 'none';
      userLink.style.opacity = '0.6';
      userLink.style.textDecoration = 'none';

      document.getElementById('details-uid').innerText = '…';

      changesetLink.innerText = '…';
      changesetLink.href = '#';
      changesetLink.style.pointerEvents = 'none';
      changesetLink.style.opacity = '0.6';
      changesetLink.style.textDecoration = 'none';

      if (props.osm_id) {
        OsmApi.fetchLastEdit(type, props.osm_id, props.version).then(meta => {
          props.last_edited_by = meta.user;
          props.user_id = meta.uid;
          props.changeset_id = meta.changeset;
          // Guard: verify this place is still the currently selected one
          if (selectedPlace && selectedPlace.properties === props) {
            userLink.innerText = meta.user || t('anonymous');
            userLink.href = meta.user ? `${osmBase}/user/${encodeURIComponent(meta.user)}` : '#';
            userLink.style.pointerEvents = meta.user ? 'auto' : 'none';
            userLink.style.opacity = '1';
            userLink.style.textDecoration = '';

            document.getElementById('details-uid').innerText = meta.uid ?? '-';

            changesetLink.innerText = meta.changeset ?? '-';
            changesetLink.href = meta.changeset ? `${osmBase}/changeset/${meta.changeset}` : '#';
            changesetLink.style.pointerEvents = meta.changeset ? 'auto' : 'none';
            changesetLink.style.opacity = '1';
            changesetLink.style.textDecoration = '';
          }
        }).catch(() => {
          if (selectedPlace && selectedPlace.properties === props) {
            userLink.innerText = '-';
            document.getElementById('details-uid').innerText = '-';
            changesetLink.innerText = '-';
          }
        });
      } else {
        userLink.innerText = '-';
        document.getElementById('details-uid').innerText = '-';
        changesetLink.innerText = '-';
      }
    }
  }

  // Update mapper editing tools (always available in both guest and authenticated modes)
  if (mapperTools) mapperTools.style.display = 'block';

  const viewOsmBtn = document.getElementById('btn-view-osm');
  if (viewOsmBtn) {
    viewOsmBtn.href = props.osm_id
      ? `${osmBase}/${type}/${props.osm_id}`
      : `${osmBase}/#map=18/${lat.toFixed(5)}/${lon.toFixed(5)}`;
  }

  const editOsmBtn = document.getElementById('btn-edit-osm');
  if (editOsmBtn) {
    editOsmBtn.href = props.osm_id
      ? `${osmBase}/edit?editor=id&${type}=${props.osm_id}`
      : `${osmBase}/edit?editor=id#map=18/${lat.toFixed(5)}/${lon.toFixed(5)}`;
  }
  
  const josmBtn = document.getElementById('btn-edit-josm');
  if (josmBtn) {
    const newJosmBtn = josmBtn.cloneNode(true);
    josmBtn.parentNode.replaceChild(newJosmBtn, josmBtn);
    newJosmBtn.addEventListener('click', () => {
      editInJOSM(lat, lon, props);
    });
  }

  // OSM Note shortcut: always available (signed in or guest), since Notes
  // are unrelated to the GDPR gate on contributor metadata above.
  const addNoteBtn = document.getElementById('btn-add-note-here');
  if (addNoteBtn) {
    const newAddNoteBtn = addNoteBtn.cloneNode(true);
    addNoteBtn.parentNode.replaceChild(newAddNoteBtn, addNoteBtn);
    newAddNoteBtn.addEventListener('click', () => {
      openNoteComposer(lat, lon);
    });
  }

  // Osmose nearby QA alerts on demand
  const osmoseBtn = document.getElementById('btn-osmose-nearby');
  const osmoseBox = document.getElementById('osmose-results-container');
  if (osmoseBox) {
    osmoseBox.style.display = 'none';
    osmoseBox.innerHTML = '';
  }
  if (osmoseBtn) {
    const newOsmoseBtn = osmoseBtn.cloneNode(true);
    osmoseBtn.parentNode.replaceChild(newOsmoseBtn, osmoseBtn);
    newOsmoseBtn.addEventListener('click', async () => {
      if (!osmoseBox) return;
      osmoseBox.style.display = 'block';
      osmoseBox.innerHTML = `<div style="font-size: 11px; color: var(--color-text-muted); padding: 8px;">${currentLang === 'ar' ? 'جارٍ فحص خادم Osmose...' : 'Checking Osmose server...'}</div>`;
      try {
        const result = await fetchNearbyOsmoseIssues(lat, lon);
        renderOsmoseResults(osmoseBox, result, lat, lon);
      } catch (err) {
        renderOsmoseResults(osmoseBox, { error: err }, lat, lon);
      }
    });
  }

  document.getElementById('details-edited-at').innerText = props.edited_at
    ? fmtDate(props.edited_at, true)
    : '-';

  // Update Qibla row in details table
  const qiblaRow = document.getElementById('row-details-qibla');
  const qiblaVal = document.getElementById('details-qibla');
  if (qiblaRow && qiblaVal) {
    if (props.ml_anomaly && typeof props.ml_anomaly.qibla_dev === 'number') {
      const dev = props.ml_anomaly.qibla_dev;
      const qAz = props.ml_anomaly.qibla_az;
      const bAz = props.ml_anomaly.bldg_az;
      let badgeColor = '#34c759';
      let badgeText = t('qiblaVeryAccurate');
      if (dev >= currentQiblaDevThreshold) {
        badgeColor = '#ff3b30';
        badgeText = t('qiblaSevere');
      } else if (dev > 10) {
        badgeColor = '#ff9500';
        badgeText = t('qiblaSlight');
      }
      qiblaVal.innerHTML = `
        <span style="display: inline-block; padding: 2px 7px; border-radius: 4px; font-weight: 700; font-size: 11px; background: ${badgeColor}20; color: ${badgeColor}; border: 1px solid ${badgeColor}40; margin-left: 6px;">
          ${dev}° (${badgeText})
        </span>
        <span style="font-size: 11px; color: #777;">${t('qiblaAxes', { q: qAz, b: bAz })}</span>
      `;
      qiblaRow.style.display = 'flex';
    } else {
      qiblaRow.style.display = 'none';
    }
  }

  // Update quality issues warning box
  const issues = getIssues(props);
  const issuesBox = document.getElementById('details-quality-issues');
  const issuesList = document.getElementById('details-issues-list');
  
  if (issues.length > 0) {
    issuesList.innerHTML = issues.map(i => `<li>${escapeHtml(currentLang === 'en' ? i.title_en : i.title_ar)}</li>`).join('');
    issuesBox.style.display = 'block';
  } else {
    issuesBox.style.display = 'none';
  }

  // Update Live Duplicate POI Inspector (when building and node are paired)
  const dupDiffBox = document.getElementById('details-duplicate-diff');
  if (dupDiffBox) {
    if (props.poi_node_id || props.duplicate_poi) {
      renderDuplicateInspector(dupDiffBox, props, lat, lon);
    } else {
      dupDiffBox.style.display = 'none';
      dupDiffBox.innerHTML = '';
    }
  }
}

// Update UI panel labels and counts depending on selected Mode
export function updateDashboardUI() {
  const totalCountLabel = document.getElementById('total-count-label');
  const visibleCountLabel = document.getElementById('visible-count-label');
  const searchSection = document.getElementById('search-section');
  const filterSection = document.getElementById('filter-section');
  const improveFilterSection = document.getElementById('improve-filter-section');
  const dateFilterSection = document.getElementById('date-filter-section');
  const detailsPanel = document.getElementById('details-panel');
  const gapInfoBox = document.getElementById('gap-info-box');
  const gapJosmBox = document.getElementById('gap-josm-box');
  const radiusSliderContainer = document.getElementById('radius-slider-container');
  document.getElementById('export-section').style.display = currentMode === 'gap' ? 'none' : 'block';

  // The gap gradient interpolates from the analysis grid directly and has
  // no blob radius, unlike the POI/Improve leaflet.heat layers.
  radiusSliderContainer.style.display = (currentMode === 'gap') ? 'none' : 'block';

  if (currentMode === 'poi') {
    // Restore POI Mode controls
    totalCountLabel.innerText = t('labelTotalPlaces');
    visibleCountLabel.innerText = t('labelVisiblePlaces');
    searchSection.style.display = 'block';
    filterSection.style.display = 'block';
    improveFilterSection.style.display = 'none';
    dateFilterSection.style.display = 'block';
    gapInfoBox.style.display = 'none';
    gapJosmBox.style.display = 'none';
    const gapFilterBoxPoi = document.getElementById('gap-filter-box');
    if (gapFilterBoxPoi) gapFilterBoxPoi.style.display = 'none';
  } else if (currentMode === 'improve') {
    // Quality Improvement Mode controls
    totalCountLabel.innerText = t('labelTotalImprove');
    visibleCountLabel.innerText = t('labelVisibleImprove');
    searchSection.style.display = 'block';
    filterSection.style.display = 'none';
    improveFilterSection.style.display = 'block';
    dateFilterSection.style.display = 'block';
    gapInfoBox.style.display = 'none';
    gapJosmBox.style.display = 'none';
    const gapFilterBoxImp = document.getElementById('gap-filter-box');
    if (gapFilterBoxImp) gapFilterBoxImp.style.display = 'none';

    // Toggle sub-control visibility based on active improvement filter
    const sizeControls = document.getElementById('size-threshold-controls');
    const qiblaControls = document.getElementById('qibla-threshold-controls');
    if (sizeControls) {
      sizeControls.style.display = (currentImprovementFilter === 'size_too_small' || currentImprovementFilter === 'size_too_large' || currentImprovementFilter === 'all') ? 'block' : 'none';
    }
    if (qiblaControls) {
      qiblaControls.style.display = (currentImprovementFilter === 'qibla_deviation') ? 'block' : 'none';
    }
  } else {
    // Adjust layout for Gap Mode
    totalCountLabel.innerText = t('labelTotalGaps');
    visibleCountLabel.innerText = t('labelVisibleGaps');
    searchSection.style.display = 'none';
    filterSection.style.display = 'none';
    improveFilterSection.style.display = 'none';
    dateFilterSection.style.display = 'none'; // Gap grid cells have no edited_at metadata
    detailsPanel.style.display = 'none'; // Grid gaps do not have individual clickable POI cards
    gapInfoBox.style.display = 'flex';
    gapJosmBox.style.display = 'block';
    const gapFilterBox = document.getElementById('gap-filter-box');
    if (gapFilterBox) gapFilterBox.style.display = 'block';
    updateIdEditorAreaLink();
  }

  filterData();
}

// Calculate and update metrics matching filters and map bounds
export function updateStats() {
  const bounds = map.getBounds();
  let totalCount = 0;
  let visibleCount = 0;

  if (currentMode === 'poi' || currentMode === 'improve') {
    totalCount = filteredPlaces.length;
    filteredPlaces.forEach(f => {
      const coords = f.geometry.coordinates;
      const lat = coords[1];
      const lon = coords[0];
      if (bounds.contains([lat, lon])) {
        visibleCount++;
      }
    });
  } else {
    totalCount = filteredGaps.length;
    filteredGaps.forEach(c => {
      if (bounds.contains([c.lat, c.lon])) {
        visibleCount++;
      }
    });
  }

  document.getElementById('total-count').innerText = fmtNum(totalCount);
    const sbVis = document.getElementById('sb-visible-count');
  if (sbVis) {
    sbVis.textContent = `${fmtNum(visibleCount)} ${currentLang === 'ar' ? 'في العرض' : 'in view'}`;
  }
  document.getElementById('visible-count').innerText = fmtNum(visibleCount);
}

// Combines search query and religion category filters (POI mode only)
// Rebuilds filteredPlaces and the map layers for the current mode (the single
// entry point for any change to filters, thresholds or mode).
export function filterData() {
  if (currentMode === 'gap') {
    if (currentGapUrgencyFilter === 'high_urgency') {
      filteredGaps = allGaps.filter(c => (c.urgency_score || 0) >= 50);
    } else {
      filteredGaps = [...allGaps];
    }
    updateMapLayers();
    updateStats();
    updateReviewNavUI();
    updatePermalinkSoon();
    return;
  }

  // Normalized so diacritics, alef/taa-marbuta variants and جامع/مسجد don't
  // matter ("الجامع الكبير" finds "المسجد الكبير").
  const searchInput = ArabicText.normalize(currentSearchQuery, true);

  filteredPlaces = allPlaces.filter(f => {
    const props = f.properties;

    // 1. Check search box keyword
    let matchesSearch = true;
    if (searchInput) {
      if (props._searchKey === undefined) {
        props._searchKey = ArabicText.normalize(
          [props.name, props.name_en, props.addr_city].filter(Boolean).join(' '), true
        ) + ' ' + props.osm_id + (props.poi_node_id ? ' ' + props.poi_node_id : '');
      }
      matchesSearch = props._searchKey.includes(searchInput);
    }

    // 2. Check last-modified date range
    let matchesDate = true;
    if (currentDateFrom !== null && currentDateTo !== null) {
      const day = dayIndex(props.edited_at);
      matchesDate = day >= currentDateFrom && day <= currentDateTo;
    }

    // 3. Mode-specific filters
    if (currentMode === 'poi') {
      let matchesReligion = true;
      if (currentReligionFilter !== 'all') {
        const isMusalla = props.place_of_worship === 'musalla';
        if (currentReligionFilter === 'musalla') {
          matchesReligion = isMusalla;
        } else if (currentReligionFilter === 'muslim') {
          matchesReligion = props.religion === 'muslim' && !isMusalla;
        } else if (currentReligionFilter === 'other') {
          matchesReligion = !(props.religion === 'muslim' && !isMusalla) && !isMusalla;
        }
      }
      return matchesReligion && matchesSearch && matchesDate;
    } else if (currentMode === 'improve') {
      const issues = getIssues(props);
      if (issues.length === 0) return false;
      if (isHiddenByReview(props)) return false;

      let matchesImprovement = false;
      if (currentImprovementFilter === 'all') {
        matchesImprovement = true;
      } else {
        matchesImprovement = issues.some(issue => issue.id === currentImprovementFilter);
      }
      return matchesImprovement && matchesSearch && matchesDate;
    }

    return false;
  });

  // Sort filtered places if Qibla Deviation filter is active
  if (currentMode === 'improve' && currentImprovementFilter === 'qibla_deviation') {
    if (currentQiblaSort === 'least_accurate') {
      filteredPlaces.sort((a, b) => ((b.properties.ml_anomaly?.qibla_dev) || 0) - ((a.properties.ml_anomaly?.qibla_dev) || 0));
    } else if (currentQiblaSort === 'most_accurate') {
      filteredPlaces.sort((a, b) => ((a.properties.ml_anomaly?.qibla_dev) || 0) - ((b.properties.ml_anomaly?.qibla_dev) || 0));
    }
  }

  updateMapLayers();
  updateStats();
  rebuildReviewQueue();
  updatePermalinkSoon();
}

// Number of checks per category tab, derived from the issue buttons
// themselves so adding a check never leaves a stale hard-coded count.
export function updateCategoryTabCounts() {
  const improveItems = [...document.querySelectorAll('#improve-filters .improve-item')];
  document.querySelectorAll('.improve-category-tabs .category-tab').forEach(tab => {
    const category = tab.getAttribute('data-category');
    const n = category === 'all'
      ? improveItems.length
      : improveItems.filter(item => item.getAttribute('data-category') === category).length;
    const countEl = document.getElementById(`cat-count-${category}`);
    if (countEl) countEl.textContent = fmtNum(n);
  });
}

// Re-renders everything built in JavaScript after a language switch; static
// text is swapped by setLanguage() itself.
export function refreshLanguageDependentUI() {
  const topbarLangBtn = document.getElementById('topbar-btn-lang');
  if (topbarLangBtn) {
    topbarLangBtn.lang = currentLang === 'ar' ? 'en' : 'ar';
    topbarLangBtn.textContent = currentLang === 'ar' ? 'EN' : 'عربي';
  }

  updateCategoryTabCounts();
  renderDataUpdatedLabel();
  updateUserWidgetUI();
  updateCartoBadgeStatus();
  if (!allPlaces.length) return; // data not loaded yet
  document.getElementById('date-from-val').innerText = formatDay(currentDateFrom);
  document.getElementById('date-to-val').innerText = formatDay(currentDateTo);
  updateImprovementIssueCounts();
  updateDashboardUI();
  if (selectedPlace) showDetails(selectedPlace.properties, selectedPlace.lat, selectedPlace.lon);
  if (suggestionsAllFeatures.length) {
    updateSuggestionsCounts();
  }
}

// Wire up events for buttons, chips, search inputs, and range sliders
export function setupEventListeners() {
  // 1. Dashboard Mode Selector
  document.getElementById('mode-poi').addEventListener('click', (e) => {
    document.getElementById('mode-gap').classList.remove('active');
    document.getElementById('mode-improve').classList.remove('active');
    e.target.classList.add('active');
    currentMode = 'poi';
    storeSetMode('poi');
    updateDashboardUI();
  });

  document.getElementById('mode-gap').addEventListener('click', (e) => {
    document.getElementById('mode-poi').classList.remove('active');
    document.getElementById('mode-improve').classList.remove('active');
    e.target.classList.add('active');
    currentMode = 'gap';
    storeSetMode('gap');
    updateDashboardUI();
  });

  document.getElementById('mode-improve').addEventListener('click', (e) => {
    document.getElementById('mode-poi').classList.remove('active');
    document.getElementById('mode-gap').classList.remove('active');
    e.target.classList.add('active');
    currentMode = 'improve';
    storeSetMode('improve');
    updateImprovementIssueCounts();
    updateDashboardUI();
  });

  // Gap Mode: open the currently viewed area in JOSM to survey/add a mosque
  document.getElementById('btn-open-area-josm').addEventListener('click', () => {
    openAreaInJOSM();
  });

  // Gap Mode: open the currently viewed area in iD Editor
  const btnOpenAreaId = document.getElementById('btn-open-area-id');
  if (btnOpenAreaId) {
    btnOpenAreaId.addEventListener('click', () => {
      updateIdEditorAreaLink();
    });
  }

  // Gap Mode: directly add a mosque node in the current view
  const btnOpenAreaDirect = document.getElementById('btn-open-area-direct');
  if (btnOpenAreaDirect) {
    btnOpenAreaDirect.addEventListener('click', () => {
      if (!map) return;
      const center = map.getCenter();
      openAddMosqueComposer(center.lat, center.lng);
    });
  }

  // Basemap Chips Selector
  const basemapChips = document.querySelectorAll('#basemap-filters .chip');
  basemapChips.forEach(chip => {
    chip.addEventListener('click', (e) => {
      basemapChips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      
      const selectedBasemap = chip.getAttribute('data-basemap');
      setBasemap(selectedBasemap);
    });
  });

  // Wire CARTO Basemap Key modal & status
  setupCartoModalEvents();
  updateCartoBadgeStatus();

  // 2. Religion Chips Selector (POI Mode Only)
  const chips = document.querySelectorAll('#religion-filters .chip');
  chips.forEach(chip => {
    chip.addEventListener('click', (e) => {
      chips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      
      currentReligionFilter = chip.getAttribute('data-religion');
      filterData();
    });
  });

  // Gap Urgency Filter Chips Selector
  const gapUrgencyChips = document.querySelectorAll('#gap-urgency-filters .chip');
  gapUrgencyChips.forEach(chip => {
    chip.addEventListener('click', () => {
      gapUrgencyChips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      currentGapUrgencyFilter = chip.getAttribute('data-gap-urgency');
      filterData();
    });
  });

  // Quality Improvement Filter Buttons Selector (Hero card + List Items)
  const allImproveButtons = document.querySelectorAll('[data-improve]');
  allImproveButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      allImproveButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      
      currentImprovementFilter = btn.getAttribute('data-improve');
      filterData();

      // Toggle sub-control visibility based on active improvement filter
      const sizeControls = document.getElementById('size-threshold-controls');
      const qiblaControls = document.getElementById('qibla-threshold-controls');
      if (sizeControls) {
        sizeControls.style.display = (currentImprovementFilter === 'size_too_small' || currentImprovementFilter === 'size_too_large' || currentImprovementFilter === 'all') ? 'block' : 'none';
      }
      if (qiblaControls) {
        qiblaControls.style.display = (currentImprovementFilter === 'qibla_deviation') ? 'block' : 'none';
      }
    });
  });

  // Category Tabs filtering for Quality Issues
  const categoryTabs = document.querySelectorAll('.improve-category-tabs .category-tab');
  const improveItems = document.querySelectorAll('#improve-filters .improve-item');

  updateCategoryTabCounts();

  categoryTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      categoryTabs.forEach(t => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');

      const category = tab.getAttribute('data-category');
      improveItems.forEach(item => {
        if (category === 'all' || item.getAttribute('data-category') === category) {
          item.style.display = 'flex';
        } else {
          item.style.display = 'none';
        }
      });
    });
  });

  // Reset Improvement Filter Button (in header)
  const resetImproveBtn = document.getElementById('btn-reset-improve-filter');
  if (resetImproveBtn) {
    resetImproveBtn.addEventListener('click', () => {
      const heroBtn = document.getElementById('btn-improve-all');
      if (heroBtn) heroBtn.click();
      const allTab = document.querySelector('.improve-category-tabs .category-tab[data-category="all"]');
      if (allTab) allTab.click();
    });
  }

  // Size Threshold Inputs (Improvement Mode Only) — user-adjustable too_small/too_large cutoffs
  const sizeMinInput = document.getElementById('size-min-input');
  const sizeMaxInput = document.getElementById('size-max-input');
  const resetSizeBtn = document.getElementById('btn-reset-size-thresholds');
  const debouncedSizeFilter = debounce(filterData, 250);

  function applySizeThresholdsFromInputs() {
    const minVal = parseFloat(sizeMinInput.value);
    const maxVal = parseFloat(sizeMaxInput.value);
    const validMin = !isNaN(minVal) && minVal >= 0;
    const validMax = !isNaN(maxVal) && maxVal >= 0;

    sizeMinInput.classList.toggle('invalid', !validMin);
    sizeMaxInput.classList.toggle('invalid', !validMax);

    if (validMin) currentSizeMinM2 = minVal;
    if (validMax) currentSizeMaxM2 = maxVal;
    invalidateIssues();

    updateImprovementIssueCounts();
    debouncedSizeFilter();
  }

  sizeMinInput.addEventListener('input', applySizeThresholdsFromInputs);
  sizeMaxInput.addEventListener('input', applySizeThresholdsFromInputs);

  resetSizeBtn.addEventListener('click', () => {
    sizeMinInput.value = SIZE_MIN_AREA_DEFAULT;
    sizeMaxInput.value = SIZE_MAX_AREA_DEFAULT;
    sizeMinInput.classList.remove('invalid');
    sizeMaxInput.classList.remove('invalid');
    currentSizeMinM2 = SIZE_MIN_AREA_DEFAULT;
    currentSizeMaxM2 = SIZE_MAX_AREA_DEFAULT;
    invalidateIssues();
    updateImprovementIssueCounts();
    filterData();
  });

  // Qibla Deviation Controls (Improvement Mode Only)
  const qiblaSlider = document.getElementById('qibla-dev-slider');
  const qiblaInput = document.getElementById('qibla-dev-input');
  const qiblaResetBtn = document.getElementById('btn-reset-qibla-threshold');
  const qiblaSortSelect = document.getElementById('qibla-sort-select');
  const debouncedQiblaFilter = debounce(filterData, 200);

  function applyQiblaThreshold(val) {
    const num = parseFloat(val);
    if (!isNaN(num) && num >= 1 && num <= 45) {
      currentQiblaDevThreshold = num;
      invalidateIssues();
      if (qiblaSlider) qiblaSlider.value = num;
      if (qiblaInput) qiblaInput.value = num;
      const label = document.getElementById('qibla-threshold-label');
      if (label) label.textContent = `≥ ${num}°`;
      updateImprovementIssueCounts();
      debouncedQiblaFilter();
    }
  }

  if (qiblaSlider) {
    qiblaSlider.addEventListener('input', (e) => applyQiblaThreshold(e.target.value));
  }
  if (qiblaInput) {
    qiblaInput.addEventListener('input', (e) => applyQiblaThreshold(e.target.value));
  }
  if (qiblaResetBtn) {
    qiblaResetBtn.addEventListener('click', () => {
      applyQiblaThreshold(QIBLA_DEV_DEFAULT);
    });
  }
  if (qiblaSortSelect) {
    qiblaSortSelect.addEventListener('change', (e) => {
      currentQiblaSort = e.target.value;
      filterData();
    });
  }

  // Review queue, marks and exports (js/review.js, js/exporters.js)
  document.getElementById('btn-review-prev').addEventListener('click', () => navigateReview(-1));
  document.getElementById('btn-review-next').addEventListener('click', () => navigateReview(1));
  document.getElementById('btn-review-fixed').addEventListener('click', () => markCurrentPlace('fixed'));
  document.getElementById('btn-review-skip').addEventListener('click', () => markCurrentPlace('skipped'));
  document.getElementById('btn-review-unmark').addEventListener('click', clearCurrentMark);
  document.getElementById('hide-reviewed-toggle').addEventListener('change', (e) => {
    setHideReviewedPlaces(e.target.checked);
    updateImprovementIssueCounts();
    filterData();
  });
  document.getElementById('viewport-counts-toggle').addEventListener('change', (e) => {
    viewportCountsOnly = e.target.checked;
    updateImprovementIssueCounts();
  });
  document.getElementById('btn-export-csv').addEventListener('click', async () => {
    const { Exporters } = await import('./exporters.js');
    Exporters.exportCsv();
  });
  document.getElementById('btn-export-maproulette').addEventListener('click', async () => {
    const { Exporters } = await import('./exporters.js');
    Exporters.exportMapRoulette();
  });
  document.getElementById('btn-export-josm').addEventListener('click', async () => {
    const { Exporters } = await import('./exporters.js');
    Exporters.loadVisibleInJosm();
  });
  document.getElementById('btn-export-overpass').addEventListener('click', async () => {
    const { Exporters } = await import('./exporters.js');
    Exporters.openOverpassTurbo();
  });

  const shortcutsOverlay = document.getElementById('shortcuts-overlay');
  document.getElementById('btn-shortcuts').addEventListener('click', () => openModal(shortcutsOverlay));
  document.getElementById('btn-close-shortcuts').addEventListener('click', () => closeModal(shortcutsOverlay));
  shortcutsOverlay.addEventListener('click', (e) => {
    if (e.target === shortcutsOverlay) closeModal(shortcutsOverlay);
  });

  // 3. Search Box keypress (POI Mode Only)
  // filterData() rebuilds every marker, so debounce to avoid per-keystroke lag on large datasets.
  const searchBox = document.getElementById('search-input');
  const debouncedFilter = debounce(() => {
    filterData();
    if (suggestionsLayer) {
      applySuggestionsFilter();
    }
  }, 250);
  searchBox.addEventListener('input', (e) => {
    currentSearchQuery = e.target.value;
    debouncedFilter();
  });

  // 4. Last-Modified Date Range Sliders (POI Mode Only)
  // filterData() rebuilds every marker, so debounce like the search box.
  const dateFromSlider = document.getElementById('slider-date-from');
  const dateToSlider = document.getElementById('slider-date-to');
  const dateFromVal = document.getElementById('date-from-val');
  const dateToVal = document.getElementById('date-to-val');
  const debouncedDateFilter = debounce(filterData, 250);

  dateFromSlider.addEventListener('input', (e) => {
    let val = parseInt(e.target.value, 10);
    if (val > currentDateTo) {
      val = currentDateTo;
      e.target.value = val;
    }
    currentDateFrom = val;
    dateFromVal.innerText = formatDay(val);
    debouncedDateFilter();
  });

  dateToSlider.addEventListener('input', (e) => {
    let val = parseInt(e.target.value, 10);
    if (val < currentDateFrom) {
      val = currentDateFrom;
      e.target.value = val;
    }
    currentDateTo = val;
    dateToVal.innerText = formatDay(val);
    debouncedDateFilter();
  });

  // 5. Heatmap Radius Control (POI/Improve modes only - the gap gradient
  // interpolates from the real analysis grid and has no blob radius)
  const radiusSlider = document.getElementById('slider-radius');
  const radiusVal = document.getElementById('radius-val');
  radiusSlider.addEventListener('input', (e) => {
    const val = e.target.value;
    radiusVal.innerText = `${val}px`;
    if (heatmapLayer && (currentMode === 'poi' || currentMode === 'improve')) {
      heatmapLayer.setOptions({ radius: parseInt(val, 10) });
    }
  });

  // 6. Heatmap Blur / Smoothing Control
  const blurSlider = document.getElementById('slider-blur');
  const blurVal = document.getElementById('blur-val');
  const debouncedGapRebuild = debounce(updateMapLayers, 120);
  blurSlider.addEventListener('input', (e) => {
    const val = e.target.value;
    blurVal.innerText = `${val}px`;
    if (currentMode === 'poi' || currentMode === 'improve') {
      if (heatmapLayer) heatmapLayer.setOptions({ blur: parseInt(val, 10) });
    } else {
      // Gap mode: rebuild the smoothed grid lookup at the new radius.
      debouncedGapRebuild();
    }
  });

  // 7. Qibla Compass Manual Toggle Control
  const compassToggle = document.getElementById('qibla-compass-toggle');
  const compassEl = document.getElementById('qibla-compass');
  if (compassToggle && compassEl) {
    compassToggle.addEventListener('change', (e) => {
      if (e.target.checked) {
        compassEl.classList.remove('hidden');
        updateQiblaCompass();
      } else {
        compassEl.classList.add('hidden');
      }
    });
  }

  // 7b. Add OSM Note Mode Toggle + Composer
  const addNoteToggle = document.getElementById('add-note-mode-toggle');
  if (addNoteToggle) {
    addNoteToggle.addEventListener('change', (e) => {
      setAddNoteMode(e.target.checked);
    });
  }

  const noteSubmitBtn = document.getElementById('btn-submit-note');
  if (noteSubmitBtn) {
    noteSubmitBtn.addEventListener('click', submitPendingOsmNote);
  }

  const noteCancelBtn = document.getElementById('btn-cancel-note');
  if (noteCancelBtn) {
    noteCancelBtn.addEventListener('click', closeNoteComposer);
  }

  document.querySelectorAll('#note-preset-chips .chip').forEach(chip => {
    chip.addEventListener('click', () => {
      setActiveNotePreset(chip.getAttribute('data-preset'));
    });
  });

  // 7c. Direct Add Mosque as OSM Node Mode + Composer
  const addMosqueToggle = document.getElementById('add-mosque-mode-toggle');
  if (addMosqueToggle) {
    addMosqueToggle.addEventListener('change', (e) => {
      setAddMosqueMode(e.target.checked);
    });
  }

  const submitMosqueBtn = document.getElementById('btn-submit-add-mosque');
  if (submitMosqueBtn) {
    submitMosqueBtn.addEventListener('click', submitPendingMosqueNode);
  }

  const cancelMosqueBtn = document.getElementById('btn-cancel-add-mosque');
  if (cancelMosqueBtn) {
    cancelMosqueBtn.addEventListener('click', closeAddMosqueComposer);
  }

  // Prefix chips for Arabic name
  document.querySelectorAll('#mosque-prefix-chips .prefix-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const prefix = chip.getAttribute('data-prefix');
      const nameInput = document.getElementById('add-mosque-name-ar');
      if (nameInput) {
        const val = nameInput.value.trim();
        if (!val.startsWith('جامع') && !val.startsWith('مسجد') && !val.startsWith('مصلى')) {
          nameInput.value = val ? `${prefix} ${val}` : `${prefix} `;
        } else {
          nameInput.value = val.replace(/^(جامع|مسجد|مصلى)\s*/, `${prefix} `);
        }
        nameInput.focus();
        nameInput.dispatchEvent(new Event('input'));
      }
    });
  });

  // Smart suggestion button for English name
  const suggestEnBtn = document.getElementById('btn-suggest-mosque-en');
  if (suggestEnBtn) {
    suggestEnBtn.addEventListener('click', () => {
      const nameAr = (document.getElementById('add-mosque-name-ar')?.value || '').trim();
      const nameEnInput = document.getElementById('add-mosque-name-en');
      if (nameAr && nameEnInput) {
        const suggested = ArabicText.suggestEnglishName(nameAr);
        if (suggested) {
          nameEnInput.value = suggested;
          nameEnInput.dispatchEvent(new Event('input'));
        }
      }
    });
  }

  // Auto-sync changeset comment with Arabic name as user types
  const nameArInput = document.getElementById('add-mosque-name-ar');
  if (nameArInput) {
    nameArInput.addEventListener('input', () => {
      const commentInput = document.getElementById('add-mosque-comment');
      if (commentInput && (!commentInput.value || commentInput.dataset.touched !== 'true')) {
        const val = nameArInput.value.trim();
        commentInput.value = `Add mosque${val ? ': ' + val : ''} via #sa-worship-map`;
      }
    });
  }
  const commentInput = document.getElementById('add-mosque-comment');
  if (commentInput) {
    commentInput.addEventListener('input', () => {
      commentInput.dataset.touched = 'true';
    });
  }

  const mosqueOverlay = document.getElementById('add-mosque-overlay');
  if (mosqueOverlay) {
    mosqueOverlay.addEventListener('click', (e) => {
      if (e.target === mosqueOverlay) {
        closeAddMosqueComposer();
      }
    });
    // The preset field labels come from JavaScript, not the static HTML
    // translations: re-render them in the new language, keeping the values.
    onLanguageChange(() => {
      if (!mosqueOverlay.classList.contains('hidden')) renderAddMosqueFields(readFieldValues(mosqueOverlay));
    });
  }

  // 8. OSM OAuth 2.0 Auth Controls
  const loginBtn = document.getElementById('btn-osm-login');
  if (loginBtn) {
    loginBtn.addEventListener('click', redirectToOSM);
  }
  
  const logoutBtn = document.getElementById('btn-osm-logout');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', () => {
      const token = localStorage.getItem('osm_access_token');
      if (token) {
        OsmApi.logout();
      } else {
        const authOverlay = document.getElementById('osm-auth-overlay');
        if (authOverlay) {
          openModal(authOverlay);
        }
      }
    });
  }

  // Modal close handlers (close button, backdrop, Escape, guest notice link)
  const closeAuthModal = () => {
    closeModal('osm-auth-overlay');
  };

  const closeAuthBtn = document.getElementById('btn-close-auth-modal');
  if (closeAuthBtn) {
    closeAuthBtn.addEventListener('click', closeAuthModal);
  }

  const authOverlay = document.getElementById('osm-auth-overlay');
  if (authOverlay) {
    authOverlay.addEventListener('click', (e) => {
      if (e.target === authOverlay) {
        closeAuthModal();
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAuthModal();
      closeAddMosqueComposer();
      closeNoteComposer();
      closeModal('shortcuts-overlay');
    }
  });

  const guestLoginLink = document.getElementById('link-guest-login');
  if (guestLoginLink) {
    guestLoginLink.addEventListener('click', (e) => {
      e.preventDefault();
      openModal('osm-auth-overlay');
    });
  }

  // Handle skip/guest mode login button in modal
  const skipBtn = document.getElementById('btn-osm-skip');
  if (skipBtn) {
    skipBtn.addEventListener('click', () => {
      isOsmAnonymized = true;
      closeAuthModal();
      
      // Initialize dashboard if not yet loaded
      if (allPlaces.length === 0 && pendingPoiData && pendingGapData && pendingBoundaryData) {
        initializeDashboard(pendingPoiData, pendingGapData, pendingBoundaryData, pendingSizeData, pendingAnomalyData);
      }
    });
  }

  // Handle Redirect URI copy button
  const copyUriBtn = document.getElementById('btn-copy-redirect-uri');
  if (copyUriBtn) {
    copyUriBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(OsmApi.redirectUri()).then(() => {
        // Find text label and swap momentarily
        const btnText = copyUriBtn.querySelector('span');
        const originalText = btnText.innerText;
        btnText.innerText = t('copied');
        showToast(t('redirectCopied'));
        setTimeout(() => {
          btnText.innerText = originalText;
        }, 2000);
      }).catch(err => {
        console.error('Failed to copy Redirect URI:', err);
        showToast(t('redirectCopyFailed'), 'error');
      });
    });
  }

  // Handle Auth Card Tab Switching
  const tabBtns = document.querySelectorAll('.auth-tab-btn');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      // Remove active class from all buttons
      tabBtns.forEach(b => b.classList.remove('active'));
      // Add active class to clicked button
      btn.classList.add('active');
      
      // Hide all tab contents
      const tabContents = document.querySelectorAll('.tab-content');
      tabContents.forEach(content => content.classList.add('hidden'));
      
      // Show targeted tab content
      const targetId = btn.getAttribute('data-target');
      const targetContent = document.getElementById(targetId);
      if (targetContent) {
        targetContent.classList.remove('hidden');
      }
    });
  });

  // Pre-fill fields if saved
  const envSelect = document.getElementById('osm-environment');
  if (envSelect) {
    envSelect.value = OsmApi.environment();
  }

  const clientIdInput = document.getElementById('osm-client-id');
  // Only a custom client ID is shown; empty means the built-in one.
  if (clientIdInput) {
    const custom = (localStorage.getItem('osm_oauth_client_id') || '').trim();
    if (custom === 'FLWYiombLxXfIjsnoG25hqP5fMQZJD52WdME2gn0b60' || custom === '66V3GYmV7X9ZP9zIimXwk1Pi-R2YWBLz2peCFLjcImE') {
      localStorage.removeItem('osm_oauth_client_id');
      clientIdInput.value = '';
    } else {
      clientIdInput.value = custom;
    }
  }

  const redirectUriDisplay = document.getElementById('osm-redirect-uri-display');
  if (redirectUriDisplay) {
    if (window.location.protocol === 'http:') {
      redirectUriDisplay.innerHTML = `${escapeHtml(OsmApi.redirectUri())} <span style="color:#ffb03a; font-size:11px; display:block; margin-top:3px;">⚠️ يتطلب OpenStreetMap بروتوكول HTTPS. شغّل: npm run dev</span>`;
    } else {
      redirectUriDisplay.innerText = OsmApi.redirectUri();
    }
  }

  setupAccountPrivacyModal();
  setupFieldMode();

  // 7a. Suggested Additions (Wikidata mosques missing in OSM) Toggle & Chips
  // The section is hidden in the HTML and only revealed for allowlisted OSM users.
  const suggestionsSection = document.getElementById('suggestions-section');
  checkSuggestionsAccess().then(ok => {
    if (ok && suggestionsSection) suggestionsSection.style.display = '';
    // Satellite AI candidates share the suggestions audience (ai_detections.js).
    if (ok) setupAiDetections({ map, showSatelliteAt });
  });

  const suggestionsToggle = document.getElementById('suggestions-toggle');
  if (suggestionsToggle) {
    suggestionsToggle.addEventListener('change', (e) => {
      setSuggestionsVisible(e.target.checked);
    });
  }

  const sugFilterChips = document.querySelectorAll('#suggestions-filter-chips .chip');
  sugFilterChips.forEach(chip => {
    chip.addEventListener('click', (e) => {
      sugFilterChips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      currentSuggestionFilter = chip.getAttribute('data-sug-filter') || 'all';
      applySuggestionsFilter();
    });
  });
}

// ==========================================
// OpenStreetMap Notes (create + view nearby)
// ==========================================

// Enables/disables click-to-place Add Note mode: toggles the map cursor and
// (re)loads existing nearby notes so users can see what's already reported
// before filing a duplicate.
export function setAddNoteMode(enabled) {
  addNoteMode = enabled;
  const mapEl = document.getElementById('map');
  if (mapEl) mapEl.classList.toggle('note-mode-active', enabled);

  if (enabled) {
    loadNearbyNotes();
  } else if (noteMarkersLayer) {
    noteMarkersLayer.clearLayers();
  }
}

export function handleMapClickForNotes(e) {
  if (!addNoteMode) return;
  openNoteComposer(e.latlng.lat, e.latlng.lng);
}

// Switches which preset's field group is shown in the composer and updates
// the chip selector's active state to match.
export function setActiveNotePreset(preset) {
  activeNotePreset = preset;

  document.querySelectorAll('#note-preset-chips .chip').forEach(chip => {
    chip.classList.toggle('active', chip.getAttribute('data-preset') === preset);
  });

  const groups = {
    freetext: document.getElementById('note-preset-freetext'),
    worship: document.getElementById('note-preset-worship'),
    fixme: document.getElementById('note-preset-fixme'),
    gone: document.getElementById('note-preset-gone')
  };
  Object.entries(groups).forEach(([key, el]) => {
    if (el) el.classList.toggle('hidden', key !== preset);
  });
}

// Opens the note composer overlay pre-filled with the given coordinates.
// Used both by map-click placement (Add Note mode) and the "report an issue
// here" shortcut on a POI's detail panel.
export function openNoteComposer(lat, lon) {
  const overlay = document.getElementById('note-composer-overlay');
  const coordsEl = document.getElementById('note-composer-coords');
  const attributionEl = document.getElementById('note-composer-attribution');
  const textInput = document.getElementById('note-text-input');
  if (!overlay || !textInput) return;

  pendingNoteLatLng = { lat, lon };
  coordsEl.innerText = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

  // Reset every preset's fields and revert to free text each time the
  // composer opens, so leftover input from a previous note isn't resubmitted.
  textInput.value = '';
  document.getElementById('note-worship-name').value = '';
  document.getElementById('note-worship-religion').value = '';
  document.getElementById('note-fixme-text').value = '';
  document.getElementById('note-gone-name').value = '';
  document.getElementById('note-gone-types').value = '';
  setActiveNotePreset('freetext');

  const token = localStorage.getItem('osm_access_token');
  const displayName = localStorage.getItem('osm_user_display_name');
  attributionEl.innerText = (token && displayName)
    ? t('notePostedAs', { name: displayName })
    : t('notePostedAnon');

  openModal(overlay);
  textInput.focus();
}

export function closeNoteComposer() {
  const overlay = document.getElementById('note-composer-overlay');
  if (overlay) closeModal(overlay);
  pendingNoteLatLng = null;
}

// Assembles the final note body for whichever preset is active (or the free
// text box), then appends the site's signature footer to every submission -
// preset or free text alike - the same convention StreetComplete/MAPS.ME use.
// Returns null (after showing a toast) if a required field for the active
// preset is missing.
export function buildNoteText() {
  let body = '';

  if (activeNotePreset === 'worship') {
    const name = document.getElementById('note-worship-name').value.trim();
    const religion = document.getElementById('note-worship-religion').value.trim();
    const lines = [t('noteWorshipBody')];
    if (name) lines.push(t('noteNameLine', { v: name }));
    if (religion) lines.push(t('noteReligionLine', { v: religion }));
    body = lines.join('\n');
  } else if (activeNotePreset === 'fixme') {
    const fixme = document.getElementById('note-fixme-text').value.trim();
    if (!fixme) {
      showToast(t('noteFixmeRequired'), 'error');
      return null;
    }
    body = `fixme: ${fixme}`;
  } else if (activeNotePreset === 'gone') {
    const poiName = document.getElementById('note-gone-name').value.trim();
    const poiTypes = document.getElementById('note-gone-types').value.trim();
    if (!poiName) {
      showToast(t('noteGoneNameRequired'), 'error');
      return null;
    }
    const lines = [
      t('noteGoneBody'),
      `POI name: ${poiName}`
    ];
    if (poiTypes) lines.push(`POI types: ${poiTypes}`);
    lines.push(`OSM data version: ${new Date().toISOString()}`);
    body = lines.join('\n');
  } else {
    const textInput = document.getElementById('note-text-input');
    body = textInput ? textInput.value.trim() : '';
    if (!body) {
      showToast(t('noteTextRequired'), 'error');
      return null;
    }
  }

  return `${body}\n\n${NOTE_SIGNATURE}`;
}

// Submits the pending note to the OSM Notes API. Anonymous submission needs
// no Authorization header at all (OSM Notes natively support anonymous
// reporters); an attributed note is only attempted if the stored token's
// granted scope actually includes write_notes, since tokens issued before
// this feature existed won't have it.
export async function submitPendingOsmNote() {
  if (!pendingNoteLatLng) return;

  const text = buildNoteText();
  if (!text) return;

  const { lat, lon } = pendingNoteLatLng;
  const submitBtn = document.getElementById('btn-submit-note');
  if (submitBtn) submitBtn.disabled = true;

  try {
    const token = localStorage.getItem('osm_access_token');
    const grantedScope = localStorage.getItem('osm_granted_scope') || '';
    const headers = {};
    if (token && grantedScope.split(' ').includes('write_notes')) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const url = `${OsmApi.urls().api}/api/0.6/notes.json?lat=${lat}&lon=${lon}&text=${encodeURIComponent(text)}`;
    const response = await fetch(url, { method: 'POST', headers });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `HTTP ${response.status}`);
    }

    const noteFeature = await response.json();
    renderNoteMarker(noteFeature);

    const noteId = noteFeature.properties ? noteFeature.properties.id : undefined;
    trackEvent('Note created', { signedIn: Boolean(headers['Authorization']) });
    showToast(t('noteSent'), 'success', {
      link: { href: `https://www.openstreetmap.org/note/${encodeURIComponent(noteId)}`, text: t('noteView') }
    });
    closeNoteComposer();
  } catch (err) {
    console.error('Failed to submit OSM note:', err);
    showToast(t('noteFailed', { msg: err.message }), 'error');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

// Renders a single note (GeoJSON Feature from the notes API) as a read-only
// marker with a popup showing its first comment and a link to the note on OSM.
export function renderNoteMarker(noteFeature) {
  if (!noteMarkersLayer || !noteFeature || !noteFeature.geometry) return;

  const [lon, lat] = noteFeature.geometry.coordinates;
  const props = noteFeature.properties || {};
  const isClosed = props.status === 'closed';
  const commentText = (props.comments && props.comments.length) ? props.comments[0].text : '';

  const noteUrl = `https://www.openstreetmap.org/note/${props.id}`;
  const marker = kit.createNoteMarker({
    lat, lon,
    closed: isClosed,
    popupHtml: `
    <div style="font-family: var(--font-body); text-align: start; padding: 2px; max-width: 220px;">
      <p style="margin: 0 0 6px 0; font-size: 12px; color: #e2e8f0; white-space: pre-wrap;">${escapeHtml(commentText)}</p>
      <a href="${noteUrl}" target="_blank" rel="noopener noreferrer" style="font-size: 11px;">${t('noteOpenOnOsm')}</a>
    </div>
  `
  });

  noteMarkersLayer.addLayer(marker);
}

// Fetches open (and recently-closed) notes within the current map view while
// Add Note mode is active, so users can see what's already reported instead
// of filing duplicates.
export async function loadNearbyNotes() {
  if (!addNoteMode || !map || !noteMarkersLayer) return;

  const bounds = map.getBounds();
  const bbox = `${bounds.getWest()},${bounds.getSouth()},${bounds.getEast()},${bounds.getNorth()}`;

  try {
    const response = await fetch(`${OsmApi.urls().api}/api/0.6/notes.json?bbox=${bbox}&limit=100&closed=7`);
    if (!response.ok) return;

    const data = await response.json();
    noteMarkersLayer.clearLayers();
    (data.features || []).forEach(renderNoteMarker);
  } catch (err) {
    console.error('Failed to load nearby OSM notes:', err);
  }
}

// ==========================================
// OpenStreetMap login (flow in js/osm_api.js)
// ==========================================

// Saves the advanced settings from the login dialog, then starts the PKCE flow.
export function redirectToOSM() {
  const envSelect = document.getElementById('osm-environment');
  if (envSelect) localStorage.setItem('osm_oauth_environment', envSelect.value);
  const clientId = document.getElementById('osm-client-id').value.trim();
  if (clientId) {
    localStorage.setItem('osm_oauth_client_id', clientId);
  } else {
    localStorage.removeItem('osm_oauth_client_id');
  }
  OsmApi.startLogin().then(started => {
    if (!started) document.querySelector('#osm-auth-overlay .auth-advanced')?.setAttribute('open', '');
  });
}

export function setupFieldMode() {
  const btn = document.getElementById('topbar-btn-field');
  const overlay = document.getElementById('field-surveyor-overlay');
  const closeBtn = document.getElementById('btn-close-field-surveyor');
  const contentEl = document.getElementById('field-surveyor-content');

  if (btn) {
    btn.addEventListener('click', () => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        showToast(currentLang === 'ar' ? 'خاصية تحديد الموقع غير مدعومة في متصفحك.' : 'Geolocation is not supported in your browser.');
        return;
      }
      showToast(currentLang === 'ar' ? 'جارٍ تحديد موقعك الحالي للمسح الميداني...' : 'Acquiring your location for field survey...');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude } = pos.coords;
          if (map && typeof map.setView === 'function') {
            map.setView([latitude, longitude], 17);
          }
          const nearby = findNearbyPlaces(allPlaces, latitude, longitude, 500);
          renderFieldSurveyorUI(contentEl, latitude, longitude, nearby);
          openModal(overlay);
        },
        (err) => {
          console.warn('Geolocation error:', err);
          showToast(currentLang === 'ar' ? 'يرجى السماح بصلاحية الموقع لعرض المساجد القريبة منك.' : 'Please allow location permission to view nearby mosques.');
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
      );
    });
  }

  if (closeBtn && overlay) {
    closeBtn.addEventListener('click', () => closeModal(overlay));
  }
  if (overlay) {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal(overlay);
    });
  }
}

export function setupAccountPrivacyModal() {
  const settingsBtn = document.getElementById('btn-user-settings');
  const modal = document.getElementById('account-privacy-dialog');
  const closeBtn = document.getElementById('btn-close-privacy-dialog');
  const optInChk = document.getElementById('chk-leaderboard-opt-in');
  const exportBtn = document.getElementById('btn-export-my-marks');
  const deleteBtn = document.getElementById('btn-delete-account');

  if (settingsBtn && modal) {
    settingsBtn.addEventListener('click', async () => {
      openModal(modal);
      const displayName = localStorage.getItem('osm_user_display_name') || '-';
      const uid = localStorage.getItem('osm_uid') || '-';
      const nameEl = document.getElementById('privacy-user-name');
      const uidEl = document.getElementById('privacy-user-uid');
      if (nameEl) nameEl.textContent = displayName;
      if (uidEl) uidEl.textContent = `OSM UID: ${uid}`;

      const me = await OsmApi.getMe();
      if (me) {
        if (nameEl) nameEl.textContent = me.display_name;
        if (uidEl) uidEl.textContent = `OSM UID: ${me.osm_uid}`;
        const editCountEl = document.getElementById('privacy-edit-count');
        if (editCountEl) {
          const count = me.osm_changesets ?? 0;
          editCountEl.textContent = currentLang === 'ar' ? `${fmtNum(count)} تعديل موثق` : `${fmtNum(count)} verified edits`;
        }
        if (optInChk) {
          optInChk.checked = !!me.leaderboard_opt_in;
        }
      }
    });
  }

  if (closeBtn && modal) {
    closeBtn.addEventListener('click', () => closeModal(modal));
  }
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(modal);
    });
  }

  if (optInChk) {
    optInChk.addEventListener('change', async () => {
      try {
        await OsmApi.updateMe({ leaderboard_opt_in: optInChk.checked });
        showToast(currentLang === 'ar' ? 'تم تحديث إعدادات لوحة الشرف.' : 'Leaderboard settings updated.');
      } catch {
        showToast(currentLang === 'ar' ? 'تعذر حفظ الإعدادات.' : 'Failed to save settings.');
      }
    });
  }

  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      ReviewMarks.exportJson();
      showToast(currentLang === 'ar' ? 'تم تصدير علامات المراجعة بنجاح.' : 'Review marks exported successfully.');
    });
  }

  if (deleteBtn) {
    deleteBtn.addEventListener('click', async () => {
      const confirmMsg = currentLang === 'ar'
        ? 'هل أنت متأكد تماماً من رغبتك في حذف حسابك وكافة سجلاتك من منارة؟ لا يمكن التراجع عن هذا الإجراء.'
        : 'Are you sure you want to permanently delete your account and all records from Manara? This cannot be undone.';
      if (window.confirm(confirmMsg)) {
        try {
          await OsmApi.deleteAccount();
          closeModal(modal);
          showToast(currentLang === 'ar' ? 'تم مسح حسابك وكافة سجلاتك بنجاح.' : 'Account and data erased successfully.');
          window.location.reload();
        } catch {
          showToast(currentLang === 'ar' ? 'تعذر مسح الحساب.' : 'Failed to erase account.');
        }
      }
    });
  }
}

export function updateUserWidgetUI() {
  const widget = document.getElementById('user-profile-widget');
  const nameEl = document.getElementById('user-display-name');
  const roleEl = widget ? widget.querySelector('.user-role-text') : null;
  const statusEl = widget ? widget.querySelector('.user-status-text') : null;
  const logoutBtn = document.getElementById('btn-osm-logout');
  
  const token = localStorage.getItem('osm_access_token');
  
  if (widget) {
    if (token) {
      const displayName = localStorage.getItem('osm_user_display_name') || t('osmUser');
      if (nameEl) nameEl.innerText = displayName;
      if (statusEl) statusEl.innerHTML = t('welcomeUser', { name: escapeHtml(displayName) });
      if (roleEl) roleEl.innerText = t('osmContributor');
      if (logoutBtn) {
        logoutBtn.innerText = t('logout');
        logoutBtn.className = 'osm-logout-btn';
        logoutBtn.title = t('logoutTitle');
      }
      widget.style.display = 'flex';
    } else if (isOsmAnonymized) {
      if (statusEl) statusEl.innerHTML = t('browsingAsGuest');
      if (roleEl) roleEl.innerText = t('guestRole');
      if (logoutBtn) {
        logoutBtn.innerText = t('login');
        logoutBtn.className = 'osm-login-btn-small';
        logoutBtn.title = t('loginTitle');
      }
      widget.style.display = 'flex';
    } else {
      widget.style.display = 'none';
    }
  }
}

// ===========================================================================
// Direct Add Mosque as OSM Node
// ===========================================================================

export function setAddMosqueMode(enabled) {
  addMosqueMode = enabled;
  const mapEl = document.getElementById('map');
  if (mapEl) mapEl.classList.toggle('mosque-mode-active', enabled);

  const toggle = document.getElementById('add-mosque-mode-toggle');
  if (toggle && toggle.checked !== enabled) {
    toggle.checked = enabled;
  }

  if (enabled) {
    if (addNoteMode) setAddNoteMode(false);
    showToast(t('addMosqueModeActiveToast'));
  } else {
    removeMosqueMarker();
  }
}

export function placeMosqueMarker(lat, lon) {
  if (!map) return;
  if (pendingMosqueMarker) {
    pendingMosqueMarker.setLatLng([lat, lon]);
  } else {
    pendingMosqueMarker = kit.createPendingMarker(map, {
      lat, lon,
      onDrag: (mLat, mLon) => {
        pendingMosqueLatLng = { lat: mLat, lon: mLon };
        const display = document.getElementById('add-mosque-coords-display');
        if (display) display.innerText = `${mLat.toFixed(5)}, ${mLon.toFixed(5)}`;
      }
    });
  }
}

export function removeMosqueMarker() {
  if (pendingMosqueMarker) {
    pendingMosqueMarker.remove();
    pendingMosqueMarker = null;
  }
}

// name:ar and name:en stay in index.html for their prefix chips and
// suggestion button; the mosque preset's other fields render from presets.js.
export const STATIC_MOSQUE_FIELDS = ['name:ar', 'name:en'];

export function renderAddMosqueFields(values = {}) {
  // The composer creates a point (<node>): offer only fields valid on points.
  const pointFields = new Set(presetFieldIds(MOSQUE_PRESET, 'point'));
  [['add-mosque-fields', MOSQUE_PRESET.fields], ['add-mosque-more-fields', MOSQUE_PRESET.moreFields]].forEach(([id, fieldIds]) => {
    const box = document.getElementById(id);
    if (!box) return;
    box.replaceChildren(...fieldIds
      .filter(fieldId => pointFields.has(fieldId) && !STATIC_MOSQUE_FIELDS.includes(fieldId))
      .map(fieldId => createFieldRow(fieldId, values[fieldId], 'add-mosque-field')));
  });
}

export function openAddMosqueComposer(lat, lon, prefill = {}) {
  const overlay = document.getElementById('add-mosque-overlay');
  const coordsDisplay = document.getElementById('add-mosque-coords-display');
  const nameArInput = document.getElementById('add-mosque-name-ar');
  const nameEnInput = document.getElementById('add-mosque-name-en');
  const sourceSelect = document.getElementById('add-mosque-source');
  const commentInput = document.getElementById('add-mosque-comment');
  const authStatus = document.getElementById('add-mosque-auth-status');
  const submitBtn = document.getElementById('btn-submit-add-mosque');

  if (!overlay || !nameArInput) return;

  pendingMosqueLatLng = { lat, lon };
  pendingMosqueSuggestionQid = prefill.qid || null;

  placeMosqueMarker(lat, lon);

  if (coordsDisplay) {
    coordsDisplay.innerText = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  }

  // Pre-fill values
  const nameAr = prefill.name_ar || prefill.name || '';
  nameArInput.value = nameAr;
  nameEnInput.value = prefill.name_en || '';
  nameArInput.removeAttribute('aria-invalid');
  nameEnInput.removeAttribute('aria-invalid');
  renderAddMosqueFields({
    denomination: prefill.denomination,
    'female:prayer_room': Boolean(prefill.female),
    building: Boolean(prefill.building),
    wheelchair: prefill.wheelchair,
    wikidata: prefill.wikidata || prefill.qid,
  });
  const defaultSource = prefill.qid
    ? 'wikidata'
    : (currentBasemapKey === 'satellite' ? 'Esri World Imagery' : 'local knowledge');
  sourceSelect.value = prefill.source || defaultSource;

  const defaultComment = prefill.comment || `Add mosque${nameAr ? ': ' + nameAr : ''} via #sa-worship-map`;
  commentInput.value = defaultComment;
  commentInput.dataset.touched = prefill.comment ? 'true' : 'false';

  // Check authentication
  const canEdit = OsmApi.canEdit();
  if (authStatus) {
    if (canEdit) {
      const user = OsmApi.userName();
      authStatus.innerHTML = `<span style="color: #00ff87;">✓ ${escapeHtml(t('addMosquePostedAs', { name: user }))}</span>`;
      if (submitBtn) submitBtn.disabled = false;
    } else {
      authStatus.innerHTML = `
        <div style="background: rgba(255, 176, 58, 0.1); border: 1px solid rgba(255, 176, 58, 0.3); padding: 8px 12px; border-radius: 8px; margin-bottom: 6px;">
          <p style="color: #ffb03a; margin: 0 0 6px 0; font-size: 11.5px;">${escapeHtml(t('addMosqueNeedsAuth'))}</p>
          <button type="button" id="btn-add-mosque-quick-login" class="quick-fix-btn" style="font-size: 11.5px; padding: 4px 10px; cursor: pointer;">
            ${escapeHtml(currentLang === 'ar' ? 'تسجيل الدخول عبر OSM' : 'Log in with OSM')}
          </button>
        </div>
      `;
      const loginBtn = document.getElementById('btn-add-mosque-quick-login');
      if (loginBtn) {
        loginBtn.addEventListener('click', () => {
          redirectToOSM();
        });
      }
      if (submitBtn) submitBtn.disabled = true;
    }
  }

  openModal(overlay);
  nameArInput.focus();
}

export function closeAddMosqueComposer() {
  const overlay = document.getElementById('add-mosque-overlay');
  if (overlay) closeModal(overlay);
  pendingMosqueLatLng = null;
  pendingMosqueSuggestionQid = null;
  removeMosqueMarker();
}

export function openAddMosqueFromSuggestion(qid) {
  const s = suggestionsByQid[qid];
  if (!s) return;
  if (map) {
    map.closePopup();
    map.setView([s.lat, s.lon], Math.max(17, map.getZoom()), { animate: true });
  }
  openAddMosqueComposer(s.lat, s.lon, {
    qid: s.qid,
    name_ar: s.name_ar,
    name_en: s.name_en,
    source: 'wikidata; Esri World Imagery',
    wikidata: s.qid
  });
}

export function handleMapClickForAddMosque(e) {
  if (!addMosqueMode) return;
  openAddMosqueComposer(e.latlng.lat, e.latlng.lng);
}

export async function submitPendingMosqueNode() {
  if (!pendingMosqueLatLng) return;
  if (!OsmApi.canEdit()) {
    showToast(t('addMosqueNeedsAuth'), 'warning');
    redirectToOSM();
    return;
  }

  const { lat, lon } = pendingMosqueLatLng;
  const overlay = document.getElementById('add-mosque-overlay');
  const values = readFieldValues(overlay);
  const fieldError = showFieldErrors(overlay, validateValues(MOSQUE_PRESET, values, 'point'));
  if (fieldError) {
    showToast(fieldError, 'error');
    return;
  }
  const submitBtn = document.getElementById('btn-submit-add-mosque');
  if (submitBtn) submitBtn.disabled = true;

  // The preset's addTags plus every filled-in field (presets.js).
  const tags = tagsFromValues(MOSQUE_PRESET, values, 'point');
  const wikidata = tags.wikidata || '';
  const source = (document.getElementById('add-mosque-source')?.value || '').trim();
  let comment = (document.getElementById('add-mosque-comment')?.value || '').trim();

  if (!comment) {
    comment = `Add mosque${tags.name ? ': ' + tags.name : ''} via #sa-worship-map`;
  }

  try {
    showToast(t('addMosqueUploading'), 'info');
    const { changesetId, nodeId } = await OsmApi.addNode({
      lat,
      lon,
      tags,
      comment,
      source
    });

    const nodeUrl = OsmApi.nodeUrl(nodeId);
    showToast(t('addMosqueSuccess'), 'success', {
      link: { href: nodeUrl, text: t('addMosqueViewNode') }
    });

    // Create the place feature and add it to the live layer immediately (this also
    // clears the gap cells it covers); LocalAdds keeps it across reloads.
    const newFeature = {
      type: 'Feature',
      properties: {
        ...tagsToPlaceProps({ ...tags, religion: tags.religion || 'muslim' }),
        osm_id: nodeId,
        osm_type: 'node',
        changeset_id: changesetId,
        geom_type: 'Point',
        version: 1,
        edited_at: new Date().toISOString(),
        last_edited_by: OsmApi.userName() || 'You',
        _newlyAdded: true
      },
      geometry: {
        type: 'Point',
        coordinates: [lon, lat]
      }
    };

    LocalAdds.add(nodeId, lat, lon, tags);
    applyLiveDelta({ features: [newFeature], removed: [] });

    // If added from a Wikidata suggestion, remove suggestion marker
    const qidMatch = wikidata.match(/Q[0-9]+/i);
    const cleanWikidataQid = qidMatch ? qidMatch[0].toUpperCase() : wikidata;
    const qidToRemove = pendingMosqueSuggestionQid || (cleanWikidataQid && (suggestionsByQid[cleanWikidataQid] || suggestionsMarkers.some(m => (m.qid || m._sugProperties?.qid) === cleanWikidataQid)) ? cleanWikidataQid : null);
    if (qidToRemove) {
      removeSuggestion(qidToRemove);
      showToast(t('sugDirectSuccess'), 'success');
    }

    closeAddMosqueComposer();
    reviewDesk.refresh();
    showDetails(newFeature.properties, lat, lon);

  } catch (err) {
    console.error('Failed to add mosque node to OSM:', err);
    showToast(t('addMosqueFailed', { msg: err.message }), 'error');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}


export async function fetchOsmoseNearby(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
  const delta = 0.005; // ~500m
  const bbox = `${(lon - delta).toFixed(5)},${(lat - delta).toFixed(5)},${(lon + delta).toFixed(5)},${(lat + delta).toFixed(5)}`;
  const cacheKey = `osmose_${bbox}`;
  try {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
  } catch (_) {}

  try {
    const res = await fetch(`https://osmose.openstreetmap.fr/api/0.3/issues?bbox=${bbox}&limit=50`);
    if (res.ok) {
      const data = await res.json();
      const issues = data.issues || [];
      try {
        sessionStorage.setItem(cacheKey, JSON.stringify(issues));
      } catch (_) {}
      return issues;
    }
  } catch (_) {}
  return [];
}


export function formatRelativeAge(seconds, lang = 'ar') {
  if (typeof seconds !== 'number' || seconds < 0) return '–';
  return formatAge(seconds * 1000, lang);
}

export async function updateFreshnessLabels() {
  try {
    const res = await fetch('/api/v1/freshness');
    if (res.ok) {
      const data = await res.json();
      const liveTimeEl = document.getElementById('freshness-live-time');
      const dataTimeEl = document.getElementById('freshness-data-time');
      const liveTag = document.getElementById('freshness-live-tag');
      const dataTag = document.getElementById('freshness-data-tag');

      if (data.live && liveTimeEl && liveTag) {
        liveTimeEl.dateTime = data.live.osm_timestamp || '';
        liveTimeEl.title = `OSM Live: ${data.live.osm_timestamp}`;
        liveTimeEl.textContent = formatRelativeAge(data.live.age_seconds, currentLang);
        liveTag.className = `freshness-tag ${data.live.status}`;
      } else if (liveTimeEl) {
        liveTimeEl.textContent = currentLang === 'ar' ? 'غير متصل' : 'Offline';
      }

      if (data.data && dataTimeEl && dataTag) {
        dataTimeEl.dateTime = data.data.published_at || '';
        dataTimeEl.title = `Dataset: ${data.data.version} (${data.data.pbf_date})`;
        dataTimeEl.textContent = formatRelativeAge(data.data.age_seconds, currentLang);
        dataTag.className = `freshness-tag ${data.data.status}`;
      }
    }
  } catch (_) {}
}

export { escapeHtml };
