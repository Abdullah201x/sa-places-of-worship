import { beforeEach, describe, expect, it, vi } from 'vitest';

// Enough of a page for the changes table: elements by id, rows as plain objects.
const element = () => {
  const classes = new Set(['hidden']);
  return {
    rows: [], textContent: '', listeners: {}, value: 'all',
    classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
    set innerHTML(v) { this.html = v; if (!v) this.rows = []; },
    setAttribute() {}, appendChild(row) { this.rows.push(row); },
    addEventListener(type, fn) { this.listeners[type] = fn; },
  };
};
const change = id => ({ id, kind: 'created', osm_type: 'node', osm_id: id, name: `Mosque ${id}` });
const settle = () => new Promise(resolve => setImmediate(resolve));

let elements, keydown, poll, answer, asked, triaged, view;
beforeEach(async () => {
  elements = {};
  asked = [];
  triaged = [];
  vi.stubGlobal('localStorage', { getItem: () => 'en', setItem() {} });
  vi.stubGlobal('document', {
    hidden: false,
    getElementById: id => (id.startsWith('changes-') ? elements[id] ??= element() : null),
    querySelectorAll: () => [],
    createElement: element,
    addEventListener: (type, fn) => { if (type === 'keydown') keydown = fn; },
  });
  vi.stubGlobal('setInterval', fn => { poll = fn; });
  vi.resetModules();
  view = await import('../src/changes_view.js');
  view.setupChangesWorkspace({
    fetchChanges: async since => { asked.push(since); return answer(since); },
    onTriageChange: (ch, status) => { triaged.push([ch.id, status]); return true; },
  });
});
const names = () => elements['changes-table-body'].rows.map(r => r.html.match(/Mosque (\d+)/)?.[1]);
const press = (key, extra = {}) => {
  const e = { key, code: `Key${key.toUpperCase()}`, target: { tagName: 'BODY' }, preventDefault: vi.fn(), ...extra };
  keydown(e);
  return e;
};

describe('Changes workspace', () => {
  it('counts and shows a new change once, however many polls pass', async () => {
    answer = since => [3, 2, 1].filter(id => id > (since || 0)).map(change).filter(c => since || c.id < 3);
    view.openChangesWorkspace();
    await settle();
    expect(names()).toEqual(['2', '1']);
    for (let i = 0; i < 3; i++) { poll(); await settle(); }
    expect(elements['changes-new-bar'].textContent).toMatch(/^1 /);
    press('.');
    expect(names()).toEqual(['3', '2', '1']);
    expect(asked).toEqual([undefined, 2, 3, 3]);
  });

  it('drops the waiting changes when the full list is loaded again', async () => {
    answer = since => (since ? [change(3)] : [change(2)]);
    view.openChangesWorkspace();
    await settle();
    poll();
    await settle();
    view.closeChangesWorkspace();
    answer = () => [change(3), change(2)];
    view.openChangesWorkspace();
    await settle();
    expect(elements['changes-new-bar'].classList.contains('hidden')).toBe(true);
    press('.');
    expect(names()).toEqual(['3', '2']);
  });

  it('says the load failed instead of showing no changes, and tries again', async () => {
    answer = () => null;
    view.openChangesWorkspace();
    await settle();
    expect(elements['changes-table-body'].rows[0].html).not.toMatch(/No changes match|لا توجد تغييرات/);
    answer = () => [change(1)];
    poll();
    await settle();
    expect(names()).toEqual(['1']);
  });

  it('leaves browser shortcuts and focused buttons alone', async () => {
    answer = () => [change(1)];
    view.openChangesWorkspace();
    await settle();
    for (const key of ['a', 'r', 'c']) {
      expect(press(key, { ctrlKey: true }).preventDefault).not.toHaveBeenCalled();
      expect(press(key, { metaKey: true }).preventDefault).not.toHaveBeenCalled();
    }
    expect(triaged).toEqual([]);
    expect(press('Enter', { target: { tagName: 'BUTTON' } }).preventDefault).not.toHaveBeenCalled();
    press('r');
    expect(triaged).toEqual([[1, 'flagged']]);
  });
});
