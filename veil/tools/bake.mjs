// Re-bakes the room's light after changing the architecture, lamps or materials: node tools/bake.mjs
// (headless Chrome opens index.html?bake, ray-traces for ~4 minutes, writes assets/bake.bin)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), url = 'file://' + path.join(here, '..', 'index.html') + '?bake', outFile = path.join(here, '..', 'assets', 'bake.bin');
const prof = path.join(os.tmpdir(), 'veil-bake-profile'), PORT = 9741 + Math.floor(Math.random() * 100);
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--window-size=640,360', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map(); const logs = [];
for (let i = 0; i < 50; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/json`); const j = await r.json(); const pg = j.find((x) => x.type === 'page'); if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; } } catch {} await sleep(200); }
await new Promise((r) => ws.onopen = r);
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } else if (d.method === 'Runtime.consoleAPICalled') logs.push(d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 500)); else if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + JSON.stringify(d.params.exceptionDetails).slice(0, 1500)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', { url });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
let last = '', t0 = Date.now();
for (let i = 0; i < 3600; i++) {
  await sleep(1000);
  if (await ev('!!window.__bakeOut')) break;
  const txt = await ev('document.getElementById("loading")?.textContent');
  if (txt && txt !== last && (i % 15 === 0 || txt.startsWith('Something'))) { console.log(Math.round((Date.now() - t0) / 1000) + 's', txt); last = txt; }
  if (txt && txt.startsWith('Something')) break;
}
let b64 = null;   // (in chunks: one large evaluate result can stall the DevTools connection)
{ const n = await ev('window.__bakeOut ? window.__bakeOut.length : 0'); if (n) { b64 = ''; for (let o = 0; o < n; o += 1e6) b64 += await ev(`window.__bakeOut.slice(${o}, ${o + 1e6})`); } }
if (b64) { fs.writeFileSync(outFile, Buffer.from(b64, 'base64')); console.log('wrote', outFile, JSON.stringify(await ev('window.__bakeInfo'))); }
console.log(logs.slice(0, 30).join('\n'));
ws.close(); chrome.kill(); process.exit(0);
