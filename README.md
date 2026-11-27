# Quad — daylight graph-paper math whiteboard

## Quick start
1. Install Ollama from https://ollama.com
2. `ollama pull qwen2.5-math:7b` (or `ollama pull llama3.1:8b`)
3. `ollama serve` (the desktop app does this for you)
4. `npm install && npm run dev`, open the URL Vite prints, then open Settings (the chip in the top bar) and choose a model.

Tablet testing: `npm run dev -- --host`, then open `http://<your-computer-ip>:5173` on the tablet. AI calls go through the dev-server proxy (`/ollama` → `http://localhost:11434`), which also drops the browser Origin header, so no CORS setup is needed.

## Using Ollama from another machine (LAN, no proxy)
Set the Server URL in Settings to e.g. `http://192.168.1.20:11434`, and start Ollama on that machine with:
`OLLAMA_HOST=0.0.0.0 OLLAMA_ORIGINS="*" ollama serve`
Hosted HTTPS deployments may block plain-HTTP calls to a local server (mixed content). Run Quad locally instead.

## How the AI tier works
CAS (nerdamer + mathjs) always goes first. Ollama is used only when the CAS can't parse or solve the problem, for limits, ODEs, word problems and proofs (use the "Word / other" card), or when you press "✦ Check with AI". Solve returns the final answer only. AI results carry an "Ollama ✦ — verify" badge. If both tiers fail you get an honest message, never an invented answer. Nothing leaves your device.

## Troubleshooting
| Symptom | Fix |
|---|---|
| "Ollama is not reachable" / chip says offline | Run `ollama serve`; check the Server URL; restart `npm run dev` after editing vite.config.js |
| "No model is installed" | `ollama pull qwen2.5-math:7b`, then Refresh in Settings |
| "That model is not installed" | Pick an installed model from the Settings dropdown |
| Very slow or "took longer than 90 seconds" | Use a smaller model (e.g. `qwen2.5-math:1.5b`) or close other heavy apps |
| Garbled or non-JSON output | Quad retries once automatically with a corrective prompt; if it fails twice, retry or switch model |
| Works on desktop, fails on tablet | Start dev with `--host` and keep the Server URL at `/ollama` |

## Included
Infinite canvas (pen, highlighter, stroke eraser, pinch/wheel zoom, two-finger pan, palm rejection), math cards (Equation, Expression, d/dx, ∫, Word / other, sticky notes), Auto-Solve (final answer only), Auto-Check (Answer | Steps), boards drawer, undo/redo, localStorage autosave, Settings with Test connection.

## Engine coverage
| Kind | Tier |
|---|---|
| Polynomial / linear / rational equations, simplify, derivatives, indefinite integrals | CAS (offline) |
| Limits, ODEs, word problems, proofs, anything the CAS can't parse | Ollama |

## Not built yet
Graph, Matrix and System cards; MathLive input; PNG/PDF export; card resize; Live-check toggle.
