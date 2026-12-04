# Engine v3 — handoff

- Run: `ln -sfn "$(npm root -g)/playwright" node_modules/playwright` then `node render.mjs stills 0,150,300,450,599`.
- Full video (20 s, 600 frames, ~2.1 s/frame): two workers `node render.mjs out/frames 0-299` and `node render.mjs out/frames 300-599`, then encode at 30 fps.
- Story: `web/story.js` (camera keys, cast, light). Engine: `web/main.js` (glTF train, painted backdrop, instanced forest, ink + sun glow).
- Status: style frames sent for approval; full render and sound (steam, whistle, rail clacks, wind; no music) not done yet.
- Known weak points: big smoke, flat passenger cards, empty tender. Rock texture walls removed (looked like boxes).
