// Headless-Chrome frame grabber for checking the piece:
//   node tools/shot.mjs <outdir> <w> <h> <frame,frame,...> [extra query]   (expects a static server on :8731 at the repo root)
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [outDir, W = 900, H = 900, frames = '0', query = ''] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
// let Chrome pick a free port and read it back from its own profile, so we never attach to another session's browser
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-shot-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, `--window-size=${W},${H}`, '--use-angle=metal', '--enable-gpu', 'about:blank'], { stdio: 'ignore' });
let PORT = 0;
for (let i = 0; i < 100 && !PORT; i++) { try { PORT = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} if (!PORT) await new Promise((r) => setTimeout(r, 100)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map(); const logs = [];
for (let i = 0; i < 60; i++) { try { const j = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const pg = j.find((x) => x.type === 'page'); if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; } } catch {} await sleep(200); }
await new Promise((r) => (ws.onopen = r));
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } else if (d.method === 'Runtime.consoleAPICalled') logs.push(d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 400)); else if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + JSON.stringify(d.params.exceptionDetails).slice(0, 1500)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +W, height: +H, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:8731/hive/index.html?capture${query}` });
for (let i = 0; i < 120; i++) { await sleep(500); if (await ev('typeof window.__frame === "function"')) break; if (logs.some((l) => l.startsWith('EXC') || l.startsWith('error'))) break; }
const want = frames.split(',').map(Number).sort((a, b) => a - b);
let f = 0; const t0 = Date.now();
if (await ev('typeof window.__frame === "function"')) for (const target of want) {
  while (f <= target) { await ev(`window.__frame(${f})`); f++; }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot.result) fs.writeFileSync(path.join(outDir, `f${String(target).padStart(5, '0')}.png`), Buffer.from(shot.result.data, 'base64'));
  console.log('frame', target, JSON.stringify(await ev('window.__filmStats && window.__filmStats()')), JSON.stringify(await ev('({tA: window.__dbg.tA.toFixed(3), H0: window.__dbg.H0.toFixed(2)})')), ((Date.now() - t0) / 1000).toFixed(1) + 's');
}
console.log(await ev('document.getElementById("loading").textContent'));
if (process.env.EVAL) console.log('EVAL', JSON.stringify(await ev(process.env.EVAL)));
console.log(logs.slice(0, 40).join('\n'));
ws.close(); chrome.kill(); process.exit(0);
