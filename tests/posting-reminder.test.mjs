import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import fs from 'node:fs';
const source = ts.transpileModule(fs.readFileSync('lib/posting-reminder.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const compiled = { exports: {} };
new Function('exports', 'module', source)(compiled.exports, compiled);
const { DEFAULT_REMINDER_TIMES, normalizeReminderTimes, nextReminderLabel, lastScheduledPostLabel } = compiled.exports;
test('all 13 requested times are present', () => {
  assert.deepEqual(DEFAULT_REMINDER_TIMES, ['07:30','08:30','09:30','10:30','11:30','12:45','14:15','15:45','17:15','19:20','20:00','20:40','21:30']);
});
test('schedule validates, sorts, deduplicates and permits an empty schedule', () => {
  assert.deepEqual(normalizeReminderTimes(['21:30', '07:30', '07:30']), ['07:30', '21:30']);
  assert.deepEqual(normalizeReminderTimes([]), []);
  for (const invalid of [null, ['24:00'], ['7:30'], ['12:60'], [null], Array(49).fill('07:30')]) {
    assert.equal(normalizeReminderTimes(invalid), null);
  }
});
test('next reminder follows Eastern time in winter, summer and after midnight UTC', () => {
  for (const date of ['2026-11-12T12:00:00Z', '2026-07-12T11:00:00Z']) {
    assert.equal(nextReminderLabel(DEFAULT_REMINDER_TIMES, Date.parse(date)), 'Next reminder today at 7:30 AM ET');
  }
  assert.equal(nextReminderLabel(DEFAULT_REMINDER_TIMES, Date.parse('2026-11-13T02:00:00Z')), 'Next reminder today at 9:30 PM ET');
  assert.equal(nextReminderLabel(DEFAULT_REMINDER_TIMES, Date.parse('2026-11-13T03:00:00Z')), 'Next reminder tomorrow at 7:30 AM ET');
  assert.equal(nextReminderLabel([], Date.now()), 'No reminders scheduled');
});

test('category schedules keep 13 Woodworking times and 8–10 unique Dads times', () => {
  const { DEFAULT_REMINDER_PREFERENCES: defaults, normalizeReminderPreferences: normalize } = compiled.exports;
  assert.equal(defaults.times.length, 13);
  assert.equal(defaults.dadTimes.length, 9);
  assert.ok(defaults.dadTimes.every(time => defaults.times.includes(time)));
  assert.ok(normalize(defaults));
  assert.equal(normalize({ ...defaults, times: defaults.times.slice(1) }), null);
  assert.equal(normalize({ ...defaults, dadTimes: defaults.dadTimes.slice(0, 7) }), null);
  assert.equal(normalize({ ...defaults, dadTimes: Array(9).fill('08:30') }), null);
  assert.equal(normalize({ ...defaults, soundEnabled: 'true' }), null);
});
test('combined notifications include both counts and category actions', () => {
  const { reminderNotification } = compiled.exports;
  const groups = [{ slug: 'woodworking', name: 'Woodworking', posted: 6, total: 13 },
    { slug: 'dad-deals', name: 'Dads', posted: 4, total: 9 }];
  const notice = reminderNotification(groups);
  assert.equal(notice.title, 'Woodworking + Dads: time to post');
  assert.match(notice.body, /Woodworking: 6 of 13 posted today/);
  assert.match(notice.body, /Dads: 4 of 9 posted today/);
  assert.deepEqual(notice.actions.map(action => action.action), ['woodworking', 'dad-deals']);
  assert.equal(reminderNotification([groups[1]]).url, '/admin/deal-schedule?group=dad-deals');
  assert.deepEqual(reminderNotification([groups[1]]).actions, []);
});

test('missed-post followups identify the exact deal and preserve its Eastern schedule date', () => {
  const { reminderNotification } = compiled.exports;
  const groups = [
    { slug: 'woodworking', name: 'Woodworking', posted: 2, total: 13, dealNumber: 3, scheduleDate: '2026-12-05' },
    { slug: 'dad-deals', name: 'Dads', posted: 1, total: 9, dealNumber: 2, scheduleDate: '2026-12-05' },
  ];
  const notice = reminderNotification(groups, true);
  assert.equal(notice.title, 'Woodworking + Dads: posting follow-up');
  assert.match(notice.body, /Woodworking Deal #3 is not marked Posted/);
  assert.match(notice.body, /Dads Deal #2 is not marked Posted/);
  assert.equal(notice.url, '/admin/deal-schedule?group=woodworking&date=2026-12-05');
  assert.deepEqual(notice.actions.map(action => action.action), ['woodworking', 'dad-deals']);
});

test('last scheduled post follows today’s Eastern schedule, independently for each category', () => {
  const { DEFAULT_DAD_REMINDER_TIMES } = compiled.exports;
  for (const date of ['2026-12-07T12:45:00Z', '2026-07-12T11:45:00Z']) {
    assert.equal(lastScheduledPostLabel(DEFAULT_REMINDER_TIMES, Date.parse(date)), 'Last due: 7:30 AM ET');
    assert.equal(lastScheduledPostLabel(DEFAULT_DAD_REMINDER_TIMES, Date.parse(date)), 'No posts due yet');
  }
  assert.equal(lastScheduledPostLabel(DEFAULT_DAD_REMINDER_TIMES, Date.parse('2026-12-07T13:30:00Z')), 'Last due: 8:30 AM ET');
  assert.equal(lastScheduledPostLabel(DEFAULT_REMINDER_TIMES, Date.parse('2026-12-08T03:00:00Z')), 'Last due: 9:30 PM ET');
  assert.equal(lastScheduledPostLabel(DEFAULT_REMINDER_TIMES, Date.parse('2026-12-08T05:00:00Z')), 'No posts due yet');
  assert.equal(lastScheduledPostLabel([], Date.now()), 'No posts due yet');
});
