import { Marker } from 'maplibre-gl';
import { trackEvent } from './analytics.js';
import { currentLang, fmtNum, onLanguageChange, t } from './i18n.js';
import { escapeHtml as esc } from './escape.js';
import { availableFixes, openEditDialog } from './editing.js';
import { FocusMode } from './focus_mode.js';
import { shortcutKey } from './keys.js';
import { rankTasks, selectTasks, metres, tier } from './review_queue.js';
import { checkSuggestionsAccess, canViewSuggestions } from './suggestions_access.js';
import { queueDetections, saveVerdict, highlightCandidate } from './ai_detections.js';
import { ReviewMarks, refreshAfterReviewChange } from './review.js';
import { formatTagDiffSummary } from './changes_view.js';
import {
  map, heatmapLayer, allGaps, allPlaces, GAP_GRID_SIZE_DEG, getIssues, currentBasemapKey, pendingSuggestions,
  fetchJson, AddedSuggestions, showDetails, showToast, triageChange, openAddMosqueComposer,
} from './app.js';

const el = id => document.getElementById(id);
const tr = (ar, en) => currentLang === 'ar' ? ar : en;
const labels = {
  qa: ['جودة البيانات', 'Data quality'], gap: ['فجوات التغطية', 'Coverage gaps'],
  change: ['التغييرات', 'Changes'], ai: ['صور الأقمار الصناعية', 'AI detections'],
  wiki: ['ويكي بيانات', 'Wikidata'], critical: ['حرجة', 'Critical'],
  high: ['عالية', 'High'], medium: ['متوسطة', 'Medium'], low: ['منخفضة', 'Low'],
};
const label = key => tr(...labels[key]);
const state = { kind: 'all', priority: 'all', query: '', skipped: new Set() };
let active = false, loading = false, saving = false, generation = 0;
let tasks = [], visible = [], index = 0, undo = [], completed = 0;
let feeds = {}, failed = [], marker, previousView, selection, startingArea;
const current = () => visible[index];
const btn = (action, text, cls = '') => `<button type="button" class="${cls}" data-do="${action}">${text}</button>`;
const link = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text} ↗</a>`;

function title(task) {
  const p = task.props || {};
  const name = tr(p.name_ar || p.name, p.name_en || p.name) || p.name_ar || p.name_en;
  if (task.kind === 'gap') return tr('تحقق من تغطية الحي', 'Check neighborhood coverage');
  if (task.kind === 'ai') return task.match ? title(task.match) : tr('مسجد محتمل', 'Possible mosque');
  return name || tr('مكان بلا اسم', 'Unnamed place');
}

function evidence(task) {
  const p = task.props;
  const reasons = [];
  if (task.issues) reasons.push(...task.issues.map(i => i['title_' + currentLang]));
  if (task.kind === 'change') {
    reasons.push(p.kind === 'deleted' ? tr('حُذف هذا العنصر من الخريطة', 'Object deleted from the map')
      : tr('تعديل يحتاج إلى تدقيق', 'Flagged edit'));
    if (p.flags?.length) reasons.push(p.flags.join(' · '));
    if (p.tag_diff) reasons.push(formatTagDiffSummary(p.tag_diff));
  }
  if (task.kind === 'ai') {
    reasons.push(t('aiConfidence') + ' ' + fmtNum(Math.round(task.confidence * 100)) + '% · ' + t(p.dual ? 'aiDual' : 'aiSingle'));
    if (task.match) reasons.push(tr('اقتراح قريب من ويكي بيانات', 'Nearby Wikidata suggestion') + ' · ' +
      fmtNum(Math.round(metres(task, task.match))) + tr(' م', ' m'));
  }
  if (task.gap) reasons.push(tr('خلية طرق بلا مسجد مسجل · الأولوية ', 'Road grid cell with no mapped mosque · urgency ') +
    fmtNum(Math.round(task.gap.urgency_score)));
  if (task.kind === 'wiki') reasons.push(tr('تحقق من الموقع والاسم وابحث عن أي تكرار قبل الإضافة.',
    'Check the location, name and possible duplicates before adding.'));
  return reasons.map(r => `<li dir="auto">${esc(r)}</li>`).join('');
}

function quickFixes(task) {
  if (task.kind !== 'qa') return '';
  const fixes = availableFixes(task.props);
  if (!fixes.length) return '';
  return `<details class="nearby desk-fixes">
    <summary>${tr('إصلاحات سريعة', 'Quick fixes')} · ${fmtNum(fixes.length)}</summary>
    ${fixes.map(id => btn('fix-' + id, esc(t('fix_' + id)))).join('')}
  </details>`;
}

function decisions(task) {
  const idUrl = `https://www.openstreetmap.org/edit?editor=id#map=19/${task.lat}/${task.lon}`;
  if (task.kind === 'qa') return btn('inspect', tr('التفاصيل والإصلاحات', 'Inspect & edit'), 'solid') +
    btn('fixed', tr('تحديد كمُصلح', 'Mark fixed'));
  if (task.kind === 'change') return link('https://www.openstreetmap.org/' + task.ref + '/history', tr('السجل', 'History')) +
    btn('reviewed', tr('تمت المراجعة', 'Reviewed'), 'solid') + btn('flagged', tr('إبلاغ', 'Flag'));
  if (task.kind === 'ai') return btn('positive', tr('مسجد', 'Mosque'), 'solid') +
    btn('negative', tr('ليس مسجداً', 'Not a mosque')) + btn('unsure', tr('غير متأكد', 'Unsure')) + link(idUrl, 'iD');
  return (task.kind === 'wiki' ? btn('add', tr('فتح نموذج الإضافة', 'Open add form'), 'solid') : '') +
    link(idUrl, tr('تحرير في iD', 'Edit in iD')) + btn('done', tr('تم لهذه الجلسة', 'Done for session'));
}

function nearby(task) {
  const close = [];
  for (const f of allPlaces) {
    if (task.ref === ReviewMarks.keyOf(f.properties)) continue;
    const [lon, lat] = f.geometry.coordinates;
    if (Math.abs(lat - task.lat) > 0.006 || Math.abs(lon - task.lon) > 0.006) continue;
    const dist = Math.round(metres(task, { lat, lon }));
    if (dist <= 500) close.push({ dist, p: f.properties });
  }
  close.sort((a, b) => a.dist - b.dist);
  const rows = close.slice(0, 3).map(({ dist, p }) => link('https://www.openstreetmap.org/' + ReviewMarks.keyOf(p),
    `<bdi>${esc(title({ props: p }))}</bdi> · ${fmtNum(dist)}${tr(' م', ' m')}`));
  return `<details class="nearby"><summary>${tr('أماكن مسجلة ضمن 500 م', 'Mapped within 500 m')} · ${fmtNum(close.length)}</summary>
    ${rows.join('') || tr('لا توجد نتائج', 'No matches')}</details>`;
}

function focus(task) {
  map.closePopup();
  marker?.remove();
  marker = null;
  highlightCandidate(task?.kind === 'ai');
  if (!task) return;
  const pin = document.createElement('div');
  pin.className = 'review-target';
  marker = new Marker({ element: pin }).setLngLat([task.lon, task.lat]).addTo(map.gl);
  map.setView([task.lat, task.lon], task.kind === 'gap' ? 16 : 18);
}

function options(values, selected, all) {
  return ['all', ...values].map(value => `<option value="${value}" ${value === selected ? 'selected' : ''}>${value === 'all' ? all : label(value)}</option>`).join('');
}

function renderFilters() {
  const sources = ['qa', 'change', 'gap'];
  if (canViewSuggestions()) sources.push('ai', 'wiki');
  const all = tr('كل المصادر', 'All sources'), priorities = tr('كل الأولويات', 'All priorities');
  const search = tr('الاسم أو المنطقة أو المعرّف', 'Name, region or ID');
  el('desk-filters').innerHTML = `<input type="search" aria-label="${search}" placeholder="${search}" value="${esc(state.query)}">
    <select aria-label="${all}" name="kind">${options(sources, state.kind, all)}</select>
    <select aria-label="${priorities}" name="priority">${options(['critical','high','medium','low'], state.priority, priorities)}</select>
    <label class="desk-area"><input type="checkbox" name="area" ${state.area ? 'checked' : ''}>
      ${tr('ضمن نطاق الخريطة عند بدء المراجعة', 'Only the area visible when review started')}</label>`;
}

function render(recenter = false) {
  if (!active) return;
  const task = current();
  const desk = el('desk-body');
  const previousFocus = desk.contains(document.activeElement) && document.activeElement.dataset.do;
  const count = fmtNum(visible.length);
  document.title = tr('قائمة المراجعة | منارة', 'Review queue | Manara');
  el('desk-count').textContent = loading ? '…' : count;
  el('desk-session').textContent = tr('أُنجز في الجلسة ', 'Completed this session ') + fmtNum(completed);
  el('desk-feedback').innerHTML = failed.length ? esc(tr('تعذّر تحميل ', 'Unavailable · ') + failed.map(label).join(' / ')) +
    btn('retry', tr('إعادة المحاولة', 'Retry')) : '';
  const undoText = { skip: tr('إلغاء التخطي', 'Undo skip'), done: tr('استعادة', 'Restore'), fixed: tr('إلغاء العلامة', 'Undo mark') };
  const undoBtn = undo.length ? btn('undo', undoText[undo.at(-1).action] + ' <kbd>U</kbd>') : '';
  if (loading || !task) {
    desk.innerHTML = `<div class="desk-empty">${loading ? tr('جارٍ ترتيب المهام…', 'Ranking tasks…') :
      tr('لا توجد مهام مطابقة', 'No matching tasks')}</div>${loading ? '' : btn('reset', tr('مسح المرشحات', 'Clear filters')) + undoBtn}`;
    el('desk-map-tools').replaceChildren();
    focus(null);
    return;
  }
  const qid = task.match?.ref || (task.kind === 'wiki' && task.ref);
  const i = tier(task.score);
  const coord = task.lat.toFixed(5) + ', ' + task.lon.toFixed(5);
  const upcoming = visible.slice(index + 1, index + 5);
  desk.innerHTML = `<div class="desk-pager">
      ${btn('prev', tr('السابق', 'Previous') + ' <kbd>P</kbd>')}
      <bdi>${fmtNum(index + 1)} / ${count}</bdi>
      ${btn('next', tr('التالي', 'Next') + ' <kbd>N</kbd>')}</div>
    <article class="desk-card">
      <div class="desk-source"><strong class="tier-${i}">${label(i)}</strong>${label(task.kind)}</div>
      <h2 dir="auto" aria-live="polite">${esc(title(task))}</h2>
      <div class="desk-ref"><bdi>${esc(task.ref)}</bdi> · <bdi dir="ltr">${coord}</bdi></div>
      <ul>${evidence(task)}</ul>
      ${qid ? link('https://www.wikidata.org/wiki/' + encodeURIComponent(qid), 'Wikidata · ' + esc(qid)) : ''}
      ${nearby(task)}
      ${quickFixes(task)}
      <div class="desk-decisions">${decisions(task)}</div>
      <div class="desk-skip">${btn('skip', tr('تخطّ لهذه الجلسة', 'Skip for session') + ' <kbd>S</kbd>')}${undoBtn}</div>
    </article>
    ${upcoming.length ? `<h3>${tr('المهام التالية', 'Up next')}</h3>` : ''}
    ${upcoming.map((item, n) => `<button class="desk-row" data-jump="${index + n + 1}"><i class="tier-${tier(item.score)}"></i>
      <bdi>${esc(title(item))}</bdi><small>${label(item.kind)}</small></button>`).join('')}`;
  el('desk-map-tools').innerHTML = btn('center', tr('توسيط', 'Recenter')) +
    btn('base', currentBasemapKey === 'satellite' ? tr('الخريطة', 'Map') : tr('صور فضائية', 'Satellite'));
  if (recenter) {
    focus(task);
    desk.scrollTop = 0;
    el('review-desk').scrollTop = 0;
  }
  if (previousFocus) desk.querySelector(`[data-do="${previousFocus}"]`)?.focus({ preventScroll: true });
}

function filter(keep) {
  const old = current();
  visible = selectTasks(tasks, state);
  index = keep ? visible.findIndex(x => x.id === keep) : 0;
  if (index < 0) index = 0;
  render(old?.id !== current()?.id || !marker || old?.lat !== current()?.lat || old?.lon !== current()?.lon);
}

function refresh(keep = current()?.id || selection) {
  if (!active || loading) return;
  tasks = rankTasks({ places: allPlaces, gaps: allGaps, gridSize: GAP_GRID_SIZE_DEG, ...feeds,
    issuesFor: getIssues, keyFor: p => ReviewMarks.keyOf(p), marked: p => ReviewMarks.get(p), added: AddedSuggestions.list() });
  filter(keep);
}

async function load() {
  const token = ++generation;
  loading = true;
  failed = [];
  renderFilters();
  render();
  const changes = async () => {
    const res = await fetch('/api/v1/changes?limit=200&unreviewed_only=true', { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error();
    return (await res.json()).changes;
  };
  const access = await checkSuggestionsAccess();
  if (token !== generation) return;
  const sources = { change: changes() };
  if (access) {
    sources.ai = queueDetections();
    sources.wiki = fetchJson('suggested_mosques_sa.geojson', true, { signal: AbortSignal.timeout(20000) }).then(pendingSuggestions);
  }
  const keys = Object.keys(sources);
  const results = await Promise.allSettled(Object.values(sources));
  if (generation !== token) return;
  const data = {};
  results.forEach((result, n) => {
    if (result.status === 'fulfilled') data[keys[n]] = result.value;
    else failed.push(keys[n]);
  });
  feeds = { changes: data.change, suggestions: data.wiki, detections: data.ai };
  loading = false;
  renderFilters();
  refresh();
}

function navigate(n) {
  if (!visible.length) return;
  index = (n + visible.length) % visible.length;
  render(true);
}

async function act(action) {
  if (saving || loading) return;
  const task = current();
  if (action === 'retry') return load();
  if (action === 'reset') {
    Object.assign(state, { kind: 'all', priority: 'all', query: '', area: null });
    renderFilters();
    return filter();
  }
  if (action === 'undo') {
    const previous = undo.pop();
    if (!previous) return;
    state.skipped.delete(previous.task.id);
    if (previous.action === 'fixed') {
      ReviewMarks.clear(previous.task.props);
      refreshAfterReviewChange();
    }
    if (previous.action !== 'skip') completed--;
    selection = previous.task.id;
    return refresh(selection);
  }
  if (!task) return;
  if (action === 'next' || action === 'prev') return navigate(index + (action === 'next' ? 1 : -1));
  if (action === 'center') return focus(task);
  if (action === 'base') {
    changeBase(currentBasemapKey === 'satellite' ? 'light' : 'satellite');
    return render();
  }
  if (action.startsWith('fix-') && task.kind === 'qa') {
    const id = action.slice(4);
    if (!availableFixes(task.props).includes(id)) return;
    const next = visible[index + 1]?.id;
    return openEditDialog(task.props, id, () => {
      completed++;
      refresh(next);
    });
  }
  if (action === 'inspect') {
    close();
    map.setView([task.lat, task.lon], 18);
    return showDetails(task.props, task.lat, task.lon);
  }
  if (action === 'add') {
    const { qid, name_ar, name_en } = task.props;
    return openAddMosqueComposer(task.lat, task.lon, { qid, name_ar, name_en, wikidata: qid });
  }
  const next = visible[index + 1]?.id;
  const token = generation;
  saving = true;
  el('desk-content').inert = true;
  try {
    if (action === 'skip' || action === 'done' || action === 'fixed') {
      if (action === 'fixed') {
        await ReviewMarks.set(task.props, 'fixed');
        refreshAfterReviewChange();
      } else state.skipped.add(task.id);
      undo.push({ task, action });
    } else if (task.kind === 'ai') {
      if (!await saveVerdict(task.ref, action)) return;
    } else if (task.kind === 'change') {
      if (!await triageChange(task.props, action)) return;
      task.props.triage_status = action;
    } else return;
    trackEvent('Review action', { action, kind: task.kind });
    if (action !== 'skip') completed++;
    if (active && token === generation) {
      if (task.kind === 'ai' && action !== 'skip') return refresh(next);
      if (action !== 'skip' && action !== 'done') tasks = tasks.filter(item => item.id !== task.id);
      filter(next);
    }
  } catch {
    showToast(t('aiSaveFailed'), 'error');
  } finally {
    saving = false;
    el('desk-content').inert = false;
  }
}

function changeBase(key) {
  document.querySelector(`#basemap-filters [data-basemap="${key}"]`)?.click();
}

function open() {
  if (active) return;
  if (FocusMode.isActive()) FocusMode.exit();
  el('tab-workspace-map').click();
  active = true;
  previousView = {
    base: currentBasemapKey, center: map.getCenter(), zoom: map.getZoom(),
    compass: el('qibla-compass-toggle').checked,
  };
  if (heatmapLayer) map.removeLayer(heatmapLayer);
  if (!state.area) startingArea = map.getBounds();
  el('app-container').classList.add('review-open');
  el('tab-workspace-map').classList.remove('active');
  el('tab-workspace-review').classList.add('active');
  history.replaceState(null, '', '/review' + location.search + location.hash);
  el('desk-close').focus({ preventScroll: true });
  map.gl.resize();
  changeBase('satellite');
  load();
}

function close() {
  if (!active) return;
  selection = current()?.id;
  active = false;
  document.title = t('docTitle');
  generation++;
  marker?.remove();
  marker = null;
  highlightCandidate(false);
  el('app-container').classList.remove('review-open');
  el('tab-workspace-review').classList.remove('active');
  el('tab-workspace-map').classList.add('active');
  history.replaceState(null, '', '/' + location.search + location.hash);
  changeBase(previousView.base);
  if (previousView.compass !== el('qibla-compass-toggle').checked) el('qibla-compass-toggle').click();
  if (heatmapLayer) map.addLayer(heatmapLayer);
  el('tab-workspace-review').focus({ preventScroll: true });
  map.gl.resize();
  map.setView([previousView.center.lat, previousView.center.lng], previousView.zoom);
}

function setup() {
  const desk = el('review-desk');
  for (const id of ['tab-workspace-review', 'start-review']) el(id).addEventListener('click', open);
  el('desk-toggle').addEventListener('click', e => {
    e.currentTarget.setAttribute('aria-expanded', String(desk.classList.toggle('filters-shown')));
  });
  el('desk-close').addEventListener('click', close);
  el('desk-filters').addEventListener('input', e => {
    if (e.target.name === 'area') state.area = e.target.checked ? startingArea : null;
    else state[e.target.name || 'query'] = e.target.value;
    filter();
  });
  for (const root of [desk, el('desk-map-tools')]) root.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (button?.dataset.do) act(button.dataset.do);
    if (button?.dataset.jump && !saving) navigate(Number(button.dataset.jump));
  });
  document.addEventListener('keydown', e => {
    if (!active || e.ctrlKey || e.altKey || e.metaKey || e.target.closest('input,select,textarea,[contenteditable]') ||
        document.querySelector('dialog[open],.auth-overlay:not(.hidden),:popover-open')) return;
    const key = shortcutKey(e);
    const action = { n: 'next', p: 'prev', s: 'skip', u: 'undo' }[key];
    if (action || key === 'Escape' || key === 'l') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (key === 'Escape') close();
      else if (key === 'l') el('tab-workspace-qa').click();
      else if (!e.repeat) act(action);
    }
  }, true);
  onLanguageChange(() => { if (active) { renderFilters(); render(); } });
}

export const reviewDesk = { setup, open, close, refresh, isOpen: () => active };
