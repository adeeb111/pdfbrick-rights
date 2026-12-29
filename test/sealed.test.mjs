/* The browser viewer against a file written by PDFBrick's own code (test/files/sealed.pdf: made-up words, key of 32 sevens). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sealedIn, unseal } from '../page/sealed.js';

const file = new Uint8Array(readFileSync(new URL('./files/sealed.pdf', import.meta.url))), key = Buffer.alloc(32, 7).toString('base64');
test('opens what PDFBrick wrote', async () => {
  const s = sealedIn(file); assert.equal(s.header.server, 'https://rights.example');
  assert.equal(new TextDecoder().decode(await unseal(s, key)), '%PDF-1.7 made up for a test');
});
test('refuses another key, a changed file, a changed server name and other files', async () => {
  const s = sealedIn(file); await assert.rejects(unseal(s, Buffer.alloc(32, 8).toString('base64')));
  const body = s.body.slice(); body[3] ^= 1; await assert.rejects(unseal({ ...s, body }, key));
  await assert.rejects(unseal({ ...s, head: new TextEncoder().encode(JSON.stringify({ ...s.header, server: 'https://other.example' })) }, key));
  assert.equal(sealedIn(new TextEncoder().encode('%PDF-1.7 nothing here')), null); assert.equal(sealedIn(file.subarray(0, file.length >> 1)), null);
});
