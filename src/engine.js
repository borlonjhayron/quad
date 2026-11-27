import nerdamer from 'nerdamer';
import 'nerdamer/Algebra.js';
import 'nerdamer/Calculus.js';
import 'nerdamer/Solve.js';
import { evaluate } from 'mathjs';

export const norm = (s = '') => s
  .replace(/×/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/π/g, 'pi')
  .replace(/²/g, '^2').replace(/³/g, '^3').replace(/½/g, '(1/2)')
  .replace(/√\(?([^)\s]+)\)?/g, 'sqrt($1)').replace(/(\d+(?:\.\d+)?)%/g, '($1/100)')
  .replace(/(\d)\s*([a-zA-Z(])/g, '$1*$2').replace(/\)\s*([\w(])/g, ')*$1').trim();

export const tex = (s) => {
  try { const n = norm(s); return n ? n.split('=').map((p) => nerdamer(p).toTeX()).join('=') : ''; }
  catch { return null; }
};

const splitTop = (s) => {
  const out = []; let d = 0, c = '';
  for (const ch of s) {
    if ('(['.includes(ch)) d++;
    if (')]'.includes(ch)) d--;
    if (ch === ',' && d === 0) { out.push(c); c = ''; } else c += ch;
  }
  out.push(c);
  return out.filter((x) => x.trim());
};

// Real roots of an equation, each verified by substitution.
export function rootsOf(eq, v = 'x') {
  const [l, r = '0'] = norm(eq).split('=');
  const f = `(${l})-(${r})`;
  const items = splitTop(nerdamer.solve(f, v).toString().replace(/^\[|\]$/g, ''));
  const roots = [];
  for (const it of items) {
    try {
      const n = evaluate(it);
      if (typeof n !== 'number' || !isFinite(n)) continue;
      const res = evaluate(f, { [v]: n });
      if (typeof res === 'number' && Math.abs(res) < 1e-6) roots.push({ n, tex: nerdamer(it).toTeX() });
    } catch { /* skip non-real or unverifiable root */ }
  }
  roots.sort((a, b) => a.n - b.n);
  return roots.filter((r2, i) => !i || Math.abs(r2.n - roots[i - 1].n) > 1e-8);
}

const UNSUPPORTED = 'This one needs AI reasoning — start Ollama and choose a model in Settings, or rewrite it in standard notation.';

export function solveCard(c) {
  const v = c.v || 'x', src = norm(c.text || '');
  if (!src) return { s: 'warn', msg: 'Type a problem first.' };
  if (c.kind === 'word' || /\blim\b|limit|\bode\b|y'|dy\/dx|prove|proof/i.test(c.text || '')) return { s: 'warn', ai: true, msg: UNSUPPORTED };
  if ((src.match(/\(/g) || []).length !== (src.match(/\)/g) || []).length) return { s: 'warn', msg: 'Parentheses are unbalanced.' };
  try {
    if (c.kind === 'equation') {
      if (!src.includes('=')) return { s: 'warn', msg: 'An equation needs an = sign.' };
      const r = rootsOf(src, v);
      if (!r.length) return { s: 'warn', msg: 'No real solutions found for this equation.' };
      return { s: 'ok', badge: 'cas', tex: r.map((x) => `${v}=${x.tex}`).join(',\\;\\text{ or }\\;'), roots: r.map((x) => x.n) };
    }
    if (c.kind === 'derivative') { const t = nerdamer.diff(src, v); return { s: 'ok', badge: 'cas', tex: t.toTeX(), f: t.toString() }; }
    if (c.kind === 'integral') {
      const t = nerdamer(`integrate(${src},${v})`);
      if (/integrate/.test(t.toString())) throw new Error('unsupported');
      return { s: 'ok', badge: 'cas', tex: t.toTeX() + '+C', f: t.toString() };
    }
    const hasVar = /[a-z]/i.test(src.replace(/pi|sin|cos|tan|sqrt|log|ln|exp|abs/gi, ''));
    const t = hasVar ? nerdamer(`simplify(${src})`) : nerdamer(src).evaluate();
    const s = t.toString();
    if (/inf|undefined|nan/i.test(s)) return { s: 'warn', msg: 'Undefined — division by zero or a domain error.' };
    if (/\bi\b/.test(s)) return { s: 'warn', msg: 'Not a real number — square root of a negative, or log of a non-positive.' };
    return { s: 'ok', badge: 'cas', tex: t.toTeX(), f: s };
  } catch (e) {
    return /division by zero/i.test(String(e && e.message)) ? { s: 'warn', msg: 'Division by zero.' } : { s: 'warn', ai: true, msg: UNSUPPORTED };
  }
}

// -1 differs, 0 no usable sample points, >0 equal at that many points
const sample = (a, b, v) => {
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const x = -10 + (20 * i) / 11;
    try {
      const p = evaluate(a, { [v]: x }), q = evaluate(b, { [v]: x });
      if (typeof p !== 'number' || typeof q !== 'number' || !isFinite(p) || !isFinite(q)) continue;
      n++;
      if (Math.abs(p - q) > 1e-7 * Math.max(1, Math.abs(p))) return -1;
    } catch { /* pole or domain gap: skip */ }
  }
  return n;
};
const near = (a, b) => Math.abs(a - b) < 1e-8;

export function checkAnswer(c, mine) {
  const v = c.v || 'x', sol = solveCard(c);
  if (sol.s !== 'ok') return { v: 'unv', msg: "The engine can't solve this problem, so there's nothing to compare against." };
  if (!mine.trim()) return { v: 'unv', msg: 'Type your answer first.' };
  try {
    if (c.kind === 'equation') {
      const got = [];
      norm(mine.replace(/\bor\b|\band\b|;/gi, ',')).split(',').forEach((p) => {
        const n = evaluate(p.replace(/^\s*[a-z]\s*=/i, '').replace(/=\s*[a-z]\s*$/i, ''));
        if (typeof n !== 'number') throw new Error('nonreal');
        if (!got.some((g) => near(g, n))) got.push(n);
      });
      const fmt = (a) => a.map((n) => `${v} = ${+n.toFixed(6)}`).join(', ');
      const miss = sol.roots.filter((r) => !got.some((g) => near(g, r)));
      const extra = got.filter((g) => !sol.roots.some((r) => near(g, r)));
      if (!miss.length && !extra.length) return { v: 'ok', badge: 'cas' };
      const why = [miss.length && `Missing: ${fmt(miss)}.`, extra.length && `Doesn't satisfy the equation: ${fmt(extra)}.`].filter(Boolean).join(' ');
      return { v: 'bad', msg: `Expected ${fmt(sol.roots)}; you gave ${fmt(got)}. ${why}` };
    }
    const a = norm(mine).replace(/\+\s*C$/i, ''), b = sol.f;
    try { if (nerdamer(`simplify((${a})-(${b}))`).toString() === '0') return { v: 'ok', badge: 'cas' }; } catch { /* fall through */ }
    const n = sample(a, b, v);
    if (n > 0) return { v: 'ok', badge: 'num' };
    if (n < 0) return { v: 'bad', msg: `Expected ${b}; you gave ${a}.` };
    return { v: 'unv', msg: "Couldn't compare these automatically." };
  } catch { return { v: 'unv', msg: "Couldn't read your answer — try standard notation." }; }
}

// Line-by-line: each line must keep the solution set of the line before it.
export function checkSteps(c, lines) {
  const v = c.v || 'x', out = lines.map(() => ({ s: 'idle' }));
  const fmt = (a) => `{${a.map((n) => +n.toFixed(6)).join(', ')}}`;
  let prev = null;
  for (let i = 0; i < lines.length; i++) {
    let cur = null;
    try { const n = norm(lines[i]); if (n.includes('=')) cur = rootsOf(n, v).map((r) => r.n); } catch { cur = null; }
    if (!cur) { out[i] = { s: 'unv', msg: "Couldn't verify this line — unparseable is not the same as wrong." }; prev = null; continue; }
    if (i > 0 && prev) {
      const same = prev.length === cur.length && prev.every((p, j) => near(p, cur[j]));
      if (!same) {
        out[i] = { s: 'err', msg: `Not equivalent to line ${i}: solutions change from ${fmt(prev)} to ${fmt(cur)}.` };
        for (let j = i + 1; j < lines.length; j++) out[j] = { s: 'skip' };
        return out;
      }
    }
    out[i] = { s: 'ok' };
    prev = cur;
  }
  return out;
}
