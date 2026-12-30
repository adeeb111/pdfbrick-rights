/* The second step of signing in: six digits from an app on the person's phone (TOTP, RFC 6238: SHA-1, 30 seconds, as every
   such app does it), and ten codes on paper for when the phone is lost. */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const L32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', PAPER = '23456789ABCDEFGHJKMNPQRSTUVWXYZ', STEP = 30_000;
export const newSecret = () => randomBytes(20);
export const base32 = b => { let bits = '', out = ''; for (const x of b) bits += x.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += L32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
export function codeAt(secret, step) {
  const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', secret).update(n).digest(), at = h[19] & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** The step a code belongs to, or null. One before and one after count too, for a clock that is a little off; none up to `last`, so a code works once. */
export function stepOf(secret, code, now, last = 0) {
  const c = String(code ?? '').replace(/[\s-]/g, ''); if (!/^\d{6}$/.test(c)) return null;
  const at = Math.floor(now / STEP); let found = null;
  for (const s of [at - 1, at, at + 1]) if (timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(c)) && s > last) found ??= s;
  return found;
}
export const paperCodes = () => Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => PAPER[randomInt(PAPER.length)]).join('').replace(/^.{5}/, '$&-'));
export const paperForm = code => { const c = String(code ?? '').toUpperCase().replace(/[\s-]/g, ''); return c.length === 10 ? c : null; };
/** What the QR code says. The name is cut to plain letters: it is only a label in the person's app. `org`:
 *  its short name when a server has several, or an app could take the same name in two of them for one and overwrite the first. */
export const address = (secret, name, org) => `otpauth://totp/PDFBrick%20Rights:${name.normalize('NFKD').replace(/[^\w.@-]/g, '').slice(0, org ? 15 : 30) || 'account'}${org ? `@${org.slice(0, 20)}` : ''}?secret=${base32(secret)}&issuer=PDFBrick%20Rights`;
