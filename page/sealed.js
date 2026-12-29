/* Finds the protected document inside a PDF made by PDFBrick (its src/rights/format.ts writes it) and opens it with its
   key. No screen and no network here, so the tests run it too. */
const MARK = new TextEncoder().encode('PBRIGHTS1\n');

function markAt(b) {
  for (let i = b.indexOf(MARK[0]); i >= 0 && i <= b.length - MARK.length; i = b.indexOf(MARK[0], i + 1)) if (MARK.every((x, k) => b[i + k] === x)) return i;
  return -1;
}
/** What the file holds, or null when it is not such a file (or was saved again by another program). */
export function sealedIn(bytes) {
  const at = markAt(bytes); if (at < 0) return null;
  const before = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, at - 400), at)), dict = before.slice(before.lastIndexOf('<<')), n = Number(/\/Length (\d+)\b/.exec(dict)?.[1]);
  const all = bytes.subarray(at, at + n);
  if (!/stream\r?\n$/.test(before) || !(n > MARK.length + 34) || all.length !== n) return null;
  const size = new DataView(all.buffer, all.byteOffset).getUint32(MARK.length), from = MARK.length + 4;
  if (size > 4096 || n < from + size + 28) return null;
  const head = all.slice(from, from + size);
  try {
    const header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(head));
    if (header.v !== 1 || typeof header.server !== 'string' || !/^[0-9a-f-]{36}$/.test(header.doc)) return null;
    return { header, head, iv: all.slice(from + size, from + size + 12), body: all.subarray(from + size + 12) };
  } catch { return null; }
}
/** The document. Fails when the key is another one or anything in the file was changed. */
export async function unseal(s, key) {
  const k = await crypto.subtle.importKey('raw', Uint8Array.from(atob(key), c => c.charCodeAt(0)), 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv, additionalData: s.head }, k, s.body));
}
