/* A QR code for the address of a second sign-in step. Always the same size (version 6, 41 squares wide, level L), which
   holds up to 134 letters: that keeps this short. */
const SIZE = 41, DATA = 136, BLOCK = 68, EC = 18;
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const GEN = (() => { let g = [1]; for (let i = 0; i < EC; i++) { const n = [...g, 0]; g.forEach((c, k) => { n[k + 1] ^= times(c, EXP[i]); }); g = n; } return g; })();
function check(block) { const r = [...block, ...Array(EC).fill(0)]; for (let i = 0; i < block.length; i++) { const f = r[i]; if (f) GEN.forEach((c, k) => { r[i + k] ^= times(c, f); }); } return r.slice(block.length); }
const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2, (x, y) => (x * y) % 2 + (x * y) % 3, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2];

/** The squares, row by row; true is dark. */
export function qr(text) {
  const b = new TextEncoder().encode(text); if (b.length > DATA - 2) throw new Error('Too long for the QR code.');
  const bits = [], put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  put(4, 4); put(b.length, 8); b.forEach(x => put(x, 8)); put(0, Math.min(4, DATA * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2)); for (let i = 0; data.length < DATA; i++) data.push(i % 2 ? 0x11 : 0xec);
  const two = [data.slice(0, BLOCK), data.slice(BLOCK)], ec = two.map(check), all = [];
  for (let i = 0; i < BLOCK; i++) for (const t of two) all.push(t[i]); for (let i = 0; i < EC; i++) for (const t of ec) all.push(t[i]);

  const fixed = Array.from({ length: SIZE }, () => Array(SIZE).fill(null)), set = (x, y, v) => { if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) fixed[y][x] = !!v; };
  for (const [cx, cy] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  for (let i = 8; i < SIZE - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(34 + x, 34 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  /* how it is written, twice: level L and the mask, with their own check bits */
  const form = (m, mask) => {
    let v = (1 << 3 | mask) << 10; for (let i = 14; i >= 10; i--) if (v >> i & 1) v ^= 0x537 << (i - 10); v = ((1 << 3 | mask) << 10 | v) ^ 0x5412; const bit = i => !!(v >> i & 1);
    for (let i = 0; i <= 5; i++) m[i][8] = bit(i); m[7][8] = bit(6); m[8][8] = bit(7); m[8][7] = bit(8); for (let i = 9; i < 15; i++) m[8][14 - i] = bit(i);
    for (let i = 0; i < 8; i++) m[8][SIZE - 1 - i] = bit(i); for (let i = 8; i < 15; i++) m[SIZE - 15 + i][8] = bit(i); m[SIZE - 8][8] = true;
  };
  form(fixed, 0);
  const draw = mask => {
    const m = fixed.map(r => [...r]); let n = 0;
    for (let right = SIZE - 1, up = true; right > 0; right -= 2, up = !up) { if (right === 6) right--; for (let k = 0; k < SIZE; k++) for (const x of [right, right - 1]) { const y = up ? SIZE - 1 - k : k; if (fixed[y][x] !== null) continue; const v = n < all.length * 8 ? all[n >> 3] >> (7 - (n & 7)) & 1 : 0; n++; m[y][x] = !!v !== (MASKS[mask](x, y) === 0); } }
    form(m, mask); return m;
  };
  /* the mask that is easiest to read: few long runs, few blocks of one colour, about half dark */
  const cost = m => {
    let c = 0, dark = 0; const line = at => { for (let run = 1, i = 1; i <= SIZE; i++) if (i < SIZE && at(i) === at(i - 1)) run++; else { if (run >= 5) c += run - 2; run = 1; } const s = Array.from({ length: SIZE }, (_, i) => (at(i) ? 1 : 0)).join(''); c += 40 * (s.match(/(?=10111010000|00001011101)/g)?.length ?? 0); };
    for (let i = 0; i < SIZE; i++) { line(k => m[i][k]); line(k => m[k][i]); for (let k = 0; k < SIZE; k++) { if (m[i][k]) dark++; if (i && k && m[i][k] === m[i - 1][k] && m[i][k] === m[i][k - 1] && m[i][k] === m[i - 1][k - 1]) c += 3; } }
    return c + 10 * Math.floor(Math.abs(dark / SIZE / SIZE * 100 - 50) / 5);
  };
  return MASKS.map((_, i) => draw(i)).reduce((a, m) => (cost(m) < cost(a) ? m : a));
}
/** As a picture. Dark on light whatever the page's colours, or phones do not read it. */
export function qrPicture(text) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), back = document.createElementNS(NS, 'rect'), p = document.createElementNS(NS, 'path'), m = qr(text), all = SIZE + 8;
  s.setAttribute('viewBox', `0 0 ${all} ${all}`); s.setAttribute('class', 'qr'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'QR code for your authenticator app'); s.setAttribute('shape-rendering', 'crispEdges');
  back.setAttribute('width', all); back.setAttribute('height', all); back.setAttribute('fill', '#fff'); p.setAttribute('fill', '#000');
  p.setAttribute('d', m.flatMap((r, y) => r.map((v, x) => (v ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('')); s.append(back, p); return s;
}
