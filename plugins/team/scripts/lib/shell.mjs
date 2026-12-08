// Best-effort shell command splitter for the guard. It is not a full shell parser:
// it understands quotes, escapes, $( ), heredocs, ; && || | & and newlines, redirects,
// and unwraps `bash -c "…"`, `env X=1 cmd`, `sudo`, `nohup`, `time`, `command`, `exec`.

/**
 * @returns {Array<{words:string[], redirects:string[], heredoc:string, pipeFrom:boolean, pipeTo:boolean, sudo:boolean}>}
 */
export function parseCommand(src, depth = 0) {
  const segments = [];
  let words = [];
  let word = '';
  let inWord = false;
  let redirects = [];
  let heredocs = []; // pending delimiters for this line
  let heredocBody = '';
  let pendingRedirect = false;
  let pipeFrom = false;
  let i = 0;

  const pushWord = () => {
    if (!inWord) return;
    if (pendingRedirect) { redirects.push(word); pendingRedirect = false; }
    else words.push(word);
    word = ''; inWord = false;
  };
  const endSegment = (pipeTo = false) => {
    pushWord();
    if (words.length || redirects.length) {
      segments.push({ words, redirects, heredoc: heredocBody, pipeFrom, pipeTo });
    }
    pipeFrom = pipeTo;
    words = []; redirects = []; heredocBody = '';
  };

  while (i < src.length) {
    const c = src[i];
    if (c === '\\' && i + 1 < src.length) {
      if (src[i + 1] === '\n') { i += 2; continue; }
      word += src[i + 1]; inWord = true; i += 2; continue;
    }
    if (c === "'") {
      const end = src.indexOf("'", i + 1);
      const stop = end === -1 ? src.length : end;
      word += src.slice(i + 1, stop); inWord = true; i = stop + 1; continue;
    }
    if (c === '"') {
      let j = i + 1;
      let buf = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length && '"\\$`'.includes(src[j + 1])) { buf += src[j + 1]; j += 2; continue; }
        buf += src[j]; j++;
      }
      word += buf; inWord = true; i = j + 1; continue;
    }
    if (c === '$' && src[i + 1] === '(') {
      // keep $( … ) as one opaque chunk inside the current word
      let d = 0; let j = i + 1;
      for (; j < src.length; j++) {
        if (src[j] === '(') d++;
        else if (src[j] === ')') { d--; if (d === 0) break; }
      }
      word += src.slice(i, j + 1); inWord = true; i = j + 1; continue;
    }
    if (c === '#' && !inWord) {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl; continue;
    }
    if (c === '\n') {
      endSegment(false);
      i++;
      // consume heredoc bodies that start after this newline
      for (const h of heredocs) {
        const lines = [];
        while (i < src.length) {
          const nl = src.indexOf('\n', i);
          const line = src.slice(i, nl === -1 ? src.length : nl);
          i = nl === -1 ? src.length : nl + 1;
          const cmp = h.strip ? line.replace(/^\t+/, '') : line;
          if (cmp === h.delim) break;
          lines.push(line);
        }
        if (segments.length) segments[segments.length - 1].heredoc += lines.join('\n') + '\n';
      }
      heredocs = [];
      continue;
    }
    if (c === ' ' || c === '\t') { pushWord(); i++; continue; }
    if (c === ';') { endSegment(false); i++; continue; }
    if (c === '&' && src[i + 1] === '&') { endSegment(false); i += 2; continue; }
    if (c === '|' && src[i + 1] === '|') { endSegment(false); i += 2; continue; }
    if (c === '|') { endSegment(true); i += src[i + 1] === '&' ? 2 : 1; continue; }
    if (c === '&' && src[i + 1] === '>') { pushWord(); pendingRedirect = true; i += src[i + 2] === '>' ? 3 : 2; continue; }
    if (c === '&') { endSegment(false); i++; continue; }
    if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<') {
      pushWord();
      let j = i + 2;
      let strip = false;
      if (src[j] === '-') { strip = true; j++; }
      while (src[j] === ' ') j++;
      let delim = '';
      while (j < src.length && !/[\s;&|<>]/.test(src[j])) { delim += src[j]; j++; }
      delim = delim.replace(/^['"]|['"]$/g, '');
      if (delim) heredocs.push({ delim, strip });
      i = j; continue;
    }
    if (c === '<' && src[i + 1] === '<' && src[i + 2] === '<') { pushWord(); i += 3; continue; } // here-string: next word is data
    if (c === '>' || (c === '<' && src[i + 1] !== '(')) {
      // fd prefix like 2> or 1>> : the digits were collected as a word
      if (inWord && /^\d+$/.test(word)) { word = ''; inWord = false; } else pushWord();
      let j = i + 1;
      if (src[j] === '>') j++;
      if (src[j] === '&') { // 2>&1 / >&2
        j++;
        while (j < src.length && /[0-9-]/.test(src[j])) j++;
        i = j; continue;
      }
      if (c === '>') pendingRedirect = true;
      else pendingRedirect = false; // input redirect: the next word is a file we only read
      i = j; continue;
    }
    word += c; inWord = true; i++;
  }
  endSegment(false);

  // unwrap wrappers and nested shells
  const out = [];
  for (const seg of segments) {
    const s = { ...seg, sudo: false };
    let w = s.words.slice();
    for (;;) {
      while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w.shift();
      if (!w.length) break;
      const p = base(w[0]);
      if (p === 'sudo' || p === 'doas') { s.sudo = true; w.shift(); while (w[0]?.startsWith('-')) w.shift(); continue; }
      if (p === 'env') { w.shift(); while (w[0] && (w[0].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]))) w.shift(); continue; }
      if (['nohup', 'time', 'command', 'builtin', 'exec', 'nice', 'caffeinate'].includes(p)) { w.shift(); while (w[0]?.startsWith('-')) w.shift(); continue; }
      // Flutter version managers: `fvm flutter pub add x`, `fvm spawn 3.24.0 flutter test`, `fvm exec dart …` = the inner command
      if (p === 'fvm') {
        const i = ['flutter', 'dart'].includes(w[1]) ? 1 : w[1] === 'exec' ? 2 : w[1] === 'spawn' ? 3 : -1;
        if (i !== -1 && w[i]) { w.splice(0, i); continue; }
      }
      break;
    }
    s.words = w;
    const p = base(w[0] || '');
    if (depth < 3 && ['bash', 'sh', 'zsh', 'dash'].includes(p)) {
      const ci = w.findIndex((x) => x === '-c' || /^-[a-z]*c$/.test(x));
      if (ci !== -1 && w[ci + 1] !== undefined) {
        for (const inner of parseCommand(w[ci + 1], depth + 1)) out.push({ ...inner, sudo: inner.sudo || s.sudo });
        continue;
      }
    }
    if (depth < 3 && p === 'eval' && w.length > 1) {
      for (const inner of parseCommand(w.slice(1).join(' '), depth + 1)) out.push({ ...inner, sudo: inner.sudo || s.sudo });
      continue;
    }
    out.push(s);
  }
  return out;
}

export function base(p) { return (p || '').split('/').pop(); }

/** Files a segment may write to (best effort). */
export function writeTargets(seg) {
  const t = [...seg.redirects.filter((r) => r && !r.startsWith('&') && r !== '/dev/null' && !r.startsWith('/dev/'))];
  const w = seg.words;
  const p = base(w[0] || '');
  const args = w.slice(1).filter((a) => !a.startsWith('-'));
  if (p === 'tee') t.push(...args);
  if (p === 'sed' && w.some((a) => a === '-i' || a.startsWith('-i') || a === '--in-place')) {
    // sed -i [''] 's/…/…/' files…  → files are the args after the script
    const rest = w.slice(1).filter((a) => !a.startsWith('-') && a !== '');
    t.push(...rest.slice(1));
  }
  if (['cp', 'mv', 'install', 'rsync', 'ln'].includes(p) && args.length >= 2) t.push(args[args.length - 1]);
  if (['rm', 'rmdir', 'touch', 'truncate', 'unlink', 'mkdir', 'chmod', 'chown'].includes(p)) t.push(...args);
  if (p === 'perl' && w.some((a) => /^-[a-z]*i/.test(a))) t.push(...args.slice(1));
  return t;
}
