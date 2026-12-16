// Deterministic video recorder: steps the capture-mode piece frame by frame (1/30 s each) in headless Chrome and
// pipes a time-remapped selection of frames to ffmpeg.
//   node tools/record.mjs <out.mp4> <size|WxH> <fps> <map> [extra query]
// <map> is a piecewise-linear "output seconds:source frame" list, e.g. "0:0,13:700,36:1990,45:2350".
// Expects a static server on :8731 at the repo root.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [out, size = 1080, fps = 30, mapArg, query = ''] = process.argv.slice(2);
const [W, H = W] = String(size).split('x').map(Number), FPS = +fps;
const map = mapArg.split(',').map((p) => p.split(':').map(Number));
const T = map[map.length - 1][0], N = Math.round(T * FPS);
const srcAt = (t) => { for (let i = 1; i < map.length; i++) if (t <= map[i][0]) { const [t0, f0] = map[i - 1], [t1, f1] = map[i]; return f0 + (f1 - f0) * (t - t0) / (t1 - t0); } return map[map.length - 1][1]; };
const want = []; for (let k = 0; k < N; k++) want.push(Math.round(srcAt(k / FPS)));

// let Chrome pick a free port and read it back from its own profile, so we never attach to another session's browser
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-rec-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, `--window-size=${W},${H}`, '--use-angle=metal', '--enable-gpu', 'about:blank'], { stdio: 'ignore' });
let PORT = 0;
for (let i = 0; i < 100 && !PORT; i++) { try { PORT = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} if (!PORT) await new Promise((r) => setTimeout(r, 100)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map(); const logs = [];
for (let i = 0; i < 60; i++) { try { const j = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const pg = j.find((x) => x.type === 'page'); if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; } } catch {} await sleep(200); }
if (ws.readyState !== 1) await new Promise((r) => (ws.onopen = r));
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } else if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + JSON.stringify(d.params.exceptionDetails).slice(0, 800)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:8731/hive/index.html?capture${query}` });
for (let i = 0; i < 120; i++) { await sleep(500); if (await ev('typeof window.__frame === "function"')) break; if (logs.length) break; }
if (!(await ev('typeof window.__frame === "function"'))) { console.log(logs.join('\n')); chrome.kill(); process.exit(1); }

const ff = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
let f = 0; const t0 = Date.now();
// optional per-output-frame log for the soundtrack: SNDLOG=<file> writes one JSON line per frame
const SND = process.env.SNDLOG ? fs.openSync(process.env.SNDLOG, 'w') : null;
for (let k = 0; k < N; k++) {
  while (f <= want[k]) { await ev(`window.__frame(${f})`); f++; }
  if (SND) fs.writeSync(SND, JSON.stringify(await ev('({ tA: __dbg.tA, paint: __dbg.PAINT_END, pour: __dbg.POUR_START, ...(__dbg.BEES.planned ? __dbg.BEES.stats.snd : {}) })')) + '\n');
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 95 });
  if (!ff.stdin.write(Buffer.from(shot.result.data, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
  if (k % 30 === 0 && !String(await ev('location.pathname')).includes('/hive/')) { console.log('page is no longer the hive piece: aborting'); ff.kill(); chrome.kill(); process.exit(1); }
  if (k % 90 === 0) console.log(`out ${k}/${N}  src ${want[k]}  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
ff.stdin.end(); await new Promise((r) => ff.on('close', r));
if (logs.length) console.log(logs.slice(0, 10).join('\n'));
ws.close(); chrome.kill(); process.exit(0);
