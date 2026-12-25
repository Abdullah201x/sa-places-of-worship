// The review tab: choose an area, then answer one question about one place at a
// time over the satellite image. Asking (review_question.js), storing
// (review_answers.js), areas (review_areas.js) and ranking (review_queue.js)
// live in their own modules; this one connects them to the page.
import { Marker } from 'maplibre-gl';
import { trackEvent } from './analytics.js';
import { currentLang, fmtNum, onLanguageChange, t } from './i18n.js';
import { escapeHtml as esc } from './escape.js';
import { ArabicText } from './arabic.js';
import { availableFixes, openEditDialog } from './editing.js';
import { FocusMode } from './focus_mode.js';
import { shortcutKey } from './keys.js';
import { OsmApi } from './osm_api.js';
import { REGIONS } from './palette.js';
import { rankTasks, metres } from './review_queue.js';
import { nextPlace } from './next_place.js';
import { questionFor } from './review_question.js';
import { ReviewAnswers, signedIn } from './review_answers.js';
import { countRegions, isInArea, regionFinder } from './review_areas.js';
import { cellOutline, drawOutline, fetchOutline, forgetOutline, outlineBounds } from './review_outline.js';
import { checkSuggestionsAccess, canViewSuggestions } from './suggestions_access.js';
import { queueDetections, saveVerdict, highlightCandidate } from './ai_detections.js';
import { ReviewMarks, refreshAfterReviewChange } from './review.js';
import { fetchLiveOsmElement } from './duplicate_inspector.js';
import { formatTagDiffSummary } from './changes_view.js';
import { closeModal, openModal } from './ui.js';
import {
  map, heatmapLayer, allGaps, allPlaces, GAP_GRID_SIZE_DEG, getIssues, currentBasemapKey, pendingSuggestions,
  fetchJson, AddedSuggestions, showToast, triageChange, openAddMosqueComposer, closeAddMosqueComposer, editInJOSM,
} from './app.js';

const STRETCH = 20; // answers until the road ends and the mapper sees what they did
const AREA_KEY = 'manara_review_area';

const el = id => document.getElementById(id);
const tr = (ar, en) => currentLang === 'ar' ? ar : en;
const say = pair => esc(tr(...pair));
const KINDS = {
  all: ['كل شيء', 'Everything'], qa: ['أماكن مسجلة', 'Mapped places'], change: ['تعديلات حديثة', 'Recent edits'],
  gap: ['مناطق بلا مسجد مسجّل', 'Blocks with no mapped mosque'], ai: ['صور الأقمار', 'Satellite finds'], wiki: ['ويكي بيانات', 'Wikidata'],
};

let active = false, loading = false, saving = false, generation = 0;
let screen = 'areas'; // areas, ask, fix or rest
let area = null, kind = 'all';
let feeds = {}, failed = [];
let unsent = false, resending = false, onTheWay = 0; // answers that the server does not have yet
let tasks = [];       // everything still open, best first
let now = null;       // { task, issue }: the question in hand
let here = null;      // the place looked at last; the next one is chosen near it
let trail = [];       // { task, issue, answer }: what was answered since the tab opened
let back = -1;        // the trail entry being looked at again, or -1
const later = new Set();
let start = 0, goal = STRETCH; // the current stretch of road
let marker, point, previousView, startingBox, shownTask;

const entry = () => back >= 0 ? trail[back] : now;
const btn = (action, text, cls = '') => `<button type="button" class="${cls}" data-do="${action}">${text}</button>`;
const link = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text} ↗</a>`;

// ---------------------------------------------------------------------------
// Tasks and questions
// ---------------------------------------------------------------------------
const issueRef = (task, issue) => `${task.id}/${issue}`; // way/123@4/missing_name
const answerKey = (task, issue) => task.kind === 'qa' ? ['issue', issueRef(task, issue)]
  : [task.kind, task.kind === 'change' ? String(task.props.id) : task.ref];

// A place is asked about once per problem. Problems that an edit has just solved are not asked.
function openIssues(task) {
  if (task.kind !== 'qa') {
    const done = task.props?.my_verdict || task.props?.triage_status || ReviewAnswers.get(...answerKey(task));
    return done ? [] : [null];
  }
  const present = new Set(getIssues(task.props).map(i => i.id));
  return task.issues.map(i => i.id).filter(id => present.has(id) && !ReviewAnswers.get('issue', issueRef(task, id)));
}

function rebuild() {
  const regionOf = regionFinder(allPlaces);
  tasks = rankTasks({ places: allPlaces, gaps: allGaps, gridSize: GAP_GRID_SIZE_DEG, ...feeds,
    issuesFor: getIssues, keyFor: p => ReviewMarks.keyOf(p), marked: p => ReviewMarks.get(p), added: AddedSuggestions.list() })
    .filter(task => openIssues(task).length);
  for (const task of tasks) task.region = task.props?.region_code || regionOf(task);
}

const ofKind = list => kind === 'all' ? list : list.filter(task => task.kind === kind);
const queue = () => ofKind(tasks).filter(task => isInArea(task, area));
// Places put off for later come back once the rest of the area is done, the longest waiting first.
function choosePlace() {
  const list = queue(), open = list.filter(task => !later.has(task.id));
  if (open.length) return nextPlace(open, here);
  const waiting = new Map(list.map(task => [task.id, task]));
  return waiting.get([...later].find(id => waiting.has(id)));
}

function nameOf(task) {
  const p = task.props || {};
  const ar = p.name_ar || p.name, en = p.name_en || p.name;
  if (task.kind === 'gap') return [tr('منطقة بلا مسجد مسجّل', 'Block with no mapped mosque'), ''];
  if (task.kind === 'ai') return task.match ? nameOf(task.match) : [tr('مبنى من صور الأقمار', 'Building in the satellite image'), ''];
  const first = tr(ar, en) || ar || en || tr('مكان بلا اسم', 'Unnamed place');
  const second = tr(en, ar);
  return [first, second && second !== first ? second : ''];
}

function ask({ task, issue }) {
  const p = task.props || {};
  const found = task.issues?.find(i => i.id === issue);
  return questionFor(task, issue, {
    suggestedName: issue === 'missing_name_en' ? ArabicText.suggestEnglishName(p.name_original || p.name || '') : '',
    issueTitle: found && [found.title_ar, found.title_en],
    name: [p.name_ar || p.name || p.name_en, p.name_en || p.name || p.name_ar],
  });
}

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------
function clearTarget() {
  marker?.remove();
  point?.remove();
  marker = point = null;
  shownTask = null;
  highlightCandidate(false);
  drawOutline(map, []);
}

function centre(task, features) {
  map.foldCredits();
  if (features?.length) {
    const { clientWidth, clientHeight } = map.gl.getContainer();
    const padding = Math.min(clientWidth, clientHeight) * 0.12;
    map.gl.fitBounds(outlineBounds(features), { padding, maxZoom: 18.6, duration: 0 });
  } else map.setView([task.lat, task.lon], 18);
}

// The second object of a place that is mapped twice.
async function showPoint(task) {
  const node = await fetchLiveOsmElement('node', task.props.poi_node_id, OsmApi.urls().api).catch(() => null);
  if (shownTask !== task || !Number.isFinite(node?.lat)) return;
  const dot = document.createElement('div');
  dot.className = 'review-point';
  point = new Marker({ element: dot }).setLngLat([node.lon, node.lat]).addTo(map.gl);
}

async function show(task) {
  if (shownTask === task) return;
  clearTarget();
  map.closePopup();
  shownTask = task;
  const pin = document.createElement('div');
  pin.className = 'review-target';
  marker = new Marker({ element: pin }).setLngLat([task.lon, task.lat]).addTo(map.gl);
  highlightCandidate(task.kind === 'ai');
  if (task.kind === 'gap') {
    task.outline = cellOutline(task.gap, GAP_GRID_SIZE_DEG);
    marker.remove();
    drawOutline(map, task.outline);
    return centre(task, task.outline);
  }
  centre(task, task.outline);
  if (task.props.poi_node_id) showPoint(task);
  if (task.kind !== 'qa' || task.ref.startsWith('node/')) return;
  try {
    const features = await fetchOutline(task.ref);
    if (shownTask !== task || !features.length) return;
    task.outline = features;
    marker.remove();
    drawOutline(map, features);
    centre(task, features);
    render();
  } catch {
    // Without the outline the ring still shows the place.
  }
}

function changeBase(key) {
  document.querySelector(`#basemap-filters [data-basemap="${key}"]`)?.click();
}

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------
const signNames = (ar, en) => `<span class="sign-names">${currentLang === 'ar'
  ? `<span lang="ar">${esc(ar)}</span><span lang="en">${esc(en)}</span>`
  : `<span lang="en">${esc(en)}</span><span lang="ar">${esc(ar)}</span>`}</span>`;

function areaNames() {
  const region = REGIONS.find(r => r.code === area?.region);
  if (region) return [region.name_ar, region.name_en];
  return area?.box ? ['جزء من الخريطة', 'Part of the map'] : ['كل المملكة', 'All of Saudi Arabia'];
}

const signInNote = () => signedIn() ? '' : `<p class="desk-note">${tr('إجاباتك محفوظة على هذا الجهاز فقط.', 'Your answers are kept on this device only.')}
  ${btn('sign-in', tr('سجّل الدخول لحفظها في حسابك', 'Sign in to keep them in your account'), 'desk-link')}</p>`;

function areasView() {
  const list = ofKind(tasks);
  const counts = countRegions(list);
  const here = startingBox && list.filter(task => isInArea(task, { box: startingBox })).length;
  const kinds = ['all', 'qa', 'gap', ...(signedIn() ? ['change'] : []), ...(canViewSuggestions() ? ['ai', 'wiki'] : [])];
  const row = (pick, ar, en, n) => `<li><button type="button" data-area="${pick}" ${n ? '' : 'disabled'}>
    <span>${esc(tr(ar, en))}</span><b>${fmtNum(n)}</b></button></li>`;
  return `<h2 class="desk-title" tabindex="-1">${tr('أين تريد أن تراجع؟', 'Where do you want to review?')}</h2>
    <div class="desk-kinds" role="group" aria-label="${tr('ماذا تراجع', 'What to review')}">${kinds.map(key =>
      `<button type="button" class="chip ${key === kind ? 'active' : ''}" aria-pressed="${key === kind}" data-kind="${key}">${say(KINDS[key])}</button>`).join('')}</div>
    <p class="desk-count">${tr('أماكن تنتظر المراجعة', 'Places waiting for review')}</p>
    <ul class="sign sign-board desk-areas">
      ${here ? row('box', 'ما يظهر على الخريطة', 'What the map shows', here) : ''}
      ${REGIONS.filter(r => counts[r.code]).sort((a, b) => counts[b.code] - counts[a.code])
        .map(r => row(r.code, r.name_ar, r.name_en, counts[r.code])).join('')}
      ${row('', 'كل المملكة', 'All of Saudi Arabia', list.length)}
    </ul>${signInNote()}`;
}

function facts(task) {
  const p = task.props || {};
  const rows = [];
  if (task.kind === 'change') {
    if (p.flags?.length) rows.push(p.flags.join(' · '));
    if (p.tag_diff && Object.keys(p.tag_diff).length) rows.push(formatTagDiffSummary(p.tag_diff));
  }
  if (task.kind === 'ai') {
    rows.push(`${t('aiConfidence')} ${fmtNum(Math.round(task.confidence * 100))}% · ${t(p.dual ? 'aiDual' : 'aiSingle')}`);
    if (task.match) rows.push(tr('ويكي بيانات تذكر مسجداً على بعد ', 'Wikidata lists a mosque ') +
      fmtNum(Math.round(metres(task, task.match))) + tr(' م', ' m away'));
  }
  return rows.map(r => `<p class="desk-fact" dir="auto">${esc(r)}</p>`).join('');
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
  return `<p>${close.length ? tr('أقرب المساجد المسجلة', 'Nearest mapped mosques') : tr('لا مساجد مسجلة ضمن 500 م', 'No mapped mosques within 500 m')}</p>` +
    close.slice(0, 3).map(({ dist, p }) => link('https://www.openstreetmap.org/' + ReviewMarks.keyOf(p),
      `<bdi>${esc(nameOf({ kind: 'qa', props: p })[0])}</bdi> · ${fmtNum(dist)}${tr(' م', ' m')}`)).join('');
}

const osmRef = task => ['qa', 'change'].includes(task.kind) ? task.ref : null;

function editorUrl(task) {
  const [type, id] = (task.kind === 'qa' && task.ref.split('/')) || [];
  return `https://www.openstreetmap.org/edit?editor=id${type ? `&${type}=${id}` : ''}#map=19/${task.lat}/${task.lon}`;
}

function about(task) {
  const qid = task.match?.ref || (task.kind === 'wiki' && task.ref);
  const ref = osmRef(task);
  return `<details class="desk-more"><summary>${tr('المزيد عن المكان', 'More about this place')}</summary>
    ${nearby(task)}
    ${ref && !(task.kind === 'change' && task.props.kind === 'deleted') ? link('https://www.openstreetmap.org/' + ref, tr('المكان في OpenStreetMap', 'This place on OpenStreetMap')) : ''}
    ${ref ? link(`https://www.openstreetmap.org/${ref}/history`, tr('سجل تعديلاته', 'Its edit history')) : ''}
    ${qid ? link('https://www.wikidata.org/wiki/' + encodeURIComponent(qid), 'Wikidata · ' + esc(qid)) : ''}
    ${link(editorUrl(task), tr('تحرير في iD', 'Edit in iD'))}</details>`;
}

function placeHead({ task, issue }) {
  const [first, second] = nameOf(task);
  const which = task.kind === 'qa' && task.issues.length > 1
    ? `<span>${tr('سؤال', 'Question')} ${fmtNum(task.issues.findIndex(i => i.id === issue) + 1)} ${tr('من', 'of')} ${fmtNum(task.issues.length)}</span>` : '';
  const ref = osmRef(task) || (task.kind === 'wiki' ? task.ref : '');
  return `<div class="desk-place"><h2 dir="auto">${esc(first)}</h2>${second ? `<p dir="auto">${esc(second)}</p>` : ''}
    <div class="desk-tags">${ref ? `<bdi class="sign-shield">${esc(ref)}</bdi>` : ''}${which}</div></div>`;
}

function askView(item) {
  const { task } = item;
  const q = ask(item);
  return `${placeHead(item)}
    <h3 class="desk-ask" tabindex="-1">${say(q.ask)}</h3>
    ${q.hint ? `<p class="desk-hint">${say(q.hint)}</p>` : ''}${facts(task)}
    ${q.drawn && task.outline ? `<p class="desk-hint desk-key">${tr('الحدود المرسومة الآن', 'The outline as it is drawn now')}</p>` : ''}
    <div class="desk-answers">${q.answers.map((a, n) => `<button type="button" data-answer="${n}" class="${a.save === 'unsure' ? 'quiet' : ''}"
      ${back >= 0 ? `aria-pressed="${n === item.choice}"` : ''}><kbd>${fmtNum(n + 1)}</kbd><span>${say(a.text)}</span></button>`).join('')}</div>`;
}

function fixView(item) {
  const { task, next } = item;
  const q = ask(item);
  const josm = task.kind === 'qa';
  const canHere = next !== 'outside';
  let main;
  if (!canHere) main = link(editorUrl(task), tr('أصلحه في iD', 'Fix it in iD')).replace('<a ', '<a class="solid" ');
  else if (!OsmApi.canEdit()) main = btn('sign-in', tr('سجّل الدخول لتعدّل هنا', 'Sign in to edit here'), 'solid');
  else main = btn('fix', next === 'add' ? tr('أضف المسجد هنا', 'Add the mosque here') : tr('افتح نموذج التعديل', 'Open the edit form'), 'solid');
  return `${placeHead(item)}
    <h3 class="desk-ask" tabindex="-1">${next === 'add' ? tr('أضفه إلى الخريطة', 'Add it to the map') : tr('أصلحه الآن', 'Fix it now')}</h3>
    <p class="desk-hint">${tr('حُفظت إجابتك.', 'Your answer is saved.')} ${q.todo ? say(q.todo) : ''}</p>
    <div class="desk-answers">${main}
      ${canHere || !josm ? '' : btn('josm', tr('أصلحه في JOSM', 'Fix it in JOSM'))}
      ${btn('fixed', next === 'add' ? tr('أضفته', 'I added it') : tr('أصلحته', 'I fixed it'))}
      ${btn('leave', tr('اتركه لغيري', 'Leave it for someone else'), 'quiet')}</div>`;
}

function restView() {
  const done = trail.slice(start);
  const n = answer => done.filter(item => item.answer === answer).length;
  const left = queue().length;
  const row = (count, ar, en) => count ? `<li><span>${tr(ar, en)}</span><b>${fmtNum(count)}</b></li>` : '';
  return `<div class="desk-rest">
    <h2 class="desk-title" tabindex="-1">${left ? tr('أنهيت هذا الطريق', 'You reached the end of this road')
      : done.length ? tr('لم يبقَ شيء هنا', 'Nothing left to review here') : tr('لا شيء ينتظر المراجعة هنا', 'Nothing is waiting for review here')}</h2>
    ${done.length ? `<ul class="sign sign-board desk-areas">${row(n('fixed'), 'أصلحتها', 'Fixed')}
      ${row(n('confirmed'), 'تحتاج إلى إصلاح', 'Need fixing')}${row(n('dismissed'), 'سليمة', 'Nothing wrong')}
      ${row(n('unsure'), 'لم تستطع تحديدها', 'Couldn’t tell')}</ul>` : ''}
    <div class="desk-answers">${left ? btn('more', tr('أكمل الطريق', 'Keep going'), 'solid') : ''}
      ${btn('areas', tr('اختر منطقة أخرى', 'Choose another area'), left ? '' : 'solid')}
      ${btn('close', tr('العودة إلى الخريطة', 'Back to the map'), 'quiet')}</div>${signInNote()}</div>`;
}

function roadView() {
  const done = Math.min(trail.length - start, goal);
  return `<button type="button" class="sign desk-area" data-do="areas" title="${tr('تغيير المنطقة', 'Change area')}">${signNames(...areaNames())}
      <small>${tr('تغيير', 'Change')}</small></button>
    <div class="desk-road"><div class="sign-road" role="progressbar" aria-label="${tr('التقدم', 'Progress')}"
      aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${done}" style="--done:${done / goal * 100}%"></div>
      <span>${fmtNum(done)} ${tr('من', 'of')} ${fmtNum(goal)}</span></div>`;
}

// What went wrong, above the question. Drawn on its own, so the rest of the panel keeps its place.
function renderNotes() {
  if (!active) return;
  const notes = [], box = el('desk-feedback'), focused = box.contains(document.activeElement);
  if (failed.length && screen === 'areas') notes.push(esc(tr('تعذّر تحميل: ', 'Could not load: ') + failed.map(key => tr(...KINDS[key])).join('، ')) +
    btn('retry', tr('إعادة المحاولة', 'Retry')));
  if (unsent) notes.push(tr('لم تصل بعض إجاباتك إلى الخادم. هي محفوظة على هذا الجهاز.', 'Some answers did not reach the server. They are kept on this device.') +
    btn('resend', resending ? tr('جارٍ الإرسال…', 'Sending…') : tr('إعادة الإرسال', 'Send again')));
  box.innerHTML = notes.map(n => `<div>${n}</div>`).join('');
  if (focused) (box.querySelector('[data-do=resend]') || el('desk-body').querySelector('.desk-title, .desk-ask'))?.focus();
}

function render(focus = false) {
  if (!active) return;
  document.title = tr('المراجعة | منارة', 'Review | Manara');
  const body = el('desk-body');
  const asking = screen === 'ask' || screen === 'fix';
  el('app-container').classList.toggle('review-asking', asking);
  el('desk-top').innerHTML = !loading && asking ? roadView() : '';
  renderNotes();
  if (loading) body.innerHTML = `<p class="desk-wait">${tr('جارٍ التحميل…', 'Loading…')}</p>`;
  else if (screen === 'areas') body.innerHTML = areasView();
  else if (screen === 'rest') body.innerHTML = restView();
  else {
    const more = body.querySelector('.desk-more')?.open && !focus;
    body.innerHTML = (screen === 'fix' && back < 0 ? fixView(now) : askView(entry())) +
      `<div class="desk-steps">${canGoBack() ? btn('back', tr('السؤال السابق', 'Previous question') + ' <kbd>P</kbd>', 'desk-link') : '<span></span>'}
        ${back >= 0 ? btn('forward', tr('تابع', 'Continue') + ' <kbd>N</kbd>') : screen === 'ask' ? btn('later', tr('مكان آخر', 'Another place') + ' <kbd>S</kbd>', 'desk-link') : ''}</div>` + about(entry().task);
    if (more) body.querySelector('.desk-more').open = true;
  }
  el('desk-map-tools').innerHTML = loading || !asking ? '' : btn('center', tr('توسيط', 'Recenter')) +
    btn('base', currentBasemapKey === 'satellite' ? tr('الخريطة', 'Map') : tr('صور فضائية', 'Satellite'));
  if (focus) {
    el('review-desk').scrollTop = 0;
    body.scrollTop = 0;
    body.querySelector('.desk-title, .desk-ask')?.focus({ preventScroll: true });
  }
}

// ---------------------------------------------------------------------------
// Moving along
// ---------------------------------------------------------------------------
function showAreas() {
  screen = 'areas';
  now = null;
  back = -1;
  clearTarget();
  if (heatmapLayer && !map.hasLayer(heatmapLayer)) map.addLayer(heatmapLayer);
  if (currentBasemapKey !== previousView.base) changeBase(previousView.base);
  rebuild();
  render(true);
}

function begin(next) {
  area = next;
  here = null;
  try {
    localStorage.setItem(AREA_KEY, JSON.stringify(area));
  } catch { /* the area is only a convenience */ }
  if (heatmapLayer) map.removeLayer(heatmapLayer);
  if (currentBasemapKey !== 'satellite') changeBase('satellite');
  startStretch();
}

function startStretch() {
  start = trail.length;
  let open = 0;
  for (const task of queue()) if ((open += openIssues(task).length) >= STRETCH) break;
  goal = Math.min(STRETCH, open) || 1;
  now = null;
  advance();
}

// The next problem of the same place, or the first open place of the area.
function advance() {
  back = -1;
  const [same] = now ? openIssues(now.task) : [];
  if (now && same === undefined) {
    closePlace(now.task);
    tasks = tasks.filter(task => task.id !== now.task.id);
  }
  const task = same === undefined ? choosePlace() : now.task;
  if (!task || trail.length - start >= goal) {
    now = null;
    screen = 'rest';
    clearTarget();
    return render(true);
  }
  now = { task, issue: openIssues(task)[0] };
  here = task;
  screen = 'ask';
  render(true);
  show(task);
}

// The other screens hide a place once every problem of it has an answer.
function closePlace(task) {
  if (task.kind !== 'qa') return;
  const fixed = task.issues.some(i => ReviewAnswers.get('issue', issueRef(task, i.id)) === 'fixed') ||
    ReviewMarks.get(task.props)?.status === 'fixed';
  ReviewMarks.set(task.props, fixed ? 'fixed' : 'skipped');
  refreshAfterReviewChange();
}

// Changes and satellite finds have their own place on the server and need it to agree.
async function save({ task, issue }, answer) {
  if (task.kind === 'ai' && answer !== 'fixed') {
    return saveVerdict(task.ref, { confirmed: 'positive', dismissed: 'negative', unsure: 'unsure' }[answer]);
  }
  if (task.kind === 'change' && answer !== 'unsure') {
    const status = answer === 'dismissed' ? 'reviewed' : 'flagged';
    if (!await triageChange(task.props, status)) return false;
    task.props.triage_status = status;
    return true;
  }
  if (task.kind === 'ai') return true;
  // Kept in this browser before the first await, so the next question can come at once.
  onTheWay++;
  ReviewAnswers.save(...answerKey(task, issue), answer).then(reached => {
    onTheWay--;
    if (reached) return;
    unsent = true;
    renderNotes();
  });
  return true;
}

/** Sends what is still only in this browser: when the tab opens, when the connection returns and on request. */
async function resend() {
  if (resending || !signedIn()) return;
  resending = true;
  renderNotes();
  // An answer given meanwhile is waiting too, but reports for itself.
  unsent = await ReviewAnswers.resend().finally(() => { resending = false; }) > onTheWay;
  renderNotes();
}

async function sendAgain() {
  if (resending) return;
  if (!signedIn()) return openModal('osm-auth-overlay');
  await resend();
  if (!active) return;
  if (unsent) showToast(tr('ما زالت بعض الإجابات محفوظة هنا فقط. حاول لاحقاً.', 'Some answers are still only on this device. Try again later.'), 'error');
  else showToast(tr('وصلت إجاباتك إلى الخادم', 'Your answers reached the server'));
}

async function answer(index) {
  if (saving || loading || screen === 'areas' || screen === 'rest' || (screen === 'fix' && back < 0)) return;
  const item = entry();
  const choice = ask(item).answers[index];
  if (!choice) return;
  if (back >= 0 && index === item.choice) return forward();
  const token = generation;
  saving = true;
  el('desk-body').inert = true;
  try {
    if (!await save(item, choice.save)) return;
    trackEvent('Review action', { action: choice.save, kind: item.task.kind });
  } catch {
    showToast(t('aiSaveFailed'), 'error');
    return;
  } finally {
    saving = false;
    el('desk-body').inert = false;
  }
  if (!active || token !== generation) return;
  if (back >= 0) {
    Object.assign(item, { answer: choice.save, choice: index });
    return forward();
  }
  trail.push(Object.assign(item, { answer: choice.save, choice: index, next: choice.next }));
  if (!choice.next) return advance();
  screen = 'fix';
  render(true);
  if (choice.next !== 'outside' && OsmApi.canEdit()) openForm(item);
}

// Editing happens in the panel, so the satellite image stays in view.
function openForm(item) {
  const { task, issue, next } = item;
  if (next === 'add') {
    const p = task.match?.props || (task.kind === 'wiki' ? task.props : {});
    return openAddMosqueComposer(task.lat, task.lon, { qid: p.qid, name_ar: p.name_ar, name_en: p.name_en, wikidata: p.qid });
  }
  if (!availableFixes(task.props).includes(issue)) return advance();
  openEditDialog(task.props, issue, uploaded => finish(uploaded ? 'fixed' : null, item));
  const field = document.querySelector('#edit-overlay [data-field]');
  if (next === 'edit-other' && field) {
    field.value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
  }
}

// An upload can end after the mapper has moved on: its answer belongs to the
// question it was opened for, and the one in hand stays.
function finish(result, item = now) {
  if (!item) return;
  const inHand = screen === 'fix' && item === now;
  if (!inHand && result !== 'fixed') return;
  if (result) {
    item.answer = result;
    save(item, result);
    forgetOutline(item.task.ref);
  }
  if (inHand) advance();
}

function forward() {
  back = back + 1 < trail.length ? back + 1 : -1;
  if (back >= 0 && screen === 'fix' && trail[back] === now) back = -1;
  render(true);
  if (entry()) show(entry().task);
}

// While a place is being fixed its answer is already the last one of the trail.
const canGoBack = () => back > 0 || (back < 0 && trail.length > (screen === 'fix' ? 1 : 0));

function goBack() {
  if (!canGoBack()) return;
  if (back < 0) back = trail.length - (screen === 'fix' ? 1 : 0);
  back--;
  render(true);
  show(entry().task);
}

function act(action) {
  if (saving || loading) return;
  const task = entry()?.task;
  if (action === 'retry') return load();
  if (action === 'resend') return sendAgain();
  if (action === 'areas') return showAreas();
  if (action === 'close') return close();
  if (action === 'more') return startStretch();
  if (action === 'sign-in') return openModal('osm-auth-overlay');
  if (action === 'back') return goBack();
  if (action === 'forward') return back >= 0 && forward();
  if (!task) return;
  if (action === 'center') return centre(task, task.outline);
  if (action === 'base') {
    changeBase(currentBasemapKey === 'satellite' ? 'light' : 'satellite');
    return render();
  }
  if (action === 'later') {
    if (screen !== 'ask' || back >= 0) return;
    later.delete(task.id);
    later.add(task.id);
    now = null;
    return advance();
  }
  if (action === 'fix') return openForm(now);
  if (action === 'josm') return editInJOSM(task.lat, task.lon, task.props);
  if (action === 'fixed') return screen === 'fix' && finish('fixed');
  if (action === 'leave') return advance();
}

// ---------------------------------------------------------------------------
// Opening, loading and closing
// ---------------------------------------------------------------------------
async function load() {
  const token = ++generation;
  loading = true;
  failed = [];
  render();
  const access = await checkSuggestionsAccess();
  if (token !== generation) return;
  const sources = { answers: ReviewAnswers.sync() };
  if (signedIn()) {
    sources.change = fetch('/api/v1/changes?limit=200&unreviewed_only=true', { signal: AbortSignal.timeout(10000) }).then(async res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()).changes;
    });
  }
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
  rebuild();
  resend();
  // Return to the area of the last visit when it still has something to ask.
  if (!area) {
    try {
      area = JSON.parse(localStorage.getItem(AREA_KEY));
    } catch { /* start with the choice */ }
  }
  if (area && queue().length) begin(area);
  else showAreas();
}

/** New data came in. The question in hand stays. */
function refresh() {
  if (!active || loading) return;
  rebuild();
  if (screen === 'areas') render();
}

/** The mapper has just put a new mosque on the map from this tab. */
function added() {
  if (active && screen === 'fix' && now?.next === 'add') finish('fixed');
}

function open() {
  if (active) return;
  if (FocusMode.isActive()) FocusMode.exit();
  el('tab-workspace-map').click();
  active = true;
  trail = [];
  later.clear();
  start = 0;
  unsent = false;
  screen = 'areas';
  previousView = {
    base: currentBasemapKey, center: map.getCenter(), zoom: map.getZoom(),
    compass: el('qibla-compass-toggle').checked,
  };
  const b = map.getBounds();
  startingBox = map.getZoom() >= 8 ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null;
  el('app-container').classList.add('review-open');
  el('tab-workspace-map').classList.remove('active');
  el('tab-workspace-review').classList.add('active');
  history.replaceState(null, '', '/review' + location.search + location.hash);
  map.gl.resize();
  load();
}

function close() {
  if (!active) return;
  closeModal('edit-overlay');
  closeAddMosqueComposer();
  if (now && !openIssues(now.task).length) closePlace(now.task);
  active = false;
  now = null;
  back = -1;
  document.title = t('docTitle');
  generation++;
  loading = false;
  clearTarget();
  el('app-container').classList.remove('review-open', 'review-asking');
  el('tab-workspace-review').classList.remove('active');
  el('tab-workspace-map').classList.add('active');
  history.replaceState(null, '', '/' + location.search + location.hash);
  if (currentBasemapKey !== previousView.base) changeBase(previousView.base);
  if (previousView.compass !== el('qibla-compass-toggle').checked) el('qibla-compass-toggle').click();
  if (heatmapLayer && !map.hasLayer(heatmapLayer)) map.addLayer(heatmapLayer);
  el('tab-workspace-review').focus({ preventScroll: true });
  map.gl.resize();
  map.setView([previousView.center.lat, previousView.center.lng], previousView.zoom);
}

function pickArea(code) {
  if (code === 'box') return begin({ box: startingBox });
  begin(code ? { region: code } : {});
}

function setup() {
  for (const id of ['tab-workspace-review', 'start-review']) el(id).addEventListener('click', open);
  el('desk-close').addEventListener('click', close);
  for (const root of [el('review-desk'), el('desk-map-tools')]) root.addEventListener('click', e => {
    const { dataset } = e.target.closest('button') || {};
    if (!dataset) return;
    if (dataset.do) act(dataset.do);
    else if (dataset.answer) answer(Number(dataset.answer));
    else if (dataset.area !== undefined) pickArea(dataset.area);
    else if (dataset.kind) {
      kind = dataset.kind;
      render();
      el('desk-body').querySelector(`[data-kind="${kind}"]`).focus();
    }
  });
  document.addEventListener('keydown', e => {
    if (!active || e.ctrlKey || e.altKey || e.metaKey || e.target.closest('input,select,textarea,[contenteditable]') ||
        document.querySelector('dialog[open],.auth-overlay:not(.hidden),:popover-open')) return;
    const key = shortcutKey(e);
    const action = { n: 'forward', p: 'back', s: 'later' }[key];
    if (!action && !/^[123]$/.test(key) && key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (key === 'Escape') close();
    else if (action) act(action);
    else answer(Number(key) - 1);
  }, true);
  window.addEventListener('online', () => { if (active && unsent) resend(); });
  onLanguageChange(() => render());
}

export const reviewDesk = { setup, open, close, refresh, added, isOpen: () => active,
  coversMap: () => active && screen !== 'areas' };
