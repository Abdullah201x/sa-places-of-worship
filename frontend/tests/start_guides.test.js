import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ArabicText } from '../src/arabic.js';
import { buildQueue, filterEasyQueue, newItems, saveEnglishName } from '../src/start.js';
import { OsmApi } from '../src/osm_api.js';

describe('Beginner Onboarding (/start) Easy Queue Filter', () => {
  const samplePlaces = [
    {
      properties: {
        name: 'جامع الملك فهد',
        name_en: 'Mosque', // placeholder to fix
        amenity: 'place_of_worship'
      }
    },
    {
      properties: {
        name: 'مسجد التقوى',
        name_en: '', // missing to fix
        amenity: 'place_of_worship'
      }
    },
    {
      properties: {
        name: 'مسجد', // generic name, should NOT be in easy queue
        name_en: 'Mosque',
        amenity: 'place_of_worship'
      }
    },
    {
      properties: {
        name: 'جامع الراجحي',
        name_en: 'Al Rajhi Grand Mosque', // already fixed, should NOT be in queue
        amenity: 'place_of_worship'
      }
    }
  ];

  it('filters only named mosques lacking English transliteration', () => {
    const queue = filterEasyQueue(samplePlaces);
    expect(queue).toHaveLength(2);
    expect(queue[0].properties.name).toBe('جامع الملك فهد');
    expect(queue[1].properties.name).toBe('مسجد التقوى');
  });

  it('produces UNGEGN-compliant suggestions for queued places', () => {
    const queue = filterEasyQueue(samplePlaces);
    const place1 = queue[0];
    const suggestion1 = ArabicText.suggestEnglishName(place1.properties.name);
    expect(suggestion1).toBe('King Fahd Grand Mosque');

    const place2 = queue[1];
    const suggestion2 = ArabicText.suggestEnglishName(place2.properties.name);
    expect(suggestion2).toBe('Al-Taqwa Mosque');
  });
});

describe('Beginner queue from /api/v1/issues', () => {
  const issue = { osm_type: 'way', osm_id: 10, version: 3, name: 'مسجد التقوى', name_original: 'مسجد التقوى', name_en: 'مسجد التقوى', name_en_original: '' };

  it('offers only Arabic-script names without Latin letters', () => {
    const names = ['Al Munirah (Omar bin Al Khattab) Mosque', 'مسجد التقوى Al Taqwa', 'مسجد التقوى'];
    expect(buildQueue(names.map(n => ({ ...issue, name: n, name_original: n }))).map(i => i.name)).toEqual(['مسجد التقوى']);
  });

  it('leaves out places that already carry any name:en tag', () => {
    expect(buildQueue([{ ...issue, name_en_original: 'Mosque' }, { ...issue, name_en_original: 'مسجد التقوى' }])).toEqual([]);
  });

  it('targets the merged POI node with its own version, otherwise the place', () => {
    const [plain, merged] = buildQueue([issue, { ...issue, poi_node_id: 99, poi_node_version: 7 }]);
    expect(plain.target).toEqual({ type: 'way', id: 10, expectedVersion: 3 });
    expect(merged.target).toEqual({ type: 'node', id: 99, expectedVersion: 7 });
  });

  it('never offers a place twice, or one this browser already edited', () => {
    const offered = new Set(['way/11']);
    const page = [10, 11, 12, 10].map(osm_id => ({ ...issue, osm_id }));
    expect(newItems(page, offered).map(i => i.osm_id)).toEqual([10, 12]);
    expect(newItems(page, offered)).toEqual([]);
  });

  it('drops places whose target version is unknown', () => {
    expect(buildQueue([{ ...issue, version: null }, { ...issue, poi_node_id: 99, poi_node_version: null }])).toEqual([]);
  });
});

describe('saveEnglishName', () => {
  afterEach(() => vi.restoreAllMocks());
  const item = { name: 'مسجد التقوى', target: { type: 'node', id: 99, expectedVersion: 7 } };
  function live(tags, version) {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
    vi.stubGlobal('document', { dispatchEvent() {} });
    vi.spyOn(OsmApi, 'canEdit').mockReturnValue(true);
    vi.spyOn(OsmApi, 'fetchElement').mockResolvedValue({ tags, version });
    vi.spyOn(OsmApi, 'closeChangeset').mockResolvedValue();
    vi.spyOn(OsmApi, 'reportEdit').mockResolvedValue();
    return {
      open: vi.spyOn(OsmApi, 'openChangeset').mockResolvedValue(5),
      upload: vi.spyOn(OsmApi, '_uploadElement').mockResolvedValue(8),
    };
  }
  afterEach(() => vi.unstubAllGlobals());

  it('adds a missing name:en to the target', async () => {
    const { upload } = live({ name: item.name }, 7);
    expect(await saveEnglishName(item, 'Al-Taqwa Mosque')).toBe('success');
    expect(upload.mock.calls[0].slice(1, 3)).toEqual(['node', 99]);
    expect(upload.mock.calls[0][4]).toEqual({ name: item.name, 'name:en': 'Al-Taqwa Mosque' });
  });

  it.each([
    ['exists', 'added since the snapshot', { 'name:en': 'Taqwa' }, 8],
    ['exists', 'present at the same version', { 'name:en': 'Taqwa' }, 7],
    ['changed', 'renamed since the snapshot', { name: 'مسجد النور' }, 8],
  ])('reports "%s" and uploads nothing when %s', async (outcome, _, tags, version) => {
    const { open, upload } = live(tags, version);
    expect(await saveEnglishName(item, 'Al-Taqwa Mosque')).toBe(outcome);
    expect(open).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });
});

describe('Documentation Guides (/guides)', () => {
  const root = path.resolve(__dirname, '../../content/guides');
  const requiredGuides = [
    'names-and-transliteration.md',
    'outlines-vs-nodes.md',
    'josm-setup.md',
    'review-etiquette.md'
  ];

  it('contains all 4 required markdown guides', () => {
    requiredGuides.forEach(file => {
      const fullPath = path.join(root, file);
      expect(fs.existsSync(fullPath)).toBe(true);
      const content = fs.readFileSync(fullPath, 'utf8');
      expect(content).toContain('Arabic');
      expect(content).toContain('English');
    });
  });

  it('validates guide contents contain essential guidelines', () => {
    const namesContent = fs.readFileSync(path.join(root, 'names-and-transliteration.md'), 'utf8');
    expect(namesContent).toContain('Grand Mosque');
    expect(namesContent).toContain('Al-');

    const outlinesContent = fs.readFileSync(path.join(root, 'outlines-vs-nodes.md'), 'utf8');
    expect(outlinesContent).toContain('building=mosque');
    expect(outlinesContent).toContain('duplicate_poi');

    const josmContent = fs.readFileSync(path.join(root, 'josm-setup.md'), 'utf8');
    expect(josmContent).toContain('8111');
    expect(josmContent).toContain('Remote Control');
  });
});
