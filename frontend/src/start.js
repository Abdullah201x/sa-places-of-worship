// Beginner Onboarding Flow (/start)
import { escapeHtml } from './escape.js';
import './styles/fonts.css';
import './styles/page.css';
import './translations_static.js';
import practiceSign from './styles/signs/updating.svg';
import { currentLang, setLanguage, addTranslations, t } from './i18n.js';
import { ArabicText } from './arabic.js';
import { OsmApi, EditHistory } from './osm_api.js';
import { initAnalytics } from './analytics.js';
import { showToast } from './ui.js';
import { fixTarget } from './fix_target.js';

addTranslations({
  startTitle: ['ابدأ هنا: مسار المبتدئين | منارة', 'Start Here: Beginner Onboarding | Manara'],
  heroTitle: ['مسار المساهمين الجدد في 3 خطوات', 'New Contributor Path in 3 Steps'],
  heroSubtitle: [
    'ابدأ رحلتك في تحسين خريطة بيوت الله في المملكة: سجل دخولك، أصلح اسماً إنجليزياً واحداً مع الاقتراح الآلي، وتعرف على قواعد التوسيم.',
    'Begin your journey improving Saudi places of worship on OSM: sign in, fix one English name with automated transliteration, and learn tagging rules.'
  ],
  step1Title: ['الخطوة 1: تسجيل الدخول عبر OpenStreetMap', 'Step 1: Sign in with OpenStreetMap'],
  step2Title: ['الخطوة 2: تصحيح اسم إنجليزي مقترح', 'Step 2: Guided Fix with Transliteration'],
  step3Title: ['الخطوة 3: مبارك! أصلحت مسجداً في الخريطة', 'Step 3: Congratulations! First Mosque Fixed'],
  signedInAs: ['أنت مسجل الدخول باسم:', 'Signed in as:'],
  notSignedIn: ['لم تسجل الدخول بعد. قم بربط حسابك لحفظ تعديلاتك مباشرة على الخريطة.', 'Not signed in yet. Connect your OSM account to publish edits.'],
  loginBtnText: ['تسجيل الدخول عبر OpenStreetMap', 'Sign in with OpenStreetMap'],
  loadingQueue: ['جاري تجهيز قائمة المساجد المقترحة للتصحيح...', 'Loading curated beginner queue...'],
  noPlacesLeft: ['رائع! تم استعراض جميع المساجد المقترحة في هذه الجلسة.', 'Awesome! All suggested places in this session have been reviewed.'],
  suggestedNameLabel: ['الاسم الإنجليزي المقترح طبقاً للمعايير الوطنية (GASGI):', 'Suggested English Name per national standards (GASGI):'],
  acceptAndSaveBtn: ['قبول وحفظ التعديل في OSM', 'Accept & Save to OSM'],
  skipBtn: ['تخطي للمسجد التالي', 'Skip to next'],
  openInIdBtn: ['التحرير في محرر iD', 'Edit in iD'],
  savingEdit: ['جاري إرسال التعديل إلى OpenStreetMap...', 'Submitting edit to OpenStreetMap...'],
  saveSuccessText: ['تم إرسال تعديلك بنجاح إلى خريطة الشارع المفتوحة!', 'Your edit was published successfully to OpenStreetMap!'],
  nextStepsHeading: ['ماذا بعد ذلك؟', 'What to do next?'],
  viewRuleLinkText: ['تعرف على وسم name:en في دليل الوسوم ←', 'Learn more about name:en in Tag Directory ←'],
  exploreQaLinkText: ['انتقل إلى قائمة الجودة الكاملة (/qa) ←', 'Explore full QA Queue (/qa) ←'],
  nameAlreadyAdded: ['أضاف شخص آخر اسماً إنجليزياً لهذا المسجد بالفعل، فلم نرفع شيئاً. ننتقل إلى المسجد التالي.', 'Someone already added an English name for this mosque, so nothing was uploaded. Moving on to the next one.'],
  placeChanged: ['تغيّر هذا المسجد على OpenStreetMap منذ إعداد القائمة، فلم نرفع شيئاً. ننتقل إلى المسجد التالي.', 'This mosque changed on OpenStreetMap since the list was prepared, so nothing was uploaded. Moving on to the next one.'],
  savedNext: ['حُفظ «{name}» في OpenStreetMap. عدد المساجد التي سمّيتها الآن: {n}', 'Saved “{name}” to OpenStreetMap. Mosques you have named now: {n}'],
  sandboxBadge: ['وضع تدريب تجريبي (وضع قراءة فقط - الحفظ الفعلي معطل)', 'Practice Sandbox Mode (Read-only demo - live saving disabled)'],
});

export let easyQueue = [];
export let currentIndex = 0;

const isArabicOnly = text => /\p{Script=Arabic}/u.test(text) && !/\p{Script=Latin}/u.test(text);

export function filterEasyQueue(places) {
  return (places || []).filter(f => {
    const p = f.properties || f;
    const arName = (p.name_original || p['name:ar'] || p.name || '').trim();
    // A Latin name has nothing to transliterate: the engine would mangle it.
    if (!isArabicOnly(arName) || !ArabicText.suggestEnglishName(arName)) return false;
    // This page only adds a missing name:en, so any existing tag rules the place out.
    // name_en alone may be the pipeline's fallback rather than a real tag.
    if ((p.name_en_original || '').trim()) return false;
    const enName = (p['name:en'] || p.name_en || '').trim();
    return !enName || enName.toLowerCase() === 'mosque' || enName === arName || enName === p.name;
  });
}

// Queue items from /api/v1/issues rows. Rows without the target's version are
// dropped: without it a change made since the snapshot could not be detected.
export function buildQueue(issues) {
  return filterEasyQueue(issues).map(i => ({
    target: fixTarget(i, { target: 'poi' }),
    osm_id: i.osm_id,
    name: (i.name_original || i.name).trim(),
    region_name: i.region_name || '',
    coordinates: i.coordinates || [46.6753, 24.7136],
    isSandbox: false,
  })).filter(i => i.target.id && i.target.expectedVersion);
}

// Adds name:en to the live object, never replacing one. Resolves to 'success',
// 'exists' (someone already added name:en) or 'changed' (edited since the queue
// was built); only 'success' uploads anything.
export async function saveEnglishName(item, nameEn) {
  const { results } = await OsmApi.applyEdits([{
    ...item.target,
    label: item.name,
    edits: { setIfMissing: { 'name:en': nameEn } },
  }], {
    comment: `Add English name (${nameEn}) for ${item.name} #sa-worship-map`,
    source: 'translating',
  });
  const result = results[0];
  if (result.status === 'success') return 'success';
  // Adding name:en bumps the version, so it usually shows up as a conflict.
  if (result.status === 'unchanged' || (result.status === 'conflict' && result.oldTags?.['name:en'])) return 'exists';
  if (result.status === 'conflict') return 'changed';
  throw new Error(result.error || result.status);
}

function checkAuthStatus() {
  const token = OsmApi.token();
  const username = OsmApi.userName();

  const node1 = document.getElementById('step-node-1');
  const authBox = document.getElementById('auth-status-container');

  if (token) {
    if (node1) node1.classList.add('completed');
    if (authBox) {
      authBox.innerHTML = `
        <div class="user-status-text">
          <span>${escapeHtml(currentLang === 'ar' ? 'أنت مسجل الدخول باسم:' : 'Signed in as:')}</span>
          <strong>@${escapeHtml(username || 'mapper')}</strong>
        </div>
      `;
    }
  } else {
    if (authBox) {
      authBox.innerHTML = `
        <div class="user-status-text">
          <span>${escapeHtml(currentLang === 'ar' ? 'لم تسجل الدخول بعد. قم بربط حسابك لحفظ تعديلاتك مباشرة على الخريطة.' : 'Not signed in yet. Connect your account to publish edits directly.')}</span>
        </div>
        <button type="button" id="btn-osm-login" class="osm-login-btn">
          ${escapeHtml(currentLang === 'ar' ? 'تسجيل الدخول عبر OpenStreetMap' : 'Sign in with OpenStreetMap')}
        </button>
      `;
      document.getElementById('btn-osm-login')?.addEventListener('click', () => {
        OsmApi.startLogin({ returnHash: '#step-2' });
      });
    }
  }
}

const PAGE_SIZE = 100;
const REFILL_AT = 5; // fetch more when this few are left
const seen = new Set(); // "type/id" of every object already offered or edited
let loadingMore = null;
let savedCount = 0;

// Queue items not offered yet; records them in `offered`.
export function newItems(issues, offered) {
  return buildQueue(issues).filter(({ target }) => {
    const ref = `${target.type}/${target.id}`;
    return !offered.has(ref) && offered.add(ref);
  });
}

// Adds a random sample to the queue, so people who start together are not all
// sent to the same mosque. Concurrent callers share one request.
function loadMore() {
  loadingMore ??= (async () => {
    try {
      // The published data is a day old: leave out what this browser has edited since.
      EditHistory.list().forEach(edit => (edit.items || []).forEach(({ ref }) => seen.add(ref)));
      const res = await fetch(`/api/v1/issues?rule_id=missing_name_en&limit=${PAGE_SIZE}&order=random`, { cache: 'no-store' });
      if (res.ok) easyQueue.push(...newItems((await res.json()).issues, seen));
    } catch (err) {
      console.warn('Failed to load places for start queue from API:', err);
    } finally {
      loadingMore = null;
    }
  })();
  return loadingMore;
}

async function nextItem() {
  currentIndex++;
  if (!easyQueue[0].isSandbox && easyQueue.length - currentIndex <= REFILL_AT) {
    const more = loadMore();
    if (currentIndex >= easyQueue.length) {
      renderCurrentQueueItem();
      await more;
    }
  }
  renderCurrentQueueItem();
  // The button that was pressed is gone, and the keyboard focus with it.
  if (document.activeElement === document.body) {
    document.querySelector('#queue-container h3')?.focus({ preventScroll: true });
  }
}

async function loadBeginnerQueue() {
  const container = document.getElementById('queue-container');
  if (!container) return;

  container.innerHTML = `<p>${escapeHtml(currentLang === 'ar' ? 'جاري تجهيز قائمة المساجد المقترحة للتصحيح...' : 'Loading curated beginner queue...')}</p>`;

  await loadMore();

  // Fallback demo queue strictly as an explicit practice sandbox (no fake OSM IDs saved to OSM)
  if (easyQueue.length === 0) {
    easyQueue = [
      {
        osm_type: 'way',
        osm_id: null,
        name: 'جامع الملك فهد',
        name_en: '',
        region_name: currentLang === 'ar' ? 'منطقة الرياض' : 'Riyadh Region',
        coordinates: [46.6753, 24.7136],
        isSandbox: true,
      },
      {
        osm_type: 'node',
        osm_id: null,
        name: 'مسجد التقوى',
        name_en: '',
        region_name: currentLang === 'ar' ? 'منطقة مكة المكرمة' : 'Makkah Region',
        coordinates: [39.1825, 21.5433],
        isSandbox: true,
      }
    ];
  }

  renderCurrentQueueItem();
}

function renderCurrentQueueItem() {
  const container = document.getElementById('queue-container');
  if (!container) return;

  if (currentIndex >= easyQueue.length && loadingMore) {
    container.innerHTML = `<p>${escapeHtml(t('loadingQueue'))}</p>`;
    return;
  }

  if (currentIndex >= easyQueue.length) {
    container.innerHTML = `
      <div class="success-banner">
        <h3 tabindex="-1">${escapeHtml(currentLang === 'ar' ? 'رائع جداً!' : 'Awesome Job!')}</h3>
        <p>${escapeHtml(currentLang === 'ar' ? 'تم استعراض جميع المساجد المقترحة في هذه الجلسة.' : 'All curated beginner queue mosques have been reviewed.')}</p>
        <a href="/qa" class="action-btn-primary">
          ${escapeHtml(currentLang === 'ar' ? 'انتقل إلى قائمة الجودة الكاملة (/qa)' : 'Explore full QA Queue (/qa)')}
        </a>
      </div>
    `;
    return;
  }

  const item = easyQueue[currentIndex];
  const arName = (item.name || '').trim();
  // Drawn again on a language change: keep what was typed, and a save under way.
  const suggestedEn = item.draft ?? (ArabicText.suggestEnglishName(arName) || 'Mosque');
  const osmId = item.osm_id != null ? String(item.osm_id) : (currentLang === 'ar' ? 'تدريب تجريبي' : 'Practice Sandbox');
  const city = item.region_name || (currentLang === 'ar' ? 'المملكة العربية السعودية' : 'Saudi Arabia');
  const coords = item.coordinates || [46.6753, 24.7136];
  const [lon, lat] = coords;
  const isSandbox = !!item.isSandbox;

  const idEditUrl = item.osm_id != null
    ? `https://www.openstreetmap.org/edit?editor=id#map=17/${lat}/${lon}`
    : '#';

  const sandboxNotice = isSandbox
    ? `<div class="queue-notice">
        <img src="${practiceSign}" alt="" width="34"> <span>${escapeHtml(currentLang === 'ar' ? 'وضع تدريب تجريبي (وضع قراءة فقط - الحفظ الفعلي معطل)' : 'Practice Sandbox Mode (Read-only demo - live saving disabled)')}</span>
      </div>`
    : '';

  container.innerHTML = `
    <div class="queue-item-card">
      ${sandboxNotice}
      <div class="queue-place-header">
        <h3 class="queue-place-name" tabindex="-1">${escapeHtml(arName)}</h3>
        <span class="queue-place-meta">${escapeHtml(city)} (ID: ${escapeHtml(osmId)})</span>
      </div>

      <div class="suggestion-box">
        <div class="suggestion-label">
          ${escapeHtml(currentLang === 'ar' ? 'الاسم الإنجليزي المقترح طبقاً للمعايير الوطنية (GASGI):' : 'Suggested English Name per national standards (GASGI):')}
        </div>
        <div class="suggestion-input-wrapper">
          <input type="text" id="input-suggested-name" aria-label="${escapeHtml(currentLang === 'ar' ? 'الاسم الإنجليزي المقترح' : 'Suggested English name')}" value="${escapeHtml(suggestedEn)}" />
        </div>
      </div>

      <div class="tag-diff-preview">
        <div>&nbsp;&nbsp;name = ${escapeHtml(arName)}</div>
        <div class="diff-add">+ name:en = <span id="preview-diff-val">${escapeHtml(suggestedEn)}</span></div>
      </div>

      <div class="queue-actions-row">
        <button type="button" id="btn-accept-save" class="action-btn-primary">
          ${escapeHtml(currentLang === 'ar' ? (isSandbox ? 'إكمال التجربة (تجريبي)' : 'قبول وحفظ التعديل في OSM') : (isSandbox ? 'Complete Practice (Demo)' : 'Accept & Save to OSM'))}
        </button>
        <button type="button" id="btn-skip-item" class="action-btn-secondary">
          ${escapeHtml(currentLang === 'ar' ? 'تخطي للمسجد التالي' : 'Skip to next')}
        </button>
        ${!isSandbox ? `
        <a href="${escapeHtml(idEditUrl)}" target="_blank" rel="noopener noreferrer" class="action-btn-secondary">
          ${escapeHtml(currentLang === 'ar' ? 'التحرير في محرر iD' : 'Edit in iD')}
        </a>` : ''}
      </div>
    </div>
  `;

  const input = document.getElementById('input-suggested-name');
  const preview = document.getElementById('preview-diff-val');
  if (input && preview) {
    input.addEventListener('input', () => {
      item.draft = input.value;
      preview.textContent = input.value.trim();
    });
  }

  const saveBtn = document.getElementById('btn-accept-save');
  const showSaving = () => {
    saveBtn.disabled = true;
    saveBtn.textContent = currentLang === 'ar' ? 'جاري إرسال التعديل...' : 'Submitting edit...';
  };
  if (item.saving) showSaving();

  document.getElementById('btn-skip-item')?.addEventListener('click', nextItem);

  saveBtn?.addEventListener('click', async () => {
    const finalNameEn = input ? input.value.trim() : suggestedEn;
    if (!finalNameEn) return;

    if (isSandbox) {
      showSuccessState(finalNameEn, arName, true);
      return;
    }

    const token = OsmApi.token();
    if (!token) {
      showToast(
        currentLang === 'ar'
          ? 'يرجى تسجيل الدخول بحساب OpenStreetMap في الخطوة 1 أولاً لنتمكن من حفظ تعديلك!'
          : 'Please sign in with OpenStreetMap in Step 1 first to save your edit!',
        'warning'
      );
      return;
    }

    item.saving = true;
    showSaving();

    try {
      const outcome = await saveEnglishName(item, finalNameEn);
      if (outcome === 'success') {
        savedCount++;
        if (savedCount === 1) showSuccessState(finalNameEn, arName);
        else showToast(t('savedNext', { name: finalNameEn, n: savedCount }));
        // The user may have skipped ahead while the upload was running.
        if (easyQueue[currentIndex] === item) nextItem();
        return;
      }
      showToast(t(outcome === 'exists' ? 'nameAlreadyAdded' : 'placeChanged'), 'warning');
      // The user may have skipped ahead while the check was running.
      if (easyQueue[currentIndex] === item) nextItem();
    } catch (err) {
      console.error('OSM upload error:', err);
      showToast(
        currentLang === 'ar'
          ? `فشل حفظ التعديل في OSM: ${err.message || 'خطأ غير معروف'}`
          : `Failed to save edit to OSM: ${err.message || 'Unknown error'}`,
        'error'
      );
      item.saving = false;
      if (easyQueue[currentIndex] === item) renderCurrentQueueItem();
    }
  });
}

function showSuccessState(enName, arName, isPractice = false) {
  if (!isPractice) {
    document.getElementById('step-node-2')?.classList.add('completed');
    document.getElementById('step-node-3')?.classList.add('active', 'completed');
  }

  const container = document.getElementById('step-3-container');
  if (container) {
    document.getElementById('step-3-published').hidden = isPractice;
    document.getElementById('step-3-practice').hidden = !isPractice;
    document.getElementById(isPractice ? 'practice-place-name' : 'success-place-name').textContent = `${arName} (\u2068${enName}\u2069)`;
    container.style.display = 'block';
    container.scrollIntoView({ behavior: 'smooth' });
  }
}

if (typeof document !== 'undefined') {
  document.getElementById('btn-toggle-lang')?.addEventListener('click', () => {
    setLanguage(currentLang === 'ar' ? 'en' : 'ar');
    checkAuthStatus();
    renderCurrentQueueItem();
  });

  document.getElementById('btn-fix-another')?.addEventListener('click', () => {
    document.getElementById('queue-container')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // Complete OAuth callback if redirected from OSM
  if (typeof window !== 'undefined' && window.location?.search?.includes('code=')) {
    OsmApi.handleCallback().then(() => {
      checkAuthStatus();
    }).catch(() => {});
  }

  // Init
  setLanguage(currentLang);
  checkAuthStatus();
  loadBeginnerQueue();
  initAnalytics();
}
