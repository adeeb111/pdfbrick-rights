/* The bars on Home: how often documents were opened on each of the last seven days. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { openStore } from '../src/store.mjs';

const DAY = 86_400_000, PASS = 'a long enough one';
test('openings of the last seven days, all for an admin, their own for an author', async () => {
  let clock = Date.UTC(2030, 4, 20, 9); const s = openStore(mkdtempSync(join(tmpdir(), 'rights-week-')), () => clock);
  for (const [name, role] of [['Rosa', 'admin'], ['Ann', 'author'], ['Cleo', 'author'], ['Ben', 'reader']]) await s.addUser('test', { name, password: PASS, role });
  const as = async n => s.session((await s.login(n, PASS)).token), rosa = await as('Rosa'), ann = await as('Ann'), cleo = await as('Cleo'); let ben = await as('Ben');
  const add = (me, title) => s.addDoc(me, { title, key: randomBytes(32).toString('base64'), people: [{ name: 'Ben', rights: [] }] }).id, hers = add(ann, 'Plan'), other = add(cleo, 'Map'), device = { id: 'd'.repeat(32), label: 'Phone' };
  const open = id => s.openDoc(ben, id, device), today = () => Date.UTC(2030, 4, 20) + Math.floor((clock - Date.UTC(2030, 4, 20)) / DAY) * DAY;
  open(hers); clock += 6 * DAY; ben = await as('Ben'); open(hers); open(hers); open(other);
  assert.deepEqual(s.week(rosa, today()), [1, 0, 0, 0, 0, 0, 3]); assert.deepEqual(s.week(ann, today()), [1, 0, 0, 0, 0, 0, 2]); assert.deepEqual(s.week(cleo, today()), [0, 0, 0, 0, 0, 0, 1]);
  clock += DAY; assert.deepEqual(s.week(rosa, today()), [0, 0, 0, 0, 0, 3, 0]); for (const from of [NaN, 'x', 0, undefined]) assert.equal(s.week(rosa, from).length, 7);
  s.close?.();
});
