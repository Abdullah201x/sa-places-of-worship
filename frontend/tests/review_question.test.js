import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { questionFor } from '../src/review_question.js';

const { rules } = JSON.parse(readFileSync(new URL('../../content/qa_rules.json', import.meta.url), 'utf8'));
const place = { kind: 'qa', props: {} };
const others = [
  { kind: 'change', props: { kind: 'deleted' } }, { kind: 'change', props: { kind: 'modified' } },
  { kind: 'ai', props: {} }, { kind: 'wiki', props: {} }, { kind: 'gap' },
];
const name = ['مسجد النور', 'Al-Noor Mosque'];

function check(q) {
  expect(q.answers.length).toBeGreaterThan(1);
  expect(q.answers.length).toBeLessThan(4);
  for (const pair of [q.ask, q.hint, q.todo, ...q.answers.map(a => a.text)].filter(Boolean)) {
    expect(pair).toHaveLength(2);
    expect(pair[0]).toMatch(/[\u0600-\u06ff]/);
    expect(pair[1]).toMatch(/[A-Za-z]/);
    expect(pair[1]).not.toMatch(/undefined/);
  }
  // Nobody has to guess, and every answer means something to the server.
  expect(q.answers.at(-1).save).toBe('unsure');
  expect(q.answers.every(a => ['confirmed', 'dismissed', 'unsure'].includes(a.save))).toBe(true);
}

describe('review questions', () => {
  it.each(rules.map(r => r.id))('asks its own question about %s', id => {
    const q = questionFor(place, id);
    check(q);
    expect(q.ask[1]).not.toBe(questionFor(place, 'no_such_rule', { issueTitle: ['خطأ', 'Problem'] }).ask[1]);
  });

  it('asks about every other kind of task', () => {
    for (const task of others) check(questionFor(task, null, { name }));
    expect(questionFor(others[3], null, { name }).ask).toEqual(['هل يقع «مسجد النور» هنا فعلاً؟', 'Is “Al-Noor Mosque” really here?']);
  });

  it('offers the suggested English name and a way to write another', () => {
    const q = questionFor(place, 'missing_name_en', { suggestedName: 'Al-Noor Mosque' });
    check(q);
    expect(q.ask[1]).toContain('Al-Noor Mosque');
    expect(q.answers.map(a => a.next)).toEqual(['edit', 'edit-other', undefined]);
  });

  it('falls back to the title of a rule it does not know', () => {
    const q = questionFor(place, 'brand_new_rule', { issueTitle: ['خطأ جديد', 'A new problem'] });
    check(q);
    expect(q.hint[1]).toBe('A new problem');
  });
});
