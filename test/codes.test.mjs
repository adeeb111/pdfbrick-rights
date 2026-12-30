/* The picture to point a phone at: only the address, printed alone. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, load, shared, wrongIn } from './dom.mjs';

test('the code holds the address people read at and nothing about the document, and is printed alone', async () => {
  const s = browser(), { default: make, readAt } = await load('parts/codes.js'), { qr } = await load('qr.js'), part = make(await shared({ me: { role: 'author' }, screen: s }));
  assert.equal(readAt('https://rights.example'), 'https://rights.example/view'); assert.deepEqual(wrongIn('parts/codes.js'), []);
  const secret = { id: '6f1c', title: 'Exam of Rosa Lane', owner: 'Ann Field' }; s.show([part.docCards(secret), part.shareCards()]);
  const pics = s.all().filter(e => e.className === 'qr'), dark = qr(readAt(location.origin)).flat().filter(Boolean).length; assert.equal(pics.length, 2);
  /* (the picture has as many dark squares as the code of that address, and no more is said on the page) */
  for (const p of pics) assert.equal(p.children[1].attributes.d.match(/M/g).length, dark);
  assert.ok(!/Exam|Rosa|Ann|6f1c/.test(s.text()));
  await s.press('Print this'); assert.equal(s.printed.length, 1); assert.match(s.printed[0], /Point the camera here, sign in/); assert.equal(s.printed[0].match(/Point/g).length, 1);
  assert.ok(!s.all().some(e => e.className.includes('sheet')), 'the rest of the page can be printed again');
});
test('an address no phone can reach is not printed, and one too long for the picture breaks nothing', async () => {
  const { default: make } = await load('parts/codes.js');
  let s = browser('http://localhost:8750'), part = make({}); s.show([part.docCards({})]); assert.match(s.text(), /No phone can open this yet/); assert.ok(!s.has('Print this'));
  s = browser(`https://${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(30)}.example`); part = make({}); assert.equal(part.docCards({}), null);
});
