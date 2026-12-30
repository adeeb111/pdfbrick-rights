/* The one file that connects assistant.mjs to AppDoor (vendor/appdoor, replaced as a whole: vendor/PIN.md).
   AppDoor stands before the assistant's key, never in its place: it is a switch and a set of levels on this computer, it
   checks what an AI app sends and how often, and only then is the server asked, which decides as if AppDoor were not there.
   Off until the server says what the person allowed when the key was made: then looking, and suggesting only if that was allowed. */
import { AppDoorError, AppDoorMcpProvider, CapabilityVisibility, JobEngine, PolicyEngine, SCHEMA_VERSION } from '../vendor/appdoor/appdoor.js';

const LOOK = 'look', SUGGEST = 'suggest', LONGEST = 45_000, FRESH = 60_000;
/* (a suggestion is a thing made on the server, so it is a write for AppDoor: with a yes, and looked at again afterwards) */
const ability = ({ tool }) => {
  const writes = !tool.annotations.readOnlyHint;
  return { id: tool.name, level: writes ? 'P2' : 'P0', data_class: 'personal', reviewed_for_agents: true, group: writes ? SUGGEST : LOOK, what: tool.description, cost: 'light', timeout_ms: LONGEST, max_response_bytes: 2_000_000, inputs: tool.inputSchema,
    execution: { access: writes ? 'create' : 'read', lifecycle: 'on_demand', interface: 'headless', isolation: 'embedded', connectivity: 'internet', approval: writes ? 'yes_card' : 'none', recovery: writes ? 'irreversible' : 'retry_safe' } };
};
/** `run(tool, args)` does the work, `may()` asks the server what the person allows ('look', 'suggest' or 'small'), `made(answer)`
    looks up again what was suggested, `changed()` hears that there are other tools now. */
export function open(tools, { run, may, made, changed }) {
  const said = async work => { try { return await work(); } catch (e) { if (!e.expected) { console.error(e); throw e; } throw new AppDoorError('HOST_ERROR', e.message); } };
  const suggests = async () => ['suggest', 'small'].includes(await may());
  /* (AppDoor asks for a person's yes before a write. That person is not at this computer: they gave it on the server's page with
     the key, and can take it back there, so the server is asked each time. The yes to the change itself is given there too) */
  const policy = new PolicyEngine({ schema_version: SCHEMA_VERSION, app_id: 'pdfbrick-rights', app_version: '1.0.0', capabilities: tools.map(ability) }, { normalLimit: 120, verifyPlain: () => suggests().catch(() => false) });
  const engine = new JobEngine(policy, Object.fromEntries(tools.map(t => [t.tool.name, { execute: args => said(() => run(t, args)), ...(!t.tool.annotations.readOnlyHint && { verify: async answer => ({ verified: await made(answer).catch(() => false) }) }) }])));
  const provider = new AppDoorMcpProvider(policy, engine, { pageSize: tools.length + 5, syncWaitMs: LONGEST, maxRetainedNotifications: 0 });
  let asked = 0, last = '';
  const allow = (level, group) => { policy.configureAccess({ masterEnabled: true, maxEnabledLevel: level, allowPersonalData: true }); for (const g of [LOOK, SUGGEST]) policy.setGroupEnabled(g, g === LOOK || g === group); };
  /** Follows what the server says now. No answer: looking only, and asked again at the next call. */
  async function follow(now = false) {
    if (!now && asked && Date.now() - asked < FRESH) return;
    let more = false; try { more = await suggests(); asked = Date.now(); } catch { asked = 0; }
    const next = more ? SUGGEST : LOOK; if (next === last) return;
    if (!last) for (const t of tools) policy.setCapabilityVisibility(t.tool.name, CapabilityVisibility.FEATURED);
    allow(more ? 'P2' : 'P0', next); if (last) changed(); last = next;
  }
  const ask = async (method, params) => provider.handleRequest({ jsonrpc: '2.0', id: 1, method, params });
  return {
    /** The names of the tools that are switched on. (AppDoor's own tools for long jobs are left out: nothing here is one.) */
    async list() { await follow(); const { result } = await ask('tools/list'), on = new Set(result.tools.map(t => t.name)); return tools.filter(t => on.has(t.tool.name)); },
    async call(name, args) {
      const t = tools.find(x => x.tool.name === name), writes = !t.tool.annotations.readOnlyHint; await follow(writes); if (writes && last !== SUGGEST) throw new Error('This assistant may look things up but not suggest changes.');
      const { result, error } = await ask('tools/call', { name, arguments: args }); if (error) throw new Error(error.message);
      let r = result.structuredContent; if (r.status === 'pending_approval') r = await engine.resolveJobApproval(r.job_id, { approved: true, syncWaitMs: LONGEST });
      if (r.status === 'completed') return r.result;
      throw new Error(/^VERIFICATION/.test(r.error?.code) ? 'It was sent to the server, but looking it up again did not work. Use how_a_change_stands before you try again.' : r.error?.message ?? 'There was no answer in time.');
    },
  };
}
