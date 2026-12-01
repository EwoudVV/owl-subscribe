import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OWL_APP, OWL_USER, parseDecision, parseId, parsePost, parseSubmission } from './owl.ts';

const section = (text: string) => ({ type: 'section', text: { type: 'plain_text', text } });
const owl = (text: string, extra = {}) => ({ ts: '100.000001', user: OWL_USER, text, ...extra });

test('reads the number from each of Owl’s confirmations', () => {
  const key = 'a'.repeat(64);
  assert.equal(
    parseSubmission([section(`Post #42667 is awaiting review.\n\nYour private reply key:\n${key}\n\nSave it now.`)]),
    42667,
  );
  assert.equal(parseSubmission([section('Confession #7 submitted and awaiting review.'), section('No key.')]), 7);
  assert.equal(parseSubmission([section('Confession #8 was already submitted (pending).')]), 8);
});

test('ignores anything that is not a pending confirmation', () => {
  assert.equal(parseSubmission(undefined), undefined);
  assert.equal(parseSubmission([]), undefined);
  assert.equal(parseSubmission([section('Confession #8 was already submitted (accepted).')]), undefined);
  assert.equal(parseSubmission([section('Do you want to submit this confession for review?')]), undefined);
  // Quoted in someone's own confession, below Owl's prompt.
  assert.equal(
    parseSubmission([section('Do you want to submit this?'), section('Post #5 is awaiting review.')]),
    undefined,
  );
  assert.equal(parseSubmission([section('so Post #5 is awaiting review.')]), undefined);
  assert.equal(parseSubmission([{ type: 'rich_text', text: { text: 'Post #5 is awaiting review.' } }]), undefined);
});

test('reads published confessions, including ones with a content warning', () => {
  assert.equal(parsePost(owl('42666: hi')), 42666);
  assert.equal(parsePost(owl('42666: TW - food')), 42666);
  assert.equal(parsePost(owl('42666: hi', { thread_ts: '100.000001' })), 42666);
  assert.equal(parsePost({ ts: '1.0', app_id: OWL_APP, text: '9: hi' }), 9);
  assert.equal(parsePost({ ts: '1.0', bot_profile: { app_id: OWL_APP }, text: '9: hi' }), 9);
});

test('ignores lookalike posts, replies and partial numbers', () => {
  assert.equal(parsePost({ ts: '1.0', user: 'U0SOMEONE', text: '42666: hi' }), undefined);
  assert.equal(parsePost({ ts: '1.0', app_id: 'A0CDBA8FXDL', text: '42666: hi' }), undefined);
  assert.equal(parsePost(owl('42666: hi', { thread_ts: '99.000001' })), undefined);
  assert.equal(parsePost(owl('about 42666: hi')), undefined);
  assert.equal(parsePost(owl('42666 hi')), undefined);
});

test('reads every decision in the log', () => {
  assert.deepEqual(parseDecision(owl('Confession *#42667* was *approved to <#CNMU9L92Q|confessions>*')), {
    id: 42667,
    ts: '100.000001',
    verdict: 'approved',
    channel: 'CNMU9L92Q',
  });
  assert.equal(parseDecision(owl('Confession *#1* was *approved to <#C0188CY57PZ>*'))?.verdict, 'approved');
  for (const verdict of ['rejected', 'unapproved', 'unrejected'])
    assert.deepEqual(parseDecision(owl(`Confession *#12* was *${verdict}*`)), { id: 12, ts: '100.000001', verdict });
});

test('ignores log lines from anyone else', () => {
  assert.equal(parseDecision({ ts: '1.0', user: 'U0SOMEONE', text: 'Confession *#12* was *rejected*' }), undefined);
  assert.equal(parseDecision(owl('Confession *#12* was *eaten*')), undefined);
});

test('accepts typed numbers with or without a #', () => {
  assert.equal(parseId(' #42667 '), 42667);
  assert.equal(parseId('42667'), 42667);
  for (const bad of ['', '#', '0', '-4', '4.2', '12abc', '1234567890']) assert.equal(parseId(bad), undefined);
});
