import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import fs from 'node:fs';
const source = ts.transpileModule(fs.readFileSync('lib/deal-schedule.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const compiled = { exports: {} };
new Function('exports', 'module', source)(compiled.exports, compiled);
const { groupsForScheduleDate, scheduleSlotLabel, recurringDailySlot } = compiled.exports;
const group = { id: 'wood', slug: 'woodworking', schedule_type: 'hourly' };
test('numbering starts November 14 and preserves stored slot keys', () => {
  const [today] = groupsForScheduleDate([group], '2026-11-13');
  const [tomorrow] = groupsForScheduleDate([group], '2026-11-14');
  assert.equal(scheduleSlotLabel(today, 7), '7 AM');
  assert.equal(scheduleSlotLabel(tomorrow, 7), 'Deal #1');
  assert.equal(scheduleSlotLabel(tomorrow, 14), 'Deal #8');
  assert.equal(scheduleSlotLabel(tomorrow, 19), 'Deal #13');
  assert.equal(recurringDailySlot('woodworking', 15, false).commentText, "Here's the list!\n#ad https://amzlink.to/az0PcMReHRer7");
  assert.equal(recurringDailySlot('woodworking', 15, true), null);
  assert.equal(recurringDailySlot('dads', 14, true), null);
  assert.equal(recurringDailySlot('woodworking', 14, true).commentText, "Your Daily Deal Roundup!\nAmazon List - https://amzlink.to/az0PcMReHRer7\nLowes' Daily Deals - https://shoplowes.me/45yEA4t");
});

test('Woodworking Deal #8 roundup changes November 30 only', () => {
  const oldComment = "Your Daily Deal Roundup!\nAmazon List - https://amzlink.to/az0PcMReHRer7\nLowes' Daily Deals - https://shoplowes.me/45yEA4t";
  const newComment = "Your Daily Deal Roundup!\nHome Depot - https://mavely.app.link/7bAdD2w887b\nAmazon List - https://link.amazon/B07GYEJne\nLowes' Daily Deals - https://shoplowes.me/45yEA4t\nWalmart Flash Deals - https://walmrt.us/4A2wKwM";
  for (const [date, expected] of [['2026-11-29', oldComment], ['2026-11-30', newComment], ['2026-12-01', newComment]]) {
    const [datedGroup] = groupsForScheduleDate([group], date);
    assert.equal(recurringDailySlot(datedGroup.slug, 14, datedGroup.numbered_queue, datedGroup.schedule_date).commentText, expected);
    assert.equal(recurringDailySlot('dads', 14, true, date), null);
    assert.equal(recurringDailySlot('woodworking', 15, true, date), null);
  }
});

test('Woodworking Deal #8 preloads the post and four separate comments from December 2', () => {
  const expectedComments = ["Home Depot - https://mavely.app.link/7bAdD2w887b","Amazon List - https://link.amazon/B07GYEJne","Lowes' Daily Deals - https://shoplowes.me/45yEA4t","Walmart Flash Deals - https://walmrt.us/4A2wKwM"];
  for (const date of ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-15', '2026-12-16']) {
    const [datedGroup] = groupsForScheduleDate([group], date);
    const slot = recurringDailySlot(datedGroup.slug, 14, datedGroup.numbered_queue, datedGroup.schedule_date);
    assert.equal(slot.postBody, "Here is your Daily Deal Roundup! Most of these deals last for 24hrs or less. More in the comments!");
    const datedComments = [...expectedComments];
    if (date >= '2026-12-03') datedComments[3] = 'Walmart Flash Deals - https://walmrt.us/4kPLdIj';
    if (date >= '2026-12-09') datedComments[1] = 'Amazon List - https://link.amazon/B06kX5uun';
    assert.deepEqual(slot.commentTexts, datedComments);
    assert.equal(slot.commentText, expectedComments[0]);
    assert.equal(recurringDailySlot('dads', 14, true, date), null);
    assert.equal(recurringDailySlot('woodworking', 15, true, date), null);
  }
  const previous = recurringDailySlot('woodworking', 14, true, '2026-12-01');
  assert.equal(previous.postBody, '');
  assert.equal(previous.commentTexts, undefined);
});

test('Woodworking Deal #8 preloads three disclosed comments from December 17', () => {
  const expectedComments = [
    'Amazon Curated List\n#ad https://link.amazon/B06kX5uun',
    'Lowes\n#ad #lowespartner\nhttps://shoplowes.me/45yEA4t',
    'Home Depot\n#ad https://mavely.app.link/7bAdD2w887b',
  ];
  for (const date of ['2026-12-17', '2026-12-18', '2027-01-01']) {
    const [datedGroup] = groupsForScheduleDate([group], date);
    const slot = recurringDailySlot(datedGroup.slug, 14, datedGroup.numbered_queue, datedGroup.schedule_date);
    assert.equal(slot.postBody, "Here is your Daily Deal Roundup! Most of these deals last for 24hrs or less. More in the comments!");
    assert.deepEqual(slot.commentTexts, expectedComments);
    assert.equal(slot.commentText, expectedComments[0]);
    assert.equal(recurringDailySlot('dads', 14, true, date), null);
    assert.equal(recurringDailySlot('woodworking', 15, true, date), null);
  }
});
