import { create } from 'zustand';
import { solveCard, checkSteps } from './engine.js';
import { loadSettings, saveSettings } from './ai.js';

const KEY = 'quad:v1';
const uid = () => Math.random().toString(36).slice(2, 9);
const mk = (kind, x, y, o = {}) => ({ id: uid(), kind, x, y, w: 340, text: '', v: 'x', mode: 'answer', mine: '', lines: [''], ...o });
const safe = (f, d) => { try { return f(); } catch { return d; } };

function seed() {
  const eq = mk('equation', 60, 80, { text: 'x^2-5x+6=0' });
  eq.res = safe(() => solveCard(eq), null);
  const steps = mk('equation', 460, 80, { text: '2x+6=14', mode: 'steps', lines: ['2x+6=14', '2x=14-6', '2x=20', 'x=10'] });
  steps.chk = safe(() => ({ type: 'steps', out: checkSteps(steps, steps.lines) }), null);
  const ring = Array.from({ length: 34 }, (_, i) => [200 + 150 * Math.cos((i / 33) * 6.6), 290 + 36 * Math.sin((i / 33) * 6.6), 0.5]);
  const arrow = [[420, 380, .5], [380, 340, .5], [345, 312, .5], [356, 336, .5], [345, 312, .5], [372, 308, .5]];
  const A = { id: uid(), name: 'Algebra Lab', strokes: [{ id: uid(), c: '#E03131', w: 3, t: 'pen', p: ring }, { id: uid(), c: '#E03131', w: 3, t: 'pen', p: arrow }],
    cards: [mk('note', -20, -70, { w: 260, text: 'Welcome to Quad! Draw anywhere, drop math cards, press Solve for the final answer, or use Check to verify your own work.', color: '#FFE066' }), eq, steps], vp: { x: 120, y: 120, k: 1 }, updated: Date.now() };
  const B = { id: uid(), name: 'Calculus & Matrices', strokes: [], vp: { x: 120, y: 100, k: 1 }, updated: Date.now(),
    cards: [mk('derivative', 40, 20, { text: 'sin(x^2)' }), mk('integral', 40, 270, { text: '2x' }),
      mk('note', 440, 40, { w: 260, text: 'Local AI via Ollama handles word problems & proofs — choose a model in Settings.', color: '#CFE3FF' })] };
  return [A, B];
}

function load() {
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.v === 1 && d.boards.length) return d; } catch { /* ignore */ }
  return null;
}

const H = {};
const snap = (b) => JSON.stringify({ strokes: b.strokes, cards: b.cards });
export const curBoard = (s) => s.boards.find((b) => b.id === s.cur);
const saved = load(), boards0 = saved ? saved.boards : seed();

export const useStore = create((set) => ({
  boards: boards0, cur: saved && boards0.some((b) => b.id === saved.cur) ? saved.cur : boards0[0].id,
  tool: 'pen', color: '#22303C', width: 3, sel: null, saved: true, toast: '', drawer: false, menu: false,
  settings: loadSettings(), aiStatus: { s: 'checking' }, modal: false,
  patch: (p) => set(p),
  setSettings: (p) => set((s) => { const n = { ...s.settings, ...p }; saveSettings(n); return { settings: n }; }),
  mut: (fn, rec = true) => set((s) => {
    const b = curBoard(s), h = (H[b.id] = H[b.id] || { p: [], f: [] });
    if (rec) { h.p.push(snap(b)); if (h.p.length > 100) h.p.shift(); h.f = []; }
    return { boards: s.boards.map((x) => (x.id === b.id ? { ...fn(x), updated: Date.now() } : x)), saved: false };
  }),
  vp: (v) => set((s) => ({ boards: s.boards.map((b) => (b.id === s.cur ? { ...b, vp: v } : b)), saved: false })),
  undo: () => set((s) => {
    const b = curBoard(s), h = H[b.id];
    if (!h || !h.p.length) return s;
    h.f.push(snap(b));
    return { boards: s.boards.map((x) => (x.id === b.id ? { ...x, ...JSON.parse(h.p.pop()) } : x)), sel: null, saved: false };
  }),
  redo: () => set((s) => {
    const b = curBoard(s), h = H[b.id];
    if (!h || !h.f.length) return s;
    h.p.push(snap(b));
    return { boards: s.boards.map((x) => (x.id === b.id ? { ...x, ...JSON.parse(h.f.pop()) } : x)), sel: null, saved: false };
  }),
  rename: (id, name) => set((s) => ({ boards: s.boards.map((b) => (b.id === id ? { ...b, name } : b)), saved: false })),
  newBoard: () => set((s) => { const b = { id: uid(), name: 'Untitled board', strokes: [], cards: [], vp: { x: 200, y: 140, k: 1 }, updated: Date.now() }; return { boards: [...s.boards, b], cur: b.id, sel: null, drawer: false, saved: false }; }),
  dupBoard: (id) => set((s) => { const o = s.boards.find((b) => b.id === id), b = { ...JSON.parse(JSON.stringify(o)), id: uid(), name: o.name + ' copy', updated: Date.now() }; return { boards: [...s.boards, b], cur: b.id, sel: null, saved: false }; }),
  delBoard: (id) => set((s) => {
    if (s.boards.length < 2) return { toast: 'Keep at least one board.' };
    const boards = s.boards.filter((b) => b.id !== id);
    return { boards, cur: s.cur === id ? boards[0].id : s.cur, sel: null, saved: false };
  }),
  addCard: (kind) => set((s) => {
    const b = curBoard(s), st = document.querySelector('.stage'), W = st ? st.clientWidth : 800, Hh = st ? st.clientHeight : 600;
    const c = mk(kind, (W / 2 - b.vp.x) / b.vp.k - 170, (Hh / 3 - b.vp.y) / b.vp.k, kind === 'note' ? { w: 240, color: '#FFE066' } : {});
    const h = (H[b.id] = H[b.id] || { p: [], f: [] }); h.p.push(snap(b)); h.f = [];
    return { boards: s.boards.map((x) => (x.id === b.id ? { ...x, cards: [...x.cards, c], updated: Date.now() } : x)), sel: c.id, menu: false, tool: 'select', saved: false };
  }),
}));

let t;
useStore.subscribe((s, p) => {
  if (s.boards === p.boards && s.cur === p.cur) return;
  clearTimeout(t);
  t = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ v: 1, boards: s.boards, cur: s.cur })); useStore.setState({ saved: true }); }
    catch { useStore.setState({ toast: 'Storage is full — Quad keeps working, but changes may not be saved.' }); }
  }, 500);
});
