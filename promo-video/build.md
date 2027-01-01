# Building the film

HyperFrames: one HTML page and one paused GSAP timeline, rendered frame by frame.

## Start

Copy `starter/` to `promo/` in the product's repo (untracked until Owen asks for a commit). It is a 15 second film that already runs, with the helpers below and a demo scene for each. Replace the demo scenes, the colors and the font. The length is `data-duration`, twice in `index.html`.

| Helper | Does |
|---|---|
| `roll`, `line`, `say` | letters rising in, a line above a card, a sentence with app pieces in it |
| `focus`, `unfocus`, `cam` | move to one part and turn the rest white, move back, or just move |
| `load` | the next page in the same window after a press |
| `go`, `press`, `tap` | the cursor's path, its press, the button's reaction |
| `picker` | the wheel of file names |
| `openFrom` | a word opening into the next scene's background |

For the sound, `example/score.py` and `example/mix.sh` cut the Ceteris ad's music, place its effects and set its level. They are written for that track: copy them to `promo/` and rewrite the track, beats, length, effect times and file names. Then add the mix to `index.html`, after `#film`:

```html
<audio id="sound" class="clip" src="assets/audio/mix.wav" data-start="0" data-duration="15" data-track-index="1" data-volume="1"></audio>
```

Its `data-duration` is the film's length too. `example/STORYBOARD.md` shows a finished storyboard.

## Scripts

They need `ffmpeg`, `ffprobe`, `node` and `uv` on the PATH, and the `hyperframes` skill. If ffmpeg is missing, npm's `ffmpeg-static` and `@ffprobe-installer/ffprobe`, installed in a scratch folder and linked onto the PATH, work. Ask before downloading. Run the scripts from the film's folder.

- `scripts/shot.sh OUT.png 12.5,13,14 [width] [columns]`: stills at those seconds of the finished video, on one sheet.
- `scripts/render.sh OUT.mp4 [MIX.wav]` (always with the mix when the film has sound): renders at 60 fps, runs HyperFrames' check, and writes the contact sheet `OUT.png`. It prints FAIL and exits 1 when that check, decoding, loudness, peak or the sound's offset is off, or when sound went unchecked. The offset is measured on seconds 10 to 15, so the film needs sound there. An 87 second film takes about 70 seconds.
- `scripts/hf.sh`: the HyperFrames CLI without telemetry, so it needs no usage note.

## Timing

- Write the timeline on a round beat (0.5 s) and play the whole film at the speed that fits the track. Then every cut lands on a beat by construction. The Ceteris ad plays at 5/6, so finished seconds are film seconds times 1.2.
- A long line needs about 1.5 seconds on screen after it has finished appearing.
- Music stretches or shrinks without an audible join only where the recording repeats itself. Compare bars to find the repeat, then cut in whole multiples of it. If the film needs other lengths, move time between scenes.
- After cutting the music, confirm each hit sits where the picture expects it: correlate a quarter second of the mix around it with the same moment of the source recording. Within 10 ms is good.

## Check a targeted edit

- For sound alone, mix against the approved export and copy its video stream with `-c:v copy`. For picture alone, copy the approved audio with `-c:a copy`. Use the latest approved cut as the source.
- For a copied stream, compare packet hashes and timing with the corresponding source interval. Check duration, decode the export and inspect both sides of every join. Check sync against an audible cue inside the actual clip, even for previews shorter than 15 seconds. For a card transition, step through the frames and check that the caption stays readable and the camera move stays hidden.
- When playback is available, listen through the export with the picture. Check the first beat, the balance of effects against the band, the main reveal and the last note. If you can’t listen, report that limit.

## Traps

- If `film.js` throws, stills come out blank or stuck on the first frame. Run `node --check film.js` first; a name declared twice is the usual cause.
- A later `fromTo` on something already on screen needs `immediateRender: false`, or its start state shows from frame one.
- Tweens can't start before 0 on their timeline.
- Text that overlaps on purpose needs `data-layout-allow-overlap`, or the check fails.
- When a target moves or changes size, the cursor's end point has to move too.
- The hidden faces of a wheel need `overflow: hidden` on their box and zero opacity at rest.

## Media

- Pixabay tracks may be used in a video but not shared as files, so keep the track out of a public repo. Many are Content ID registered, which can bring a YouTube claim.
- `.hyperframes/` is a cache. Keep it and the rendered video out of git.
