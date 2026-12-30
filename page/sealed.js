/* Finds the protected document inside a PDF made by PDFBrick (its src/rights/format.ts writes it) and opens it with its
   key. No screen and no network here, so the tests run it too. */
const MARK = new TextEncoder().encode('PBRIGHTS1\n');

function markAt(b) {
  for (let i = b.indexOf(MARK[0]); i >= 0 && i <= b.length - MARK.length; i = b.indexOf(MARK[0], i + 1)) if (MARK.every((x, k) => b[i + k] === x)) return i;
  return -1;
}
/** Where the locked part of a file lies and what its header says, from the first bytes of the file alone (the server looks
 *  at a file so while it arrives), or null when it is not such a file. `body`: where the locked words begin, `end`: where they end. */
export function headIn(bytes) {
  const at = markAt(bytes); if (at < 0) return null;
  const before = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, at - 400), at)), dict = before.slice(before.lastIndexOf('<<')), n = Number(/\/Length (\d+)\b/.exec(dict)?.[1]), from = at + MARK.length + 4;
  if (!/stream\r?\n$/.test(before) || !(n > MARK.length + 34) || bytes.length < from) return null;
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(from - 4), body = from + size + 12, end = at + n;
  if (size > 4096 || end < body + 16 || bytes.length < body) return null;
  const head = bytes.slice(from, from + size);
  try {
    const header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(head));
    return header.v !== 1 || typeof header.server !== 'string' || !/^[0-9a-f-]{36}$/.test(header.doc) ? null : { header, head, body, end };
  } catch { return null; }
}
/** What the file holds, or null when it is not such a file (or was saved again by another program). */
export function sealedIn(bytes) {
  const h = headIn(bytes);
  return h && h.end <= bytes.length ? { header: h.header, head: h.head, iv: bytes.slice(h.body - 12, h.body), body: bytes.subarray(h.body, h.end) } : null;
}
/** The document. Fails when the key is another one or anything in the file was changed. */
export async function unseal(s, key) {
  const k = await crypto.subtle.importKey('raw', Uint8Array.from(atob(key), c => c.charCodeAt(0)), 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv, additionalData: s.head }, k, s.body));
}
