// Headed-Chrome frame-rate probe: plays the piece in real time and prints fps / resolution scale each 2 s.
//   node tools/perf.mjs [seconds=80] [w=1440] [h=900]
import { spawn } from 'node:child_process';
import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs';
const [SECS = 80, W = 1440, H = 900] = process.argv.slice(2).map(Number);
// a private profile and a Chrome-chosen port, read back from the profile: never attach to another session's browser
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-perf-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--remote-debugging-port=0', `--user-data-dir=${prof}`, `--window-size=${W},${H}`, '--no-first-run', '--no-default-browser-check', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', 'about:blank'], { stdio: 'ignore' });
let PORT = 0;
for (let i = 0; i < 100 && !PORT; i++) { try { PORT = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} if (!PORT) await new Promise((r) => setTimeout(r, 100)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map();
for (let i = 0; i < 60 && !ws; i++) { try { const j = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const pg = j.find((x) => x.type === 'page'); if (pg) ws = new WebSocket(pg.webSocketDebuggerUrl); } catch {} await sleep(250); }
if (ws.readyState !== 1) await new Promise((r) => (ws.onopen = r));
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result?.result?.value;
console.log('nav', JSON.stringify(await send('Page.navigate', { url: 'http://127.0.0.1:8731/hive/index.html' })).slice(0, 200));
for (let i = 0; i < 120; i++) { await sleep(500); if (await ev('typeof window.__info === "function"')) break; } console.log('loaded', await ev('document.getElementById("loading")?.textContent'));
await ev(`window.__ft = []; (function L(t){ window.__ft.push(t); requestAnimationFrame(L); })(performance.now());`);
const t0 = Date.now(); const all = [];
while (Date.now() - t0 < SECS * 1000) {
  await sleep(2000);
  const r = await ev(`(() => { const f = window.__ft.splice(0); const d = []; for (let i = 1; i < f.length; i++) d.push(f[i] - f[i-1]); d.sort((a,b)=>a-b); const i = window.__info(); return { n: d.length, fps: d.length / (d.reduce((a,b)=>a+b,0)/1000 || 1), p95: d[Math.floor(d.length*.95)] || 0, res: i.res, tA: i.tA, np: i.n, hm: i.hmax, bees: window.__dbg && window.__dbg.BEES.stats ? JSON.stringify(window.__dbg.BEES.stats) : '', dpr: devicePixelRatio, w: innerWidth }; })()`);
  if (process.env.SHOTS) { const sh = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); fs.writeFileSync(path.join(process.env.SHOTS, `t${String(Math.round((Date.now()-t0)/1000)).padStart(3,'0')}.jpg`), Buffer.from(sh.result.data, 'base64')); }
  all.push(r); console.log(`t=${((Date.now()-t0)/1000).toFixed(0)}s tA=${r.tA} fps=${r.fps.toFixed(1)} p95=${r.p95.toFixed(1)}ms res=${r.res.toFixed(2)} particles=${r.np} hmax=${(+r.hm).toFixed(2)} dpr=${r.dpr} w=${r.w} bees=${r.bees}`);
}
ws.close(); chrome.kill(); process.exit(0);
