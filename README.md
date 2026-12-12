# Videos

Short animations made with [three.js](https://threejs.org), rendered to MP4.

Each scene lives in `scenes/<name>/` and exposes `window.renderFrame(t)`, which poses the
scene for time `t` and returns the frame. `scripts/render.mjs` steps through the frames
in headless Chromium and pipes them to ffmpeg, so every render comes out the same.

```bash
npm install
npm run render -- plane-crash        # writes out/plane-crash.mp4
```

Needs ffmpeg and Playwright's Chromium (`npm i -D playwright && npx playwright install chromium`
if you don't have them). To watch a scene live, serve the repo root
(`npx serve .`) and open `/scenes/<name>/`.

## Scenes

- `plane-crash`: a small plane flies into a mountainside and explodes. 5 s, 1280×720, 30 fps.
