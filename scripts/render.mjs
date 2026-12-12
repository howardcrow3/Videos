// Renders a scene from scenes/<name>/ to an MP4, one frame at a time.
//
//   node scripts/render.mjs <scene> [out.mp4] [--fps 30] [--sub 4] [--shutter 0.5]
//   node scripts/render.mjs <scene> --frames 30,90,120 [--png-dir dir]   (stills only)
//
// Each scene page exposes window.renderFrame(t) (poses the scene for time t, returns
// the frame as a data URL) and window.sceneInfo { width, height, duration }.
// For motion blur every output frame averages --sub renders spread over the shutter
// (0.5 = a 180° film shutter). Frames may be rendered larger than the output size
// (supersampling); ffmpeg scales them down.
// Needs Playwright with Chromium, and ffmpeg on the PATH.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  if (i === -1) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const fps = Number(flag('--fps', 30));
const sub = Math.max(1, Number(flag('--sub', 4)));
const shutter = Number(flag('--shutter', 0.5));
const onlyFrames = flag('--frames', null);
const pngDir = flag('--png-dir', null);
const query = flag('--query', '');
const [sceneName, outArg] = args;
if (!sceneName) {
  console.error('usage: node scripts/render.mjs <scene> [out.mp4]');
  process.exit(1);
}
const out = path.resolve(outArg ?? path.join(root, 'out', `${sceneName}.mp4`));

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
let pageError = null;
page.on('pageerror', (e) => { pageError = e; console.error('page error:', e.message); });
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.error('console:', m.text()));
await page.goto(`http://127.0.0.1:${port}/scenes/${sceneName}/index.html${query ? `?${query}` : ''}`);
let watch;
try {
  await Promise.race([
    page.waitForFunction(() => window.sceneReady === true, null, { timeout: 300000 }),
    new Promise((_, reject) => { watch = setInterval(() => pageError && reject(pageError), 200); }),
  ]);
} finally {
  clearInterval(watch);
}
const { duration, width, height } = await page.evaluate(() => window.sceneInfo);

const total = Math.round(duration * fps);
const render = async (t, type) => {
  const url = await page.evaluate(([t, type]) => window.renderFrame(t, type), [t, type]);
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
};

if (onlyFrames) {
  const dir = pngDir ?? path.join(root, 'out');
  fs.mkdirSync(dir, { recursive: true });
  for (const i of onlyFrames.split(',').map(Number)) {
    const file = path.join(dir, `${sceneName}-${String(i).padStart(4, '0')}.png`);
    const t0 = Date.now();
    fs.writeFileSync(file, await render(i / fps, 'image/png'));
    console.log(`${file} (${Date.now() - t0} ms)`);
  }
} else {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // Average each group of `sub` input frames into one output frame.
  const blur = sub > 1 ? `,tmix=frames=${sub},select='eq(mod(n\\,${sub})\\,${sub - 1})',setpts=N/${fps}/TB` : '';
  const ffmpeg = spawn('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps * sub), '-i', '-',
    '-vf', `scale=${width}:${height}:flags=lanczos${blur}`, '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((r, j) => ffmpeg.on('close', (c) => (c === 0 ? r() : j(new Error(`ffmpeg exited ${c}`)))));
  const started = Date.now();
  for (let i = 0; i < total; i++) {
    for (let j = 0; j < sub; j++) {
      // Sub-frames centred on the frame time, spread over the shutter interval.
      const t = (i + (sub > 1 ? (j / (sub - 1) - 0.5) * shutter : 0)) / fps;
      if (!ffmpeg.stdin.write(await render(Math.max(0, t), 'image/jpeg'))) await new Promise((r) => ffmpeg.stdin.once('drain', r));
    }
    if (i % 15 === 0) console.log(`frame ${i}/${total} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  }
  ffmpeg.stdin.end();
  await done;
  console.log(`wrote ${out} (${total} frames, ${fps} fps, ${sub} sub-frames each)`);
}

await browser.close();
server.close();
