// Manara Field: Lightweight Mobile On-The-Ground Resurvey Mode
// Rapid tap-based amenities survey (women's facilities, wheelchair access, mosque or prayer hall).
import { currentLang } from './i18n.js';
import { escapeHtml } from './escape.js';
import { EditBatch, createBatchEditItem } from './editing.js';

// How far from the mapper field mode looks for places, in meters.
export const FIELD_RADIUS_M = 500;

export function computeHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000; // Earth radius in meters
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function findNearbyPlaces(places, userLat, userLon, maxDist = FIELD_RADIUS_M) {
  if (!Array.isArray(places)) return [];
  const nearby = [];

  for (const place of places) {
    let lat, lon;
    if (place.geometry && place.geometry.coordinates) {
      lon = place.geometry.coordinates[0];
      lat = place.geometry.coordinates[1];
    } else if (place.lat !== undefined && place.lon !== undefined) {
      lat = place.lat;
      lon = place.lon;
    } else {
      continue;
    }

    const dist = computeHaversineDistance(userLat, userLon, lat, lon);
    if (dist <= maxDist) {
      nearby.push({
        ...place,
        distanceMeters: dist,
        lat,
        lon
      });
    }
  }

  return nearby.sort((a, b) => a.distanceMeters - b.distanceMeters);
}

export const SURVEY_QUESTIONS = [
  {
    id: 'female_prayer_room',
    title: { ar: 'مصلى النساء', en: "Women's Prayer Room" },
    prompt: {
      ar: 'هل يتوفر مدخل أو مصلى مخصص للنساء؟',
      en: "Is there a dedicated women's prayer room or entrance?"
    },
    options: [
      { id: 'yes', label: { ar: '✓ متوفر', en: '✓ Available' }, value: 'yes' },
      { id: 'no', label: { ar: '✕ غير متوفر', en: '✕ None' }, value: 'no' }
    ]
  },
  {
    id: 'wheelchair_access',
    title: { ar: 'دخول الكراسي المتحركة', en: 'Wheelchair Accessibility' },
    prompt: {
      ar: 'هل المدخل وقاعة الصلاة مهيأة للكراسي المتحركة؟',
      en: 'Is the prayer hall wheelchair accessible without steps?'
    },
    options: [
      { id: 'yes', label: { ar: '✓ مهيأ بالكامل', en: '✓ Fully Accessible' }, value: 'yes' },
      { id: 'limited', label: { ar: 'وصول جزئي', en: 'Limited' }, value: 'limited' },
      { id: 'no', label: { ar: '✕ غير مهيأ (درج)', en: '✕ Inaccessible' }, value: 'no' }
    ]
  },
  {
    id: 'place_of_worship_type',
    title: { ar: 'نوع المكان', en: 'Type of Place' },
    prompt: {
      ar: 'هل هذا المكان مسجد أم مصلى؟',
      en: 'Is this a mosque or a prayer hall (musalla)?'
    },
    options: [
      { id: 'mosque', label: { ar: 'مسجد', en: 'Mosque' }, value: 'mosque' },
      { id: 'musalla', label: { ar: 'مصلى', en: 'Prayer Hall (Musalla)' }, value: 'musalla' }
    ]
  }
];

export function queueSurveyAnswer(place, questionId, value) {
  const item = createBatchEditItem(place.properties, questionId, value, 'survey');
  if (!item) return false;
  return EditBatch.set(item);
}

// The answer waiting in the batch for this question, or null.
export function queuedSurveyAnswer(place, questionId) {
  const question = SURVEY_QUESTIONS.find(q => q.id === questionId);
  const target = createBatchEditItem(place.properties, questionId, null, 'survey');
  if (!question || !target) return null;
  const queued = EditBatch.items().find(i => i.type === target.type && i.id === target.id && i.fixId === questionId);
  const values = Object.values(queued?.edits?.set || {});
  return question.options.find(o => values.includes(o.value))?.value ?? null;
}

export function renderFieldSurveyorUI(containerEl, userLat, userLon, nearbyPlaces, onSelectPlace) {
  if (!containerEl) return;
  const isAr = currentLang === 'ar';

  if (!nearbyPlaces || nearbyPlaces.length === 0) {
    containerEl.innerHTML = `
      <div class="field-empty">
        <h2>${isAr ? `لا توجد مساجد مرصودة ضمن ${FIELD_RADIUS_M} متر` : `No mapped mosques within ${FIELD_RADIUS_M}m`}</h2>
        <p>
          ${isAr ? 'يمكنك استخدام خيار "إضافة مسجد" لتوثيق هذا الموقع إذا كنت أمام دار عبادة غير مسجلة.' : 'You can use "Add Mosque" if you are at an unmapped place of worship.'}
        </p>
      </div>
    `;
    return;
  }

  const placesHtml = nearbyPlaces.map((p, index) => {
    const props = p.properties || {};
    const name = (isAr ? props.name : props.name_en) || props.name || props.name_en || (isAr ? 'مسجد غير مسمى' : 'Unnamed Mosque');
    const dist = `${p.distanceMeters}m`;

    const questionsHtml = SURVEY_QUESTIONS.map(q => {
      const qTitle = isAr ? q.title.ar : q.title.en;
      const qPrompt = isAr ? q.prompt.ar : q.prompt.en;

      const answer = queuedSurveyAnswer(p, q.id);
      const optsHtml = q.options.map(opt => {
        const optLabel = isAr ? opt.label.ar : opt.label.en;
        const current = opt.value === answer;
        return `
          <button type="button" class="field-opt-btn${current ? ' active' : ''}" aria-pressed="${current}" data-place-index="${index}" data-q-id="${q.id}" data-val="${opt.value}">
            ${optLabel}
          </button>
        `;
      }).join('');

      return `
        <div class="field-question-row">
          <h4>${qTitle}</h4>
          <p>${qPrompt}</p>
          <div class="field-options">
            ${optsHtml}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="field-place-card">
        <div class="field-place-head">
          <h3 dir="auto">${escapeHtml(name)}</h3>
          <span>${dist}</span>
        </div>
        ${questionsHtml}
      </div>
    `;
  }).join('');

  containerEl.innerHTML = `
    <div class="field-surveyor-header">
      <h2>${isAr ? 'المسح الميداني الذكي (منارة فيلد)' : 'Smart Field Surveyor (Manara Field)'}</h2>
      <p>
        ${isAr ? `تم العثور على ${nearbyPlaces.length} مساجد ضمن نطاق ${FIELD_RADIUS_M}م من موقعك.` : `Found ${nearbyPlaces.length} mosques within ${FIELD_RADIUS_M}m of your location.`}
      </p>
    </div>
    <div class="field-places-list">
      ${placesHtml}
    </div>
  `;

  // Attach button event listeners
  containerEl.querySelectorAll('.field-opt-btn').forEach(btn => {
    // OSM nodes, ways and relations can share a numeric ID. Bind the rendered card.
    const place = nearbyPlaces[btn.getAttribute('data-place-index')];
    btn.addEventListener('click', () => {
      const qId = btn.getAttribute('data-q-id');
      const val = btn.getAttribute('data-val');
      if (place && queueSurveyAnswer(place, qId, val)) {
        btn.parentElement.querySelectorAll('.field-opt-btn').forEach(other => {
          other.classList.toggle('active', other === btn);
          other.setAttribute('aria-pressed', String(other === btn));
        });
      }
    });
  });
}
