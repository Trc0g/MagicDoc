import assert from 'node:assert/strict';
import test from 'node:test';
import { blockURL, documentFragment, hashBlock, loginDestination, restoredDocumentURL } from './document-links.js';

const origin = 'https://docs.invalid';
const doc = '/studio/docs/' + 'a'.repeat(32);
const other = '/studio/docs/' + 'b'.repeat(32);
const url = suffix => new URL(origin + doc + suffix);

test('ordinary block links use the canonical path and a single validated anchor', () => {
  const current = url('?mode=edit&embed=1&resumeShare=1#block-b_first');
  assert.equal(blockURL('b_second', current), origin + doc + '#block-b_second');
  assert.equal(documentFragment('', ''), '');
  for (const invalid of ['b_', 'invalid?id', 'a'.repeat(65), 'b_name&share=abc', 'b_xx/../../a']) {
    assert.equal(hashBlock('#block-' + invalid), '');
    assert.equal(blockURL(invalid, current), '');
  }
  assert.equal(blockURL('b_first', new URL('/studio/', origin)), '');
  assert.equal(hashBlock('#share=secret&block=b_first&block=b_second'), '');
});

test('public credentials stay in the fragment and old organization links drop their token', () => {
  const shared = url('?mode=view#share=private-token&block=b_first');
  assert.equal(hashBlock(shared.hash), 'b_first');
  assert.equal(blockURL('b_second', shared), origin + doc + '#share=private-token&block=b_second');
  const next = loginDestination(shared, doc + '?mode=view', true);
  assert(!next.includes('private-token'));
  const callback = new URL(next, origin);
  assert.equal(callback.searchParams.get('resumeShare'), '1');
  assert.equal(restoredDocumentURL(callback, 'private-token').href, shared.href);
  const org = restoredDocumentURL(callback, '');
  assert.equal(org.href, origin + doc + '?mode=view#block-b_first');
  assert.equal(blockURL('b_second', org), origin + doc + '#block-b_second');
  assert.equal(restoredDocumentURL(url('#share=old'), '').href, origin + doc);
});

test('concurrent logins, retry and reauthentication keep the correct block only for the original document', () => {
  for (const id of ['b_one', 'b_two']) {
    const source = url('?mode=edit#block-' + id);
    const next = loginDestination(source, doc + source.search, false);
    const retry = new URL(next + '#login-unavailable', origin);
    const retried = loginDestination(retry, doc + retry.search, false);
    assert.equal(restoredDocumentURL(new URL(retried, origin), '').href, source.href);
    assert.equal(loginDestination(source, '/studio/', false), '/studio/');
    assert.equal(loginDestination(source, other, false), other);
  }
  assert.equal(restoredDocumentURL(url('?resumeBlock=b_one&resumeBlock=b_two'), '').hash, '');
  assert.equal(restoredDocumentURL(url('?resumeBlock=%23share%3Dsecret'), '').hash, '');
  assert.equal(loginDestination(url('#block-b_one'), doc + '?share=secret#share=other', false), doc + '?resumeBlock=b_one');
});
