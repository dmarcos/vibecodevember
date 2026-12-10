// Headless-Chrome frame grabber:  node tools/shot.mjs <outdir> <w> <h> <t,t,...> [extra query]
// expects a static server on :8731 at the vibecodevember root
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [outDir, W = 1280, H = 800, times = '0', query = ''] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-shot-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, `--window-size=${W},${H}`, '--use-angle=metal', '--enable-gpu', 'about:blank'], { stdio: 'ignore' });
let PORT = 0;
for (let i = 0; i < 100 && !PORT; i++) { try { PORT = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} if (!PORT) await new Promise((r) => setTimeout(r, 100)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map(); const logs = [];
for (let i = 0; i < 60; i++) { try { const j = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const pg = j.find((x) => x.type === 'page'); if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; } } catch {} await sleep(200); }
await new Promise((r) => (ws.onopen = r));
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } else if (d.method === 'Runtime.consoleAPICalled') logs.push(d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 1500)); else if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + JSON.stringify(d.params.exceptionDetails).slice(0, 3000)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +W, height: +H, deviceScaleFactor: 1, mobile: false });
const t0 = Date.now();
await send('Page.navigate', { url: `http://127.0.0.1:8731/portal/index.html?capture${query}` });
for (let i = 0; i < 400; i++) { await sleep(500); if (await ev('window.__ready === true')) break; if (logs.some((l) => l.startsWith('EXC') || l.startsWith('error'))) break; }
console.log('ready after', ((Date.now() - t0) / 1000).toFixed(1) + 's', JSON.stringify(await ev('window.__stats')));
if (await ev('window.__ready === true')) for (const t of times.split(',').map(Number)) {
  await ev(`window.__frame(${t})`);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot.result) fs.writeFileSync(path.join(outDir, `t${String(t).replace('.', '_')}.png`), Buffer.from(shot.result.data, 'base64'));
}
console.log('ms/frame', await ev('window.__bench && window.__bench(30)'));
console.log(logs.slice(0, 30).join('\n'));
ws.close(); chrome.kill(); process.exit(0);
