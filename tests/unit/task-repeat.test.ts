import assert from 'node:assert/strict';
import test from 'node:test';
import { nextOccurrence } from '../../lib/tasks/repeat';
import { likelySame, sameTitle } from '../../lib/tasks/similar';

test('a repeating item keeps its clock time across a clock change and skips weekends for weekdays', () => {
  const tz = 'Europe/London';
  // Saturday 24 Oct 2026, 09:00 in London (BST); clocks go back that night.
  const next = nextOccurrence(new Date('2026-10-24T08:00:00Z'), 'daily', new Date('2026-10-24T10:00:00Z'), tz);
  assert.equal(next.toISOString(), '2026-10-25T09:00:00.000Z');
  const weekday = nextOccurrence(new Date('2026-12-18T09:00:00Z'), 'weekdays', new Date('2026-12-18T10:00:00Z'), tz);
  assert.equal(weekday.toISOString(), '2026-12-21T09:00:00.000Z');
  const overdue = nextOccurrence(new Date('2026-09-02T09:00:00Z'), 'weekly', new Date('2026-12-23T12:00:00Z'), tz);
  assert.equal(overdue.toISOString(), '2026-12-30T10:00:00.000Z');
});

test('the same to-do said twice is recognised, different ones are not', () => {
  assert.ok(sameTitle('Evening walk at 7pm', 'Evening walk'));
  assert.ok(likelySame('proper evening walk', 'Evening walk'));
  assert.ok(!likelySame('Morning walk', 'Evening walk'));
  assert.ok(!likelySame('walk', 'walk the neighbour’s dog'));
});
