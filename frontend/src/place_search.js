// Finds mapped mosques by name for the command palette (top bar search, Ctrl+K).
import { ArabicText } from './arabic.js';

const keys = new WeakMap(); // properties -> { raw, name, all }

// Normalizing is the slow part, so it is done once per place and again only
// when an edit changes the name.
function keysOf(props) {
  const raw = `${props.name || ''}\n${props.name_en || ''}\n${props.addr_city || ''}`;
  let entry = keys.get(props);
  if (!entry || entry.raw !== raw) {
    const names = [props.name, props.name_en].filter(Boolean).map(n => ArabicText.normalize(n, true));
    const name = ` ${names.join(' | ')} `;
    entry = { raw, names, name, all: `${name}${ArabicText.normalize(props.addr_city, true)}` };
    keys.set(props, entry);
  }
  return entry;
}

export function distanceKm([lat1, lon1], [lat2, lon2]) {
  const rad = Math.PI / 180;
  const h = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Named places matching every word of the query, best match first and nearest to
 * `center` ([lat, lon]) among equals: many mosques share the same name.
 * Words like "مسجد" or "mosque" are ignored when the query has others.
 */
export function searchPlaces(places, query, center, limit = 8) {
  const phrase = ArabicText.normalize(query, true);
  if (phrase.length < 2) return [];
  const words = phrase.split(' ');
  const specific = words.filter(w => !ArabicText.GENERIC_NAME_WORDS.has(w));
  const wanted = specific.length ? specific : words;

  const found = [];
  for (const place of places) {
    const props = place.properties;
    if (!props.name && !props.name_en) continue;
    const { names, name, all } = keysOf(props);
    if (!wanted.every(w => all.includes(w))) continue;
    let rank = 4; // matched with the help of the city
    if (names.includes(phrase)) rank = 0;
    else if (name.includes(` ${phrase} `)) rank = 1;
    else if (wanted.every(w => name.includes(` ${w}`))) rank = 2;
    else if (wanted.every(w => name.includes(w))) rank = 3;
    const [lon, lat] = place.geometry.coordinates;
    found.push({ place, rank, km: distanceKm(center, [lat, lon]) });
  }
  return found.sort((a, b) => a.rank - b.rank || a.km - b.km).slice(0, limit);
}
