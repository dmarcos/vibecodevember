// node tools/page.mjs <url> <out.png> <w> <h>  -- loads a page in headless Chrome, waits for window.__done, screenshots, prints window.__info
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [url, out, W = 1600, H = 1200] = process.argv.slice(2);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-pg-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, `--window-size=${W},${H}`, '--use-angle=metal', '--enable-gpu', 'about:blank'], { stdio: 'ignore' });
let PORT = 0; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100 && !PORT; i++) { try { PORT = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} if (!PORT) await sleep(100); }
let ws, id = 0; const pend = new Map(); const logs = [];
for (let i = 0; i < 60; i++) { try { const j = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const pg = j.find((x) => x.type === 'page'); if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; } } catch {} await sleep(200); }
await new Promise((r) => (ws.onopen = r));
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } else if (d.method === 'Runtime.consoleAPICalled') logs.push(d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 400)); else if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + JSON.stringify(d.params.exceptionDetails).slice(0, 1500)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +W, height: +H, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });
for (let i = 0; i < 120; i++) { await sleep(500); if (await ev('!!window.__done')) break; if (logs.some((l) => l.startsWith('EXC'))) break; }
await sleep(300);
const shot = await send('Page.captureScreenshot', { format: 'png' });
if (shot.result) fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
console.log(JSON.stringify(await ev('window.__info')));
console.log(logs.join('\n'));
ws.close(); chrome.kill(); process.exit(0);
