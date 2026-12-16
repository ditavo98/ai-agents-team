// Token usage of a run, read from Claude Code transcripts (~/.claude/projects/<slug>/<session>.jsonl and
// <session>/subagents/agent-<id>.jsonl). Other hosts keep no comparable usage log, so their CLI workers are
// not counted. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { home, readJSON, stateDir, workerMetas } from './common.mjs';

/** Claude Code's project folder name: every non-alphanumeric character becomes "-". */
export const claudeProjectDir = (root) => path.join(home(), '.claude', 'projects', String(root).replace(/[^a-zA-Z0-9]/g, '-'));

// List prices, $ per million tokens (claude-api reference, 2026-11). Cache read is not always 0.1× input:
// 0.05× on Opus 5.5 / Sonnet 5.5, 0.025× on Fable/Mythos 5.2. Cache write = 1.25× input (5-minute TTL),
// 2× input (1-hour TTL). Update here when prices change.
const PRICES = {
  'claude-opus-5-5': { in: 4, out: 20, read: 0.20 },
  'claude-sonnet-5-5': { in: 2, out: 10, read: 0.10 },
  'claude-haiku-5-5': { in: 0.10, out: 0.50, read: 0.01 },
  'claude-fable-5-2': { in: 8, out: 40, read: 0.20 },
  'claude-mythos-5-2': { in: 8, out: 40, read: 0.20 },
  'claude-fable-5-1': { in: 10, out: 50, read: 0.25 },
  'claude-mythos-5-1': { in: 10, out: 50, read: 0.25 },
  'claude-fable-5': { in: 10, out: 50, read: 1.0 },
  'claude-opus-5': { in: 5, out: 25, read: 0.5 },
  'claude-opus-4-8': { in: 5, out: 25, read: 0.5 },
  'claude-opus-4-7': { in: 5, out: 25, read: 0.5 },
  'claude-opus-4-6': { in: 5, out: 25, read: 0.5 },
  'claude-sonnet-5': { in: 2, out: 10, read: 0.2 },
  'claude-sonnet-4-6': { in: 3, out: 15, read: 0.3 },
  'claude-haiku-4-5': { in: 1, out: 5, read: 0.1 },
};
/** Price of a model id (date suffixes and provider prefixes tolerated); unknown → Opus 5.5 prices, flagged. */
export function priceOf(model) {
  const id = String(model || '').replace(/^(?:[a-z]+\.)?anthropic\./, '').replace(/[-@]\d{8}$/, '');
  return PRICES[id] ? { ...PRICES[id], known: true } : { ...PRICES['claude-opus-5-5'], known: false };
}
// A turn that writes most of the context the previous turn had cached = the cache expired or broke.
const MISS_MIN_TOKENS = 20000;

/** How many questions one shell command asks the code graph (`team.mjs graph query|explain|affected|path`). */
const graphQuestions = (cmd) => (/team\.mjs|\$\{?TEAM/.test(String(cmd || '')) ? (String(cmd).match(/\sgraph\s+(?:query|explain|affected|path)\s/g) || []).length : 0);

/** Sum the usage of one transcript (optionally only assistant turns inside [from, to]). */
export function transcriptUsage(file, { from = null, to = null } = {}) {
  const u = {
    turns: 0, calls: 0, input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, maxCtx: 0, lastCtx: 0,
    model: null, usd: 0, usdRead: 0, usdWrite: 0, usdOut: 0, usdIn: 0, misses: 0, graph: 0, priced: true,
  };
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return u; }
  const msgs = new Map(); // streamed chunks share a message id
  for (const line of text.split('\n')) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type !== 'assistant' || !j.message?.usage) continue;
    if ((from && j.timestamp && j.timestamp < from) || (to && j.timestamp && j.timestamp > to)) continue;
    const id = j.message.id || j.uuid;
    const m = msgs.get(id) || { usage: null, tools: new Set(), graph: 0, model: null, ts: j.timestamp || '' };
    m.usage = j.message.usage;
    m.model = j.message.model || m.model;
    // one line per content block, sharing the message id: count each tool_use once
    (j.message.content || []).forEach((c, i) => {
      if (c.type !== 'tool_use') return;
      const key = c.id || `${j.uuid || line.length}:${i}`;
      if (!m.tools.has(key)) m.graph += graphQuestions(c.input?.command);
      m.tools.add(key);
    });
    msgs.set(id, m);
  }
  let prevCtx = 0;
  for (const { usage: x, tools, graph, model } of [...msgs.values()].sort((a, b) => a.ts.localeCompare(b.ts))) {
    const p = priceOf(model);
    if (!p.known && model && !model.startsWith('<')) u.priced = false;
    const created = x.cache_creation_input_tokens || 0;
    const w1h = Math.min(created, x.cache_creation?.ephemeral_1h_input_tokens || 0);
    const ctx = (x.input_tokens || 0) + created + (x.cache_read_input_tokens || 0);
    u.turns++;
    u.calls += tools.size;
    u.graph += graph;
    u.input += x.input_tokens || 0;
    u.cacheWrite += created;
    u.cacheWrite1h += w1h;
    u.cacheRead += x.cache_read_input_tokens || 0;
    u.output += x.output_tokens || 0;
    u.maxCtx = Math.max(u.maxCtx, ctx);
    u.lastCtx = ctx + (x.output_tokens || 0);
    if (u.turns > 1 && created > MISS_MIN_TOKENS && created > 0.5 * prevCtx) u.misses++;
    prevCtx = ctx;
    u.usdIn += ((x.input_tokens || 0) * p.in) / 1e6;
    u.usdRead += ((x.cache_read_input_tokens || 0) * p.read) / 1e6;
    u.usdWrite += ((created - w1h) * p.in * 1.25 + w1h * p.in * 2) / 1e6;
    u.usdOut += ((x.output_tokens || 0) * p.out) / 1e6;
    if (model && !model.startsWith('<')) u.model = model;
  }
  u.usd = u.usdIn + u.usdRead + u.usdWrite + u.usdOut;
  return u;
}

/** Context size at a transcript's last turn (what a SendMessage continuation starts from). */
export function lastContextTokens(file) {
  try {
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const x = JSON.parse(lines[i]).message?.usage;
      if (x) return (x.input_tokens || 0) + (x.cache_creation_input_tokens || 0) + (x.cache_read_input_tokens || 0) + (x.output_tokens || 0);
    }
  } catch { /* unreadable */ }
  return 0;
}

function firstTimestamp(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(8192);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return /"timestamp":"([^"]+)"/.exec(buf.toString('utf8', 0, n))?.[1] || null;
  } catch { return null; }
}

/** Manager transcripts and team-worker transcripts of one run. */
export function runTranscripts(root, dir, st) {
  const from = st.created;
  const to = st.ended || null;
  const metas = workerMetas(dir);
  const managers = new Set(metas.map((m) => m.session_transcript).filter((f) => f && fs.existsSync(f)));
  const proj = claudeProjectDir(root);
  // sessions marked as manager for this project (removed at `end`)
  try {
    for (const n of fs.readdirSync(path.join(stateDir(), 'sessions'))) {
      const s = readJSON(path.join(stateDir(), 'sessions', n));
      const f = path.join(proj, n.replace(/\.json$/, '.jsonl'));
      if (s?.root === root && fs.existsSync(f)) managers.add(f);
    }
  } catch { /* none */ }
  // last resort: transcripts of this project that mention the run id
  if (!managers.size) {
    try {
      for (const n of fs.readdirSync(proj).filter((x) => x.endsWith('.jsonl'))) {
        const f = path.join(proj, n);
        if (fs.statSync(f).mtime.toISOString() < from) continue;
        if (fs.readFileSync(f, 'utf8').includes(st.id)) managers.add(f);
      }
    } catch { /* no project dir */ }
  }
  const byAgent = new Map(metas.filter((m) => m.agentId).map((m) => [m.agentId, m]));
  const workers = new Map(); // file -> { key, role }
  for (const t of managers) {
    const sub = path.join(t.replace(/\.jsonl$/, ''), 'subagents');
    let names = [];
    try { names = fs.readdirSync(sub).filter((n) => /^agent-.*\.jsonl$/.test(n)); } catch { continue; }
    for (const n of names) {
      const f = path.join(sub, n);
      const agentId = n.slice('agent-'.length, -'.jsonl'.length);
      const meta = readJSON(f.replace(/\.jsonl$/, '.meta.json'), {});
      const role = String(meta.agentType || '').replace(/^team:/, '');
      if (!String(meta.agentType || '').startsWith('team:')) continue;
      const t0 = firstTimestamp(f);
      if (t0 && (t0 < from || (to && t0 > to))) continue;
      const m = byAgent.get(agentId);
      workers.set(f, { key: m?.key || `${role}:${agentId.slice(0, 8)}`, role });
    }
  }
  for (const m of metas) if (m.transcript && fs.existsSync(m.transcript) && !workers.has(m.transcript)) workers.set(m.transcript, { key: m.key, role: m.role });
  return { managers: [...managers], workers: [...workers].map(([file, w]) => ({ file, ...w })), from, to };
}

/** Rows for every agent of the run plus totals. */
export function runUsage(root, dir, st) {
  const { managers, workers, from, to } = runTranscripts(root, dir, st);
  const SUM = ['turns', 'calls', 'input', 'cacheWrite', 'cacheWrite1h', 'cacheRead', 'output', 'usd', 'usdRead', 'usdWrite', 'usdOut', 'usdIn', 'misses', 'graph'];
  const rows = [];
  if (managers.length) {
    const m = { maxCtx: 0, model: null, priced: true };
    for (const k of SUM) m[k] = 0;
    for (const f of managers) {
      const u = transcriptUsage(f, { from, to });
      for (const k of SUM) m[k] += u[k];
      m.maxCtx = Math.max(m.maxCtx, u.maxCtx); m.model = u.model || m.model; m.priced = m.priced && u.priced;
    }
    rows.push({ key: 'manager', role: 'manager', ...m });
  }
  for (const w of workers.sort((a, b) => a.key.localeCompare(b.key))) rows.push({ key: w.key, role: w.role, ...transcriptUsage(w.file) });
  const total = { priced: rows.every((r) => r.priced) };
  for (const k of SUM) total[k] = rows.reduce((s, r) => s + r[k], 0);
  return { rows, total };
}
