// Token usage of a run, read from Claude Code transcripts (~/.claude/projects/<slug>/<session>.jsonl and
// <session>/subagents/agent-<id>.jsonl). Other hosts keep no comparable usage log, so their CLI workers are
// not counted. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { home, readJSON, stateDir, workerMetas } from './common.mjs';

/** Claude Code's project folder name: every non-alphanumeric character becomes "-". */
export const claudeProjectDir = (root) => path.join(home(), '.claude', 'projects', String(root).replace(/[^a-zA-Z0-9]/g, '-'));

/** Sum the usage of one transcript (optionally only assistant turns inside [from, to]). */
export function transcriptUsage(file, { from = null, to = null } = {}) {
  const u = { turns: 0, calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, maxCtx: 0, model: null };
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return u; }
  const msgs = new Map(); // streamed chunks share a message id
  for (const line of text.split('\n')) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type !== 'assistant' || !j.message?.usage) continue;
    if ((from && j.timestamp && j.timestamp < from) || (to && j.timestamp && j.timestamp > to)) continue;
    const id = j.message.id || j.uuid;
    const m = msgs.get(id) || { usage: null, tools: new Set(), model: null };
    m.usage = j.message.usage;
    m.model = j.message.model || m.model;
    // one line per content block, sharing the message id: count each tool_use once
    (j.message.content || []).forEach((c, i) => { if (c.type === 'tool_use') m.tools.add(c.id || `${j.uuid || line.length}:${i}`); });
    msgs.set(id, m);
  }
  for (const { usage: x, tools, model } of msgs.values()) {
    u.turns++;
    u.calls += tools.size;
    u.input += x.input_tokens || 0;
    u.cacheWrite += x.cache_creation_input_tokens || 0;
    u.cacheRead += x.cache_read_input_tokens || 0;
    u.output += x.output_tokens || 0;
    u.maxCtx = Math.max(u.maxCtx, (x.input_tokens || 0) + (x.cache_creation_input_tokens || 0) + (x.cache_read_input_tokens || 0));
    if (model && !model.startsWith('<')) u.model = model;
  }
  return u;
}
/** Input-equivalent: cache read ×0.1, cache write ×1.25, output ×5 (token-type price ratios; not model prices). */
export const weighted = (u) => Math.round(u.input + u.cacheWrite * 1.25 + u.cacheRead * 0.1 + u.output * 5);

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
  const rows = [];
  if (managers.length) {
    const m = { turns: 0, calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, maxCtx: 0, model: null };
    for (const f of managers) {
      const u = transcriptUsage(f, { from, to });
      for (const k of ['turns', 'calls', 'input', 'cacheWrite', 'cacheRead', 'output']) m[k] += u[k];
      m.maxCtx = Math.max(m.maxCtx, u.maxCtx); m.model = u.model || m.model;
    }
    rows.push({ key: 'manager', role: 'manager', ...m });
  }
  for (const w of workers.sort((a, b) => a.key.localeCompare(b.key))) rows.push({ key: w.key, role: w.role, ...transcriptUsage(w.file) });
  const total = { turns: 0, calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
  for (const r of rows) { r.weighted = weighted(r); for (const k of Object.keys(total)) total[k] += r[k]; }
  total.weighted = rows.reduce((s, r) => s + r.weighted, 0);
  return { rows, total };
}
