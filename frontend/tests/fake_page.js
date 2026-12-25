import { vi } from 'vitest';

// A small stand-in for a browser page, for scripts that fill their page on load.
// Every id exists; page.el(id) returns it, and page.fire(id, type) runs its listeners.
export function fakePage() {
  const make = () => {
    const listeners = {};
    return {
      dataset: {}, style: {}, attrs: {}, innerHTML: '', textContent: '', value: '', listeners,
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      setAttribute(name, value) { this.attrs[name] = value; },
      appendChild() {}, append() {}, remove() {}, focus() {}, scrollIntoView() {},
      querySelector: () => null, querySelectorAll: () => [], closest: () => null,
    };
  };
  const els = new Map();
  const el = id => {
    if (!els.has(id)) els.set(id, make());
    return els.get(id);
  };
  const fire = (target, type, event = {}) => {
    const { listeners } = typeof target === 'string' ? el(target) : target;
    return Promise.all((listeners[type] || []).map(fn => fn({ preventDefault() {}, ...event })));
  };
  const win = { ...make(), location: { hash: '', search: '', pathname: '/', origin: 'https://example.org' } };
  const doc = { ...make(), body: make(), documentElement: make(), createElement: make, getElementById: el };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  return { el, fire, make, win, doc };
}

// Lets settled promises run their callbacks.
export const settle = () => new Promise(resolve => setTimeout(resolve, 0));
