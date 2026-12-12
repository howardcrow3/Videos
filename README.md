# Videos

Short animations made with [three.js](https://threejs.org), rendered to MP4.

Each scene lives in `scenes/<name>/` and exposes `window.renderFrame(t)`, which poses the
scene for time `t` and returns the frame. `scripts/render.mjs` steps through time in
headless Chromium and pipes the frames to ffmpeg, so every render comes out the same.
Frames are rendered 1.5× larger and scaled down (supersampling), and each output frame
averages 4 renders across a 180° shutter (motion blur).

```bash
npm install
npm run render -- plane-crash        # writes out/plane-crash.mp4
npm run render -- plane-crash --frames 60,110 --query pr=1   # quick stills to check a look
```

Options: `--fps 30`, `--sub 4` (motion-blur samples per frame), `--shutter 0.5`.

Needs ffmpeg and Playwright's Chromium (`npm i -D playwright && npx playwright install chromium`
if you don't have them). To watch a scene live, serve the repo root
(`npx serve .`) and open `/scenes/<name>/`.

## Scenes

- `plane-crash`: a twin-jet airliner (a 737-800 shape, real size, made-up livery) flies into a mountainside and explodes. 5 s, 1920×1080, 30 fps.
  Physical sky, procedural rock/snow/grass terrain with forests and distant ranges, a
  detailed airliner (`airliner.js`: swept wings, winglets, CFM56-style engines, window rows, flashing nav lights), and a GPU particle explosion (fireball rolling into smoke, sparks,
  dust, smoking debris) with bloom, grain and motion blur. A full render takes about an hour
  on CPU (SwiftShader); much less with a GPU.
