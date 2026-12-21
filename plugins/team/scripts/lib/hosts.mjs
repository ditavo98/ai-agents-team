// Host adapters: everything that differs between agent CLIs lives here.
//   - how a worker runs headless (claude -p / gemini -p / codex exec)
//   - how a host's hook input looks and how a hook answers it
//   - the small pointer files `team.mjs install <host>` writes
// The rest of the harness (team.mjs, guard.mjs, CONTRACT, roles, knowledge/) is host-neutral.
import fs from 'node:fs';
import path from 'node:path';
import { userDir, home, loadHome, readJSON, exists } from './common.mjs';

export const WORKER_HOSTS = ['claude', 'gemini', 'codex'];
export const ALL_HOSTS = [...WORKER_HOSTS, 'generic'];

/** Best guess of the host whose shell is running us (env vars the hosts set for their shell tool). */
export function detectHost(env = process.env) {
  if (env.TEAM_HOST && ALL_HOSTS.includes(env.TEAM_HOST)) return env.TEAM_HOST;
  if (env.CLAUDECODE === '1') return 'claude';
  if (env.GEMINI_CLI === '1') return 'gemini';
  if (env.CODEX_SANDBOX || env.CODEX_MANAGED_BY_NPM || env.CODEX_MANAGED_BY_BUN) return 'codex';
  return null;
}

// ---------------------------------------------------------------- workers (headless runs)
const hostBin = (host) => process.env[`TEAM_${host.toUpperCase()}_BIN`] || host;
/** Is this program runnable (absolute path, or found on PATH)? */
export function onPath(bin) {
  if (path.isAbsolute(bin)) return exists(bin);
  return (process.env.PATH || '').split(path.delimiter).some((d) => d && exists(path.join(d, bin)));
}
/**
 * argv for one headless worker run.
 * @param {{prompt:string, role:string, readOnly:boolean, tools:string[], lastFile:string, model?:string}} o
 */
export function workerCommand(host, o) {
  const m = o.model ? String(o.model) : '';
  switch (host) {
    case 'claude': // only the role's tools, pre-approved; no MCP servers or skills (they cost context on every
      // turn); the team plugin's hooks still guard every call (so never --bare, which skips hooks)
      return [hostBin(host), ['-p', o.prompt, '--permission-mode', 'acceptEdits', ...(m ? ['--model', m] : []),
        '--allowedTools', o.tools.join(','), ...(o.tools.length ? ['--tools', o.tools.join(',')] : []),
        '--strict-mcp-config', '--disable-slash-commands']];
    case 'gemini': // headless Gemini cannot answer prompts: yolo, and the team extension's hooks guard every call
      return [hostBin(host), [...(m ? ['-m', m] : []), '--approval-mode', 'yolo', '-p', o.prompt]];
    case 'codex': // no hooks: Codex's own sandbox is the guard (read-only roles get a read-only sandbox)
      return [hostBin(host), ['exec', '--sandbox', o.readOnly ? 'read-only' : 'workspace-write', '--skip-git-repo-check',
        '--output-last-message', o.lastFile, ...(m ? ['-m', m] : []), o.prompt]];
    default:
      return null;
  }
}

/** Is the mechanical guard wired into this host on this machine? yes | no | sandbox */
export function guardStatus(host) {
  if (host === 'codex') return 'sandbox';
  if (host === 'gemini') {
    const dir = loadHome().gemini_extension || path.join(userDir(), 'hosts', 'gemini');
    return exists(path.join(dir, 'hooks', 'hooks.json')) ? 'yes' : 'no';
  }
  if (host === 'claude') {
    const reg = readJSON(path.join(home(), '.claude', 'plugins', 'installed_plugins.json'), {});
    const keys = Object.keys(reg.plugins || reg || {});
    return keys.some((k) => k.startsWith('team@')) ? 'yes' : 'no';
  }
  return 'no';
}

// ---------------------------------------------------------------- hooks: input
// Gemini CLI tool names → the Claude Code names the guard logic is written against.
const GEMINI_TOOLS = {
  run_shell_command: 'Bash', read_file: 'Read', read_many_files: 'ReadMany', write_file: 'Write', replace: 'Edit',
  glob: 'Glob', list_directory: 'Glob', search_file_content: 'Grep', grep_search: 'Grep',
};
export const GEMINI_GUARDED_TOOLS = Object.keys(GEMINI_TOOLS);

/** Turn any host's hook input into the shape guard.mjs reads (Claude Code's). */
export function normalizeHookInput(input, host) {
  if (host !== 'gemini') return input;
  const ti = { ...(input.tool_input || {}) };
  const tool = GEMINI_TOOLS[input.tool_name] || input.tool_name;
  const cwd = input.cwd || process.env.GEMINI_PROJECT_DIR || process.cwd();
  const out = { ...input, cwd, tool_name: tool, tool_input: ti };
  if (['Read', 'Write', 'Edit'].includes(tool)) ti.file_path = ti.file_path || ti.absolute_path || ti.path;
  if (['Grep', 'Glob'].includes(tool)) ti.path = ti.dir_path || ti.path || ti.directory;
  if (tool === 'ReadMany') ti.paths = [].concat(ti.paths || [], ti.include || []);
  if (tool === 'Bash') { const d = ti.dir_path || ti.directory; if (d) out.cwd = path.resolve(cwd, d); }
  return out;
}

// ---------------------------------------------------------------- hooks: output
/** How a hook says "deny this tool call": { stdout, stderr, code }. */
export function denyOutput(host, reason) {
  if (host === 'gemini') return { stdout: '', stderr: reason + '\n', code: 2 }; // exit 2 = blocking, stderr = reason
  return {
    stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }),
    stderr: '', code: 0,
  };
}
const GEMINI_EVENT = { PostToolUse: 'AfterTool', UserPromptSubmit: 'BeforeAgent', SessionStart: 'SessionStart' };
/** Extra context for the model after a hook event (event named the Claude way). */
export function contextOutput(host, event, text) {
  if (host === 'gemini') return JSON.stringify({ hookSpecificOutput: { hookEventName: GEMINI_EVENT[event] || event, additionalContext: text } });
  if (event === 'PostToolUse') return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } });
  return text; // UserPromptSubmit / SessionStart: plain stdout becomes context
}

// ---------------------------------------------------------------- install: pointer files
const q = (p) => JSON.stringify(p);
const playbookCmd = (teamBin, host) => `node ${q(teamBin)} playbook --host ${host}`;

export function geminiExtension({ teamBin, guardBin, version }) {
  const hook = (name, cmd, matcher) => ({ ...(matcher ? { matcher } : {}), hooks: [{ name, type: 'command', command: cmd, timeout: 10000 }] });
  return {
    'gemini-extension.json': JSON.stringify({
      name: 'ai-agents-team', version,
      description: 'AI team: /team:lead manager + role-locked workers, guard hooks, shared rules and decisions',
      contextFileName: 'TEAM.md',
    }, null, 2) + '\n',
    'TEAM.md': [
      '# AI team (ai-agents-team)',
      '',
      `The user can run \`/team:lead <task>\`, or ask for the daily report ("daily report", "report cuối ngày"). Then you are the MANAGER: run \`${playbookCmd(teamBin, 'gemini')}\` and follow it exactly.`,
      `TEAM_BIN: ${teamBin}`,
      '',
    ].join('\n'),
    'commands/team/lead.toml': [
      'description = "AI team manager: clarify, plan, dispatch role-locked workers, report"',
      'prompt = """',
      'The user ran /team:lead. You are the MANAGER of the AI team (host: gemini).',
      `Before anything else, run this shell command and follow the playbook it prints, exactly:`,
      playbookCmd(teamBin, 'gemini'),
      '',
      'Arguments: {{args}}',
      '"""',
      '',
    ].join('\n'),
    'hooks/hooks.json': JSON.stringify({
      hooks: {
        BeforeTool: [hook('team-guard', `node ${q(guardBin)} pre --host gemini`, GEMINI_GUARDED_TOOLS.join('|'))],
        AfterTool: [hook('team-guard-post', `node ${q(guardBin)} post --host gemini`, 'run_shell_command')],
        BeforeAgent: [hook('team-prompt', `node ${q(guardBin)} prompt --host gemini`)],
        SessionStart: [hook('team-brief', `node ${q(teamBin)} brief --if-active --hook --host gemini`, 'resume')],
      },
    }, null, 2) + '\n',
  };
}

export function codexPrompt({ teamBin }) {
  return [
    '---',
    'description: AI team manager (clarify, plan, role-locked workers, report)',
    'argument-hint: <task> | status | resume | end | report [dd/MM]',
    '---',
    '<!-- written by ai-agents-team: team.mjs install codex -->',
    'You are the MANAGER of the AI team (host: codex).',
    'Before anything else, run this shell command and follow the playbook it prints, exactly:',
    playbookCmd(teamBin, 'codex'),
    '',
    'Arguments: $ARGUMENTS',
    '',
  ].join('\n');
}

/** Agent Skills format: works in any host that loads SKILL.md folders. */
export function pointerSkill({ teamBin, host }) {
  return [
    '---',
    'name: team-lead',
    'description: AI team manager. Use when the user runs /team-lead or /team:lead, or asks the AI team to handle a task: clarify, plan, dispatch role-locked workers (architect, dev, qa, designer, reviewer, security), report in Vietnamese. Also use it when the user asks for the daily report ("daily report", "report cuối ngày").',
    '---',
    '<!-- written by ai-agents-team: team.mjs install skill -->',
    `Run \`${playbookCmd(teamBin, host)}\` and follow the playbook it prints, exactly.`,
    "The user's message is the task (or status | resume | end | report [dd/MM]).",
    '',
  ].join('\n');
}

export function agentsMdSnippet({ teamBin, host }) {
  return [
    '## AI team (ai-agents-team)',
    'When the user asks the AI team to handle a task ("/team:lead …", "team lead: …") or asks for the daily report, you are the MANAGER:',
    `run \`${playbookCmd(teamBin, host)}\` and follow the playbook it prints, exactly.`,
  ].join('\n');
}

export function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
  }
}
