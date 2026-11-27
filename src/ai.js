// Local Ollama client: settings, health, model list, solve and check calls.
const SKEY = 'quad:settings';
export const DEFAULTS = { v: 2, aiEnabled: true, baseUrl: '/ollama', model: '' };

export class AiError extends Error { constructor(code, message) { super(message); this.code = code; } }
const MSG = {
  down: 'Ollama is not reachable. Start it (ollama serve) or check the Server URL in Settings.',
  nomodel: 'No model is installed. Pull one: ollama pull qwen2.5-math:7b',
  notfound: 'That model is not installed. Pick an installed model in Settings.',
  timeout: 'The model took longer than 90 seconds. Try a smaller model.',
  badjson: 'The model returned malformed output twice. Try again, or pick a different model.',
};
const err = (code, text) => new AiError(code, text || MSG[code]);

export function saveSettings(s) { try { localStorage.setItem(SKEY, JSON.stringify(s)); } catch { /* storage full: keep running */ } }

// Rebuilds settings from a whitelist. Anything stored in an older shape is dropped by the rewrite.
export function loadSettings() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(SKEY)); } catch { raw = null; }
  const ok = raw && typeof raw === 'object' && raw.v === 2;
  const s = {
    v: 2,
    aiEnabled: raw && typeof raw.aiEnabled === 'boolean' ? raw.aiEnabled : true,
    baseUrl: ok && typeof raw.baseUrl === 'string' && raw.baseUrl.trim() ? raw.baseUrl.trim() : '/ollama',
    model: ok && typeof raw.model === 'string' ? raw.model : '',
  };
  if (!ok) saveSettings(s);
  return s;
}

export const resolveModel = (saved, names) => (names.includes(saved) ? saved : names[0] || '');
const base = (S) => String(S.baseUrl || '').trim().replace(/\/+$/, '') || '/ollama';

async function req(S, path, { body, timeout = 90000, signal } = {}) {
  const ctl = new AbortController();
  let timedOut = false;
  const t = setTimeout(() => { timedOut = true; ctl.abort(); }, timeout);
  const onAbort = () => ctl.abort();
  if (signal) signal.addEventListener('abort', onAbort);
  try {
    const r = await fetch(base(S) + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    if (!r.ok) {
      let m = '';
      try { m = String((await r.json()).error || ''); } catch { /* no JSON body */ }
      if (r.status === 404 && /model/i.test(m)) throw err('notfound');
      if (!m && r.status >= 500) throw err('down');
      throw err('http', `Ollama returned ${r.status}${m ? ': ' + m : ''}.`);
    }
    return await r.json();
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (signal && signal.aborted) throw err('abort', 'Cancelled.');
    if (timedOut) throw err('timeout');
    throw err('down');
  } finally {
    clearTimeout(t);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export async function ping(S, signal) {
  const t0 = performance.now();
  const j = await req(S, '/api/version', { timeout: 5000, signal });
  return { version: String(j.version || 'unknown'), ms: Math.round(performance.now() - t0) };
}
export async function listModels(S, signal) {
  const j = await req(S, '/api/tags', { timeout: 8000, signal });
  return (Array.isArray(j.models) ? j.models : []).map((m) => m.name).filter(Boolean).sort();
}

// First balanced {...} after stripping code fences; string-aware.
export function extractJson(text) {
  const s = String(text).replace(/```(?:json)?/gi, '');
  const i = s.indexOf('{');
  if (i < 0) throw new Error('no json');
  let d = 0, q = false, esc = false;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (q) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') q = false; continue; }
    if (c === '"') q = true;
    else if (c === '{') d++;
    else if (c === '}' && --d === 0) return JSON.parse(s.slice(i, j + 1));
  }
  throw new Error('unbalanced json');
}

const str = (v) => typeof v === 'string';
const vSolve = (j) => {
  if (!str(j.answer_latex) || !j.answer_latex.trim() || (j.note != null && !str(j.note))) throw new Error('schema');
  return { answer_latex: j.answer_latex.trim(), answer_text: str(j.answer_text) ? j.answer_text.trim() : '', note: j.note ? j.note.trim() : null };
};
const vCheck = (j) => {
  if (!['correct', 'incorrect', 'unverifiable'].includes(j.verdict) || !Array.isArray(j.lines)) throw new Error('schema');
  const lines = j.lines.map((l) => {
    if (!l || typeof l.i !== 'number' || !['ok', 'error', 'unverified'].includes(l.status)) throw new Error('schema');
    return { i: l.i, status: l.status, reason: str(l.reason) ? l.reason.trim().split(/\s+/).slice(0, 20).join(' ') : '' };
  });
  return {
    verdict: j.verdict, lines,
    first_error_line: typeof j.first_error_line === 'number' ? j.first_error_line : null,
    correct_answer_latex: str(j.correct_answer_latex) && j.correct_answer_latex.trim() ? j.correct_answer_latex.trim() : null,
  };
};

const SOLVE_SYS = 'You are a math answer engine for students. Reply with ONLY a JSON object: {"answer_latex": string, "answer_text": string, "note": string|null}. Give the FINAL ANSWER ONLY. Never include steps, derivations, hints or explanations. "note" is one short caveat (such as a domain restriction) or null. Write answer_latex as plain LaTeX without $ delimiters. Trig uses radians. English only.';
const CHECK_SYS = 'You verify a student\'s math work. Reply with ONLY a JSON object: {"verdict":"correct|incorrect|unverifiable","first_error_line":number|null,"lines":[{"i":number,"status":"ok|error|unverified","reason":string}],"correct_answer_latex":string|null}. Lines are numbered from 1. In answer mode the student\'s final answer is line 1. Flag only the FIRST wrong line. Each reason is at most 20 words, in English. If you cannot judge reliably, use "unverifiable". Never write out a full solution.';

async function chat(S, system, user, validate, signal) {
  if (!S.model) throw err('nomodel');
  const msgs = [{ role: 'system', content: system }, { role: 'user', content: user }];
  let netRetry = true, fmtRetry = true;
  for (;;) {
    let r;
    try {
      r = await req(S, '/api/chat', { signal, body: { model: S.model, messages: msgs, stream: false, format: 'json', options: { temperature: 0, num_predict: 1024 } } });
    } catch (e) { if (e.code === 'down' && netRetry) { netRetry = false; continue; } throw e; }
    const content = (r.message && r.message.content) || '';
    try { return validate(extractJson(content)); }
    catch {
      if (!fmtRetry) throw err('badjson');
      fmtRetry = false;
      msgs.push({ role: 'assistant', content }, { role: 'user', content: 'Return valid JSON only, matching the schema exactly.' });
    }
  }
}

export const aiSolve = (S, c, signal) => chat(S, SOLVE_SYS, `Problem type: ${c.kind}. Variable: ${c.v || 'x'}.\nProblem: ${c.text}`, vSolve, signal);
export const aiCheck = (S, c, lines, mode, signal) => chat(S, CHECK_SYS,
  `Problem: ${c.text}\nMode: ${mode}\n` + (mode === 'answer' ? `Student's final answer: ${lines[0]}` : 'Student work, one numbered line each:\n' + lines.map((l, i) => `${i + 1}. ${l}`).join('\n')),
  vCheck, signal);
