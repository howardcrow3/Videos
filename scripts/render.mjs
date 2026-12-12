// Renders a scene from scenes/<name>/ to an MP4, one frame at a time.
//
//   node scripts/render.mjs <scene> [out.mp4] [--fps 30] [--frames a,b,c --png-dir dir]
//
// Each scene page exposes window.renderFrame(t), which poses the scene for time t
// and returns the frame as a PNG data URL, and window.sceneInfo { duration }.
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
const onlyFrames = flag('--frames', null);
const pngDir = flag('--png-dir', null);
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
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
page.on('console', (m) => m.type() === 'error' && console.error('console:', m.text()));
await page.goto(`http://127.0.0.1:${port}/scenes/${sceneName}/index.html`);
await page.waitForFunction(() => window.sceneReady === true, null, { timeout: 60000 });
const { duration, width, height } = await page.evaluate(() => window.sceneInfo);
await page.setViewportSize({ width, height });

const total = Math.round(duration * fps);
const frameOf = async (i) => {
  const url = await page.evaluate((t) => window.renderFrame(t), i / fps);
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
};

if (onlyFrames) {
  // Stills only, for checking a few moments without encoding a video.
  fs.mkdirSync(pngDir ?? path.join(root, 'out'), { recursive: true });
  for (const i of onlyFrames.split(',').map(Number)) {
    const file = path.join(pngDir ?? path.join(root, 'out'), `${sceneName}-${String(i).padStart(4, '0')}.png`);
    fs.writeFileSync(file, await frameOf(i));
    console.log(file);
  }
} else {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const ffmpeg = spawn('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((r, j) => ffmpeg.on('close', (c) => (c === 0 ? r() : j(new Error(`ffmpeg exited ${c}`)))));
  for (let i = 0; i < total; i++) {
    if (!ffmpeg.stdin.write(await frameOf(i))) await new Promise((r) => ffmpeg.stdin.once('drain', r));
    if (i % 30 === 0) process.stdout.write(`frame ${i}/${total}\n`);
  }
  ffmpeg.stdin.end();
  await done;
  console.log(`wrote ${out} (${total} frames, ${fps} fps)`);
}

await browser.close();
server.close();
