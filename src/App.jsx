import React, { useEffect, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import getStroke from 'perfect-freehand';
import { useStore, curBoard } from './store.js';
import { solveCard, checkAnswer, checkSteps, tex } from './engine.js';
import { aiSolve, aiCheck, ping, listModels, resolveModel } from './ai.js';

const COLORS = ['#22303C', '#2456E6', '#E03131', '#1F9D63', '#E8930C', '#7C5CFC', '#8A5A3C', '#FFE066'];
const WIDTHS = [2, 3, 5, 8];
const PAPER = ['#FFE066', '#FFC9DE', '#C7F0D8', '#CFE3FF'];
const KINDS = { equation: 'Equation', expression: 'Expression', derivative: 'd/dx', integral: '∫', word: 'Word / other' };
const PH = { equation: 'x^2-5x+6=0', expression: '(1/2+1/3)*6', derivative: 'sin(x^2)', integral: '2x', word: 'lim x→0 sin(x)/x, or a word problem' };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const K = ({ t, d }) => <span className="k" dangerouslySetInnerHTML={{ __html: katex.renderToString(t, { throwOnError: false, displayMode: !!d }) }} />;
const bd = () => curBoard(useStore.getState());
const BADGE = { cas: ['cas', 'CAS ✓'], num: ['num', '≈ numeric'], ai: ['ai', 'Ollama ✦ — verify'] };
const Badge = ({ b }) => (BADGE[b] ? <span className={'badge ' + BADGE[b][0]}>{BADGE[b][1]}</span> : null);
let spaceDown = false;

function zoomAt(f, cx, cy) {
  const { x, y, k } = bd().vp, k2 = clamp(k * f, 0.25, 4), wx = (cx - x) / k, wy = (cy - y) / k;
  useStore.getState().vp({ x: cx - wx * k2, y: cy - wy * k2, k: k2 });
}
const stageCenter = () => { const r = document.querySelector('.stage').getBoundingClientRect(); return [r.width / 2, r.height / 2]; };

function Card({ c }) {
  const st = useStore();
  const up = (p, rec = false) => st.mut((b) => ({ ...b, cards: b.cards.map((x) => (x.id === c.id ? { ...x, ...p } : x)) }), rec);
  const word = c.kind === 'word';
  const [ai, setAi] = useState(null), ctl = useRef(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; if (ctl.current) ctl.current.abort(); }; }, []);
  useEffect(() => { if (!ai) return undefined; const id = setInterval(() => setAi((a) => (a ? { secs: a.secs + 1 } : a)), 1000); return () => clearInterval(id); }, [!!ai]);
  const runAi = async (job, fail) => {
    if (ctl.current) return;
    const c2 = new AbortController(); ctl.current = c2; setAi({ secs: 0 });
    try { await job(useStore.getState().settings, c2.signal); }
    catch (e) { if (e.code !== 'abort') { if (e.code === 'down') useStore.setState({ aiStatus: { s: 'down' } }); fail(e.message || 'The AI request failed.'); } }
    finally { ctl.current = null; if (alive.current) setAi(null); }
  };
  const solve = () => {
    if (ctl.current) return;
    const res = solveCard(c);
    if (!res.ai) return up({ res }, true);
    if (!st.settings.aiEnabled) return up({ res: { s: 'warn', msg: 'This one needs AI reasoning — turn AI on in Settings, or rewrite it in standard notation.' } }, true);
    return runAi(async (S2, sig) => { const r = await aiSolve(S2, c, sig); up({ res: { s: 'ok', badge: 'ai', tex: r.answer_latex, note: r.note } }, true); },
      (m) => up({ res: { s: 'warn', msg: m } }, true));
  };
  const checkAns = () => up({ chk: { type: 'answer', ...checkAnswer(c, c.mine) } }, true);
  const aiAns = () => {
    if (!c.mine.trim()) return up({ chk: { type: 'answer', v: 'unv', msg: 'Type your answer first.' } });
    return runAi(async (S2, sig) => {
      const r = await aiCheck(S2, c, [c.mine], 'answer', sig);
      const v = r.verdict === 'correct' ? 'ok' : r.verdict === 'incorrect' ? 'bad' : 'unv';
      const why = r.lines[0] ? r.lines[0].reason : '';
      up({ chk: { type: 'answer', v, badge: 'ai', msg: [why, v === 'bad' && r.correct_answer_latex ? `Expected: ${r.correct_answer_latex}` : ''].filter(Boolean).join(' ') } }, true);
    }, (m) => up({ chk: { type: 'answer', v: 'unv', msg: m } }, true));
  };
  const aiSteps = () => {
    const ls = c.lines.filter((l) => l.trim());
    if (!ls.length) return undefined;
    return runAi(async (S2, sig) => {
      const r = await aiCheck(S2, c, ls, 'steps', sig);
      const out = ls.map((_, i) => { const L = r.lines.find((x) => x.i === i + 1); return L ? { s: L.status === 'ok' ? 'ok' : L.status === 'error' ? 'err' : 'unv', msg: L.reason } : { s: 'unv', msg: 'The model gave no verdict for this line.' }; });
      const fe = r.first_error_line ? r.first_error_line - 1 : out.findIndex((o) => o.s === 'err');
      if (fe >= 0 && fe < out.length) { out[fe] = { s: 'err', msg: out[fe].msg || 'This line is wrong.' }; for (let j = fe + 1; j < out.length; j++) out[j] = { s: 'skip' }; }
      up({ lines: ls, chk: { type: 'steps', badge: 'ai', out } }, true);
    }, (m) => up({ chk: { type: 'steps', out: ls.map(() => ({ s: 'unv', msg: m })) } }, true));
  };
  const drag = (e) => {
    e.preventDefault(); st.patch({ sel: c.id });
    const k = bd().vp.k; let lx = e.clientX, ly = e.clientY, first = true;
    const mv = (ev) => {
      const dx = (ev.clientX - lx) / k, dy = (ev.clientY - ly) / k; lx = ev.clientX; ly = ev.clientY;
      useStore.getState().mut((b) => ({ ...b, cards: b.cards.map((x) => (x.id === c.id ? { ...x, x: x.x + dx, y: x.y + dy } : x)) }), first); first = false;
    };
    const end = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', end); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', end);
  };
  const style = { left: c.x, top: c.y, width: c.w || 340, pointerEvents: st.tool === 'select' ? 'auto' : 'none' };
  const cls = 'card' + (st.sel === c.id ? ' sel' : '');
  const menu = (
    <span className="cmenu">
      <button aria-label="Duplicate card" onClick={() => st.mut((b) => ({ ...b, cards: [...b.cards, { ...JSON.parse(JSON.stringify(c)), id: Math.random().toString(36).slice(2, 9), x: c.x + 24, y: c.y + 24 }] }))}>⧉</button>
      <button aria-label="Delete card" onClick={() => { st.mut((b) => ({ ...b, cards: b.cards.filter((x) => x.id !== c.id) })); st.patch({ sel: null }); }}>🗑</button>
    </span>
  );
  if (c.kind === 'note') return (
    <div className={cls + ' note'} style={{ ...style, background: c.color }} onPointerDown={() => st.patch({ sel: c.id })}>
      <div className="chead" onPointerDown={drag}><span>Note</span>{menu}</div>
      <textarea aria-label="Note text" value={c.text} onChange={(e) => up({ text: e.target.value })} rows={4} />
      <div className="swatches">{PAPER.map((p) => <button key={p} aria-label={'Paper ' + p} style={{ background: p }} onClick={() => up({ color: p })} />)}</div>
    </div>
  );
  const t = tex(c.text), r = c.res, chk = c.chk;
  const doSteps = () => up({ chk: { type: 'steps', out: checkSteps(c, c.lines.filter((l) => l.trim())) }, lines: c.lines.filter((l) => l.trim()) }, true);
  return (
    <div className={cls} style={style} onPointerDown={() => st.patch({ sel: c.id })}>
      <div className="chead" onPointerDown={drag}><span>{KINDS[c.kind]}</span>{menu}</div>
      <div className="row">
        {word
          ? <textarea aria-label="Problem" rows={3} value={c.text} placeholder={PH.word} onChange={(e) => up({ text: e.target.value, res: null, chk: null })} />
          : <input aria-label="Problem" value={c.text} placeholder={PH[c.kind]} onChange={(e) => up({ text: e.target.value, res: null, chk: null })} />}
        {c.kind !== 'expression' && !word && <select aria-label="Variable" value={c.v} onChange={(e) => up({ v: e.target.value, res: null, chk: null })}>{['x', 'y', 'z'].map((v) => <option key={v}>{v}</option>)}</select>}
      </div>
      {c.text && !word && (t === null ? <p className="hint">Can't read that yet — check brackets, and use * ^ / notation.</p> : <div className="prev"><K t={c.kind === 'derivative' ? `\\frac{d}{d${c.v}}\\left(${t}\\right)` : c.kind === 'integral' ? `\\int ${t}\\,d${c.v}` : t} /></div>)}
      <button className="solve" onClick={solve} aria-busy={!!ai}>Solve</button>
      {ai && <div className="think" role="status"><span className="spin" aria-hidden="true" />Thinking… local models can take a moment · {ai.secs}s <button className="ghost" onClick={() => ctl.current && ctl.current.abort()}>Cancel</button></div>}
      {r && (r.s === 'ok'
        ? <div className="ans"><K d t={r.tex} /><Badge b={r.badge} />{r.note && <small className="hint"> {r.note}</small>}<button className="ghost" onClick={() => navigator.clipboard && navigator.clipboard.writeText(r.tex).then(() => st.patch({ toast: 'LaTeX copied' }), () => st.patch({ toast: 'Copy was blocked by the browser' }))}>Copy LaTeX</button></div>
        : <div className="warn" role="status">{r.msg}</div>)}
      <div className="chk">
        <div className="seg" role="group" aria-label="Check mode">
          {['answer', 'steps'].map((m) => <button key={m} aria-pressed={c.mode === m} onClick={() => up({ mode: m, chk: null })}>{m === 'answer' ? 'Answer' : 'Steps'}</button>)}
        </div>
        {c.mode === 'answer' ? (
          <div className="row">
            <input aria-label="Your answer" value={c.mine} placeholder="Your answer" onChange={(e) => up({ mine: e.target.value, chk: null })} />
            <button className="check" onClick={checkAns}>Check</button>
          </div>
        ) : (
          <div>
            {c.lines.map((l, i) => { const o = chk && chk.type === 'steps' && chk.out[i]; return (
              <div key={i} className={'line ' + (o ? o.s : '')}>
                <span className="n">{i + 1}</span>
                <input aria-label={'Line ' + (i + 1)} value={l} onChange={(e) => up({ lines: c.lines.map((x, j) => (j === i ? e.target.value : x)), chk: null })} />
                <button className="ghost" aria-label={'Remove line ' + (i + 1)} onClick={() => up({ lines: c.lines.length > 1 ? c.lines.filter((_, j) => j !== i) : [''], chk: null })}>✕</button>
                {o && o.s === 'err' && <p className="why">✗ {o.msg}</p>}
                {o && o.s === 'unv' && <p className="why amber">~ {o.msg}</p>}
                {o && o.s === 'skip' && <p className="why dim">not reached</p>}
              </div>); })}
            <div className="row"><button className="ghost" onClick={() => up({ lines: [...c.lines, ''], chk: null })}>＋ Line</button><button className="check" onClick={doSteps}>Check steps</button></div>
            {st.settings.aiEnabled && <button className="ghost" onClick={aiSteps}>✦ Check with AI</button>}
            {chk && chk.type === 'steps' && chk.badge === 'ai' && <Badge b="ai" />}
          </div>
        )}
        {st.settings.aiEnabled && c.mode === 'answer' && <button className="ghost" onClick={aiAns}>✦ Check with AI</button>}
        {chk && chk.type === 'answer' && (
          <div className={'verdict ' + chk.v} role="status">
            {chk.v === 'ok' ? <>✓ Correct <Badge b={chk.badge} /></> : chk.v === 'bad' ? <>✗ {chk.msg} <Badge b={chk.badge} /></> : <>~ Unverified. {chk.msg}</>}
          </div>)}
      </div>
    </div>
  );
}

function BoardCanvas() {
  const ref = useRef(null), dirty = useRef(true), cache = useRef(new Map()), live = useRef(null);
  const ptrs = useRef(new Map()), penSeen = useRef(false), pan = useRef(false), pinch = useRef(null), erased = useRef(false);
  const s = useStore(), b = curBoard(s);

  useEffect(() => {
    const cv = ref.current, ctx = cv.getContext('2d'); let raf;
    const mark = () => { dirty.current = true; };
    const unsub = useStore.subscribe(mark);
    const path = (p) => { const P = new Path2D(); if (p.length < 2) return P; P.moveTo(p[0][0], p[0][1]); for (let i = 1; i < p.length - 1; i++) P.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2); P.closePath(); return P; };
    const ink = (st) => { const pts = getStroke(st.p, { size: st.w * (st.t === 'hl' ? 4 : 1), thinning: 0.5, smoothing: 0.6, streamline: 0.4 }); ctx.globalAlpha = st.t === 'hl' ? 0.35 : 1; ctx.fillStyle = st.c; ctx.fill(path(pts)); ctx.globalAlpha = 1; };
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!dirty.current) return; dirty.current = false;
      const cb = bd(), { x, y, k } = cb.vp, dpr = Math.min(window.devicePixelRatio || 1, 2), W = cv.clientWidth, H = cv.clientHeight;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = '#FAF9F4'; ctx.fillRect(0, 0, W, H);
      const bg = cb.bg || 'quad';
      const grid = (step, col, alpha, h = true, v = true) => {
        ctx.strokeStyle = col; ctx.globalAlpha = alpha; ctx.lineWidth = 1; ctx.beginPath();
        const sp = step * k;
        if (v) for (let sx = x % sp; sx < W; sx += sp) { ctx.moveTo(sx, 0); ctx.lineTo(sx, H); }
        if (h) for (let sy = y % sp; sy < H; sy += sp) { ctx.moveTo(0, sy); ctx.lineTo(W, sy); }
        ctx.stroke(); ctx.globalAlpha = 1;
      };
      if (bg === 'quad') { const f = clamp((24 * k - 6) / 8, 0, 1); if (f > 0) grid(24, '#C9DCEA', f); grid(120, '#A9C6DC', 1); }
      ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
      for (const st of cb.strokes) { let P = cache.current.get(st.id); if (!P) { P = st; cache.current.set(st.id, P); } ink(st); }
      if (live.current) ink(live.current);
      ctx.restore();
    };
    frame();
    const ro = new ResizeObserver(mark); ro.observe(cv);
    const wheel = (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top); };
    cv.addEventListener('wheel', wheel, { passive: false });
    return () => { cancelAnimationFrame(raf); unsub(); ro.disconnect(); cv.removeEventListener('wheel', wheel); };
  }, []);

  const pos = (e) => { const r = ref.current.getBoundingClientRect(), { x, y, k } = bd().vp; return [(e.clientX - r.left - x) / k, (e.clientY - r.top - y) / k]; };
  const erase = (e) => {
    const [wx, wy] = pos(e), rad = 10 / bd().vp.k, hit = (st) => st.p.some((q) => Math.hypot(q[0] - wx, q[1] - wy) < rad);
    if (!bd().strokes.some(hit)) return;
    useStore.getState().mut((cb) => ({ ...cb, strokes: cb.strokes.filter((st) => !hit(st)) }), !erased.current); erased.current = true;
  };
  const down = (e) => {
    ref.current.setPointerCapture(e.pointerId); ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.pointerType === 'pen') penSeen.current = true;
    const S = useStore.getState();
    if (ptrs.current.size === 2) { live.current = null; const [a, c2] = [...ptrs.current.values()]; pinch.current = { d: Math.hypot(a.x - c2.x, a.y - c2.y), cx: (a.x + c2.x) / 2, cy: (a.y + c2.y) / 2 }; return; }
    if (S.sel) S.patch({ sel: null });
    if (S.tool === 'select' || S.tool === 'pan' || spaceDown || e.button === 1) { pan.current = true; return; }
    if (e.pointerType === 'touch' && penSeen.current) return; // palm rejection
    if (S.tool === 'erase') { erased.current = false; erase(e); return; }
    if (S.tool === 'pen' || S.tool === 'hl') { const [wx, wy] = pos(e); live.current = { id: 'live', t: S.tool, c: S.tool === 'hl' ? '#FFE066' : S.color, w: S.width, p: [[wx, wy, e.pressure || 0.5]] }; }
  };
  const move = (e) => {
    const o = ptrs.current.get(e.pointerId); if (!o) return;
    const dx = e.clientX - o.x, dy = e.clientY - o.y; ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const S = useStore.getState(), cb = bd();
    if (ptrs.current.size === 2 && pinch.current) {
      const [a, c2] = [...ptrs.current.values()], d = Math.hypot(a.x - c2.x, a.y - c2.y), cx = (a.x + c2.x) / 2, cy = (a.y + c2.y) / 2, r = ref.current.getBoundingClientRect();
      const { x, y, k } = cb.vp, k2 = clamp(k * d / pinch.current.d, 0.25, 4), wx = (pinch.current.cx - r.left - x) / k, wy = (pinch.current.cy - r.top - y) / k;
      S.vp({ x: cx - r.left - wx * k2, y: cy - r.top - wy * k2, k: k2 }); pinch.current = { d, cx, cy }; return;
    }
    if (pan.current) { S.vp({ ...cb.vp, x: cb.vp.x + dx, y: cb.vp.y + dy }); return; }
    if (live.current) { live.current.p.push([...pos(e), e.pressure || 0.5]); dirty.current = true; }
    else if (S.tool === 'erase' && !(e.pointerType === 'touch' && penSeen.current)) erase(e);
  };
  const up = (e) => {
    ptrs.current.delete(e.pointerId); if (ptrs.current.size < 2) pinch.current = null;
    if (!ptrs.current.size) pan.current = false;
    if (live.current && live.current.p.length > 1) { const st = { ...live.current, id: Math.random().toString(36).slice(2, 9) }; useStore.getState().mut((cb) => ({ ...cb, strokes: [...cb.strokes, st] })); }
    live.current = null; dirty.current = true;
  };
  const cursor = s.tool === 'select' || s.tool === 'pan' ? 'grab' : 'crosshair';
  return (
    <>
      <canvas ref={ref} className="ink" style={{ cursor }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <div className="world" style={{ transform: `translate(${b.vp.x}px,${b.vp.y}px) scale(${b.vp.k})` }}>
        {b.cards.map((c) => <Card key={b.id + c.id} c={c} />)}
      </div>
    </>
  );
}

function Drawer() {
  const s = useStore();
  return (
    <aside className="drawer" aria-label="Boards">
      <div className="dhead"><b>Boards</b><button className="ghost" aria-label="Close boards" onClick={() => s.patch({ drawer: false })}>✕</button></div>
      <div className="blist">
        {s.boards.map((b) => (
          <div key={b.id} className={'bitem' + (b.id === s.cur ? ' on' : '')}>
            <button className="bmain" onClick={() => s.patch({ cur: b.id, sel: null, drawer: false })}>
              <b>{b.name}</b><small>{b.cards.length} cards · {b.strokes.length} strokes · {new Date(b.updated).toLocaleString()}</small>
            </button>
            <button className="ghost" aria-label={'Duplicate ' + b.name} onClick={() => s.dupBoard(b.id)}>⧉</button>
            <button className="ghost" aria-label={'Delete ' + b.name} onClick={() => window.confirm(`Delete "${b.name}"?`) && s.delBoard(b.id)}>🗑</button>
          </div>))}
      </div>
      <button className="solve" onClick={s.newBoard}>＋ New board</button>
    </aside>
  );
}

function SettingsModal() {
  const s = useStore(), S = s.settings;
  const [models, setModels] = useState([]), [msg, setMsg] = useState(''), [test, setTest] = useState(null), [busy, setBusy] = useState(false);
  const box = useRef(null), run = useRef(null);
  const load = async (sig) => {
    setBusy(true); setMsg('');
    try {
      const names = await listModels(useStore.getState().settings, sig);
      if (sig.aborted) return;
      setModels(names);
      if (!names.length) setMsg('No models installed. Pull one: ollama pull qwen2.5-math:7b');
      else { const m = resolveModel(useStore.getState().settings.model, names); if (m !== useStore.getState().settings.model) useStore.getState().setSettings({ model: m }); }
    } catch (e) { if (!sig.aborted) { setModels([]); setMsg(e.message); } }
    finally { if (!sig.aborted) setBusy(false); }
  };
  const refresh = () => { if (run.current) run.current.abort(); run.current = new AbortController(); load(run.current.signal); };
  useEffect(() => { if (box.current) box.current.focus(); }, []);
  useEffect(() => {
    if (!S.aiEnabled) { setModels([]); setMsg(''); return undefined; }
    const t = setTimeout(refresh, 350);
    return () => { clearTimeout(t); if (run.current) run.current.abort(); };
  }, [S.baseUrl, S.aiEnabled]);
  const doTest = async () => {
    setTest({ s: 'run', t: 'Testing…' });
    try { const r = await ping(S); setTest({ s: 'ok', t: `Connected · Ollama ${r.version} · ${r.ms} ms` }); }
    catch (e) { setTest({ s: 'err', t: e.message }); }
  };
  const close = () => s.patch({ modal: false });
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="AI settings" tabIndex={-1} ref={box} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <div className="dhead"><b>AI settings</b><button className="ghost" aria-label="Close settings" onClick={close}>✕</button></div>
        <label className="tg"><input type="checkbox" checked={S.aiEnabled} onChange={(e) => s.setSettings({ aiEnabled: e.target.checked })} /> Use local AI (Ollama) when the CAS can't solve it</label>
        <label className="fld">Server URL
          <input value={S.baseUrl} spellCheck={false} autoCapitalize="off" placeholder="/ollama" onChange={(e) => s.setSettings({ baseUrl: e.target.value })} />
          <small>Default /ollama uses the dev-server proxy. Or enter a LAN address such as http://192.168.1.20:11434.</small>
        </label>
        <label className="fld">Model
          <span className="row">
            <select value={S.model} disabled={!S.aiEnabled || !models.length} onChange={(e) => s.setSettings({ model: e.target.value })}>
              {models.length ? models.map((m) => <option key={m} value={m}>{m}</option>) : <option value={S.model}>{S.model || 'No models found'}</option>}
            </select>
            <button onClick={refresh} disabled={!S.aiEnabled || busy}>{busy ? 'Loading…' : 'Refresh'}</button>
          </span>
        </label>
        <div className="row"><button className="check" onClick={doTest}>Test connection</button><span role="status" className={'tres ' + (test ? test.s : '')}>{test && test.t}</span></div>
        {msg && S.aiEnabled && <div className="warn" role="status">{msg}</div>}
        <p className="priv">Runs on your machine via Ollama — nothing leaves your device.</p>
        <small>Offline CAS covers algebra, calculus and numerics. Ollama handles limits, ODEs, word problems and proofs, and anything the CAS can't parse.</small>
      </div>
    </div>
  );
}

export default function App() {
  const s = useStore(), b = curBoard(s);
  const [coach, setCoach] = useState(() => { try { return !localStorage.getItem('quad:coach'); } catch { return false; } });
  useEffect(() => {
    const h = (e) => {
      if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)) { spaceDown = e.type === 'keydown'; if (spaceDown) e.preventDefault(); }
      if (e.type !== 'keydown' || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      const S = useStore.getState(), m = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      if (m && k === 'z') { e.preventDefault(); e.shiftKey ? S.redo() : S.undo(); return; }
      if (m) return;
      const tools = { v: 'select', p: 'pen', h: 'hl', e: 'erase' };
      if (tools[k]) S.patch({ tool: tools[k] });
      else if (k === 'n') S.addCard('note'); else if (k === 'm') S.addCard('equation');
      else if (k === '+' || k === '=') zoomAt(1.25, ...stageCenter()); else if (k === '-') zoomAt(0.8, ...stageCenter());
      else if (k === '0') S.vp({ ...bd().vp, k: 1 });
      else if ((k === 'delete' || k === 'backspace') && S.sel) { S.mut((cb) => ({ ...cb, cards: cb.cards.filter((c) => c.id !== S.sel) })); S.patch({ sel: null }); }
    };
    window.addEventListener('keydown', h); window.addEventListener('keyup', h);
    return () => { window.removeEventListener('keydown', h); window.removeEventListener('keyup', h); };
  }, []);
  useEffect(() => {
    const S = s.settings;
    if (!S.aiEnabled) { useStore.setState({ aiStatus: { s: 'off' } }); return undefined; }
    const ctl = new AbortController();
    useStore.setState({ aiStatus: { s: 'checking' } });
    const t = setTimeout(async () => {
      try {
        await ping(S, ctl.signal);
        const m = resolveModel(S.model, await listModels(S, ctl.signal));
        if (!m) useStore.setState({ aiStatus: { s: 'nomodel' } });
        else { if (m !== S.model) useStore.getState().setSettings({ model: m }); useStore.setState({ aiStatus: { s: 'up', model: m } }); }
      } catch (e) { if (!ctl.signal.aborted) useStore.setState({ aiStatus: { s: 'down' } }); }
    }, 300);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [s.settings.aiEnabled, s.settings.baseUrl, s.settings.model]);
  useEffect(() => { if (!s.toast) return; const id = setTimeout(() => s.patch({ toast: '' }), 3500); return () => clearTimeout(id); }, [s.toast]);
  const tools = [['select', '↖', 'Select (V)'], ['pen', '✎', 'Pen (P)'], ['hl', '▬', 'Highlighter (H)'], ['erase', '⌫', 'Stroke eraser (E)'], ['pan', '✋', 'Pan']];
  const selCard = b.cards.find((c) => c.id === s.sel);
  return (
    <div className="app">
      <header className="top">
        <button className="ib" aria-label="Boards" onClick={() => s.patch({ drawer: !s.drawer })}>☰</button>
        <span className="brand">Quad</span>
        <input className="bname" aria-label="Board name" value={b.name} onChange={(e) => s.rename(b.id, e.target.value)} />
        <button className="ib" aria-label="Undo" onClick={s.undo}>↶</button>
        <button className="ib" aria-label="Redo" onClick={s.redo}>↷</button>
        <span className="sp" />
        <span className="hud"><button className="ib" aria-label="Zoom out" onClick={() => zoomAt(0.8, ...stageCenter())}>−</button><button className="zp" aria-label="Reset zoom" onClick={() => s.vp({ ...b.vp, k: 1 })}>{Math.round(b.vp.k * 100)}%</button><button className="ib" aria-label="Zoom in" onClick={() => zoomAt(1.25, ...stageCenter())}>＋</button></span>
        <span className="pill">{s.saved ? 'Saved' : 'Saving…'}</span>
        <button className={'chip' + (s.aiStatus.s === 'up' || s.aiStatus.s === 'checking' ? '' : ' amber')} aria-label="AI status — open settings" onClick={() => s.patch({ modal: true })}>{{ off: 'AI off', checking: 'Ollama · checking…', nomodel: 'Ollama · no model', down: 'Ollama offline' }[s.aiStatus.s] || `Ollama · ${s.aiStatus.model}`}</button>
      </header>
      <nav className="rail" aria-label="Tools">
        {tools.map(([id, ic, label]) => <button key={id} className="ib" aria-label={label} title={label} aria-pressed={s.tool === id} onClick={() => s.patch({ tool: id })}>{ic}</button>)}
        <button className="ib" aria-label="New sticky note (N)" title="Note (N)" onClick={() => s.addCard('note')}>▤</button>
        <button className="ib" aria-label="New math card (M)" title="Math card (M)" aria-expanded={s.menu} onClick={() => s.patch({ menu: !s.menu })}>∑</button>
        {s.menu && <div className="menu" role="menu">{Object.entries(KINDS).map(([k, l]) => <button key={k} role="menuitem" onClick={() => s.addCard(k)}>{l}</button>)}</div>}
      </nav>
      {s.drawer && <Drawer />}
      <main className="stage">
        <BoardCanvas />
        {!b.cards.length && !b.strokes.length && (
          <div className="empty"><h2>A fresh sheet</h2><p>Draw scratch work anywhere, or drop a math card to solve and check.</p>
            <div><button className="solve" onClick={() => s.addCard('equation')}>New math card</button> <button className="check" onClick={() => s.patch({ tool: 'pen' })}>Start drawing</button></div></div>)}
        {coach && (
          <div className="coach" role="note"><span><b>1</b> Draw anywhere (two fingers pan &amp; zoom)</span><span><b>2</b> Solve shows the final answer only</span><span><b>3</b> Check flags the first wrong line</span>
            <button className="check" onClick={() => { setCoach(false); try { localStorage.setItem('quad:coach', '1'); } catch { /* ignore */ } }}>Got it</button></div>)}
      </main>
      <footer className="ctx">
        {s.tool === 'pen' || s.tool === 'hl' ? (<>
          {s.tool === 'pen' && COLORS.map((c) => <button key={c} className={'sw' + (s.color === c ? ' on' : '')} style={{ background: c }} aria-label={'Ink ' + c} onClick={() => s.patch({ color: c })} />)}
          {s.tool === 'hl' && <span>Highlighter</span>}
          {WIDTHS.map((w) => <button key={w} className={'wd' + (s.width === w ? ' on' : '')} aria-label={'Width ' + w} onClick={() => s.patch({ width: w })}><i style={{ height: w + 1 }} /></button>)}
        </>) : selCard ? <span>Card selected — drag its header to move.</span> : <span>Pick a tool, or tap a card to select it.</span>}
      </footer>
      {s.modal && <SettingsModal />}
      {s.toast && <div className="toast" role="status">{s.toast}</div>}
    </div>
  );
}
