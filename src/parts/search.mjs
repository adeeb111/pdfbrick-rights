/* One box for everything with a name: people, groups, documents and collections. An author finds their own documents and
   collections, an admin all of them. The words come in the body, so they are in no address and no list of visits. */
const AT_ONCE = 8, MOST_WORDS = 6;

export default {
  make({ q, folded, bad }) {
    return { can: { all(me, { text }) {
      if (typeof text !== 'string' || text.length > 200) throw bad('Type at most 200 letters.');
      const w = folded(text).split(/\s+/).filter(Boolean).slice(0, MOST_WORDS), admin = me.role === 'admin', none = { list: [], more: false }; if (!w.length) return { people: none, groups: none, docs: none, collections: none };
      /* (every word is somewhere in it; first what begins with the first one) */
      const find = (what, from, name, order, own) => { const l = q(`SELECT ${what} FROM ${from} WHERE ${w.map(() => `instr(${name}, ?) > 0`).join(' AND ')}${own && !admin ? ` AND ${own} = ?` : ''} ORDER BY instr(${name}, ?) <> 1, ${order} LIMIT ${AT_ONCE + 1}`).all(...w, ...(own && !admin ? [me.id] : []), w[0]); return { list: l.slice(0, AT_ONCE), more: l.length > AT_ONCE }; };
      return {
        people: admin ? find('id, name, role, active', 'users', 'fold', 'fold, id') : none,
        groups: admin ? find('id, name, (SELECT count(*) FROM members m WHERE m.grp = groups.id) AS members', 'groups', 'fold', 'fold, id') : none,
        docs: find('d.id, d.title, d.created, d.revoked, u.name AS owner', 'docs d JOIN users u ON u.id = d.owner', 'folded(d.title)', 'd.created DESC, d.id', 'd.owner'),
        collections: find('c.id, c.name, u.name AS owner', 'collections_sets c JOIN users u ON u.id = c.owner', 'c.fold', 'c.fold, c.id', 'c.owner'),
      };
    } } };
  },
  routes: [['POST', /^\/api\/search$/, 'author', async ({ part, me, body }) => part.all(me, await body())]],
};
