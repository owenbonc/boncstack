# Ceteris, 87 second ad

1920 x 1080, 60 fps, cut to a 100 BPM swing track (a beat is 0.6 s). No voice, no people. Tagline: Econometric analysis that you can defend. Reference: Notion, "What is Notion?".

Small type on a lot of white. The key words of a sentence are pieces of the app, and each opens into the next scene. Everything sits on straight, shared lines. Nothing tilts, bounces or shakes.

Times are on `film.js`'s clock, a 0.5 s beat. The film plays at 5/6 speed, so multiply by 1.2 for the finished video.

| Time | Picture | Words |
| --- | --- | --- |
| 0.0 | A caret blinks and types, then dots that come faster and faster | Ceteris is............ |
| 3.1 | "other" is selected and deleted | Ceteris is another econometrics app? |
| 5.4 | The aurora ending lands as the band comes in | Ceteris is an econometrics app you'll want to use! |
| 7.3 | The ending opens into half the screen: the same model in Software S and in Ceteris, where it is chips instead of a command, over what Ceteris raises before the answer | Write the command. Get a number. / No code. See what to check first. |
| 13.75 | The ending turns like a wheel, downward, through .csv, .xlsx and .dta and back; then the file opens into the app | Drop in your dataset.csv |
| 16.5 | Data, then the variables and the preview | All your data in one place, ready to check. |
| 20.5 | Next: Clean is clicked; Clean, then Data health. Drop missing is clicked on 23.5, after its line | Ceteris flags what's missing. / Fix it in one click. |
| 23.95 | The pipeline: 753 rows become 428 | the line stays |
| 26.5 | The estimand without a question is clicked in the sidebar; Estimand, then its card: the question is typed, the outcome and the variable fill in, and Positive is clicked on 31.0 | Say what you want to learn. / And what you expect to find. |
| 32.5 | Next: Model is clicked; Model, then the equation: two variables dragged in, Estimate on 36.5 | No code. Just drag in what you want to control for. |
| 36.7 | The results, with educ's estimate held back | The answer stays hidden, so it can't sway you. |
| 40.0 | Next: Check is clicked; Check, then the assumptions getting their status | See what could be wrong first. |
| 43.0 | Reason through is clicked; the whole card turns into the omitted variable bias card, then its diagram draws | What did your model leave out? |
| 45.0 | The diagram fades, its card closes to a button's size, then the button that locks fills it. It is clicked on 47.5, holds while the reason is said, then opens into the aurora | Happy with it? Lock it in. / You chose it without knowing the answer. |
| 49.5 | The figure | +11.35%, more pay for every extra year of school |
| 52.0 | Robustness: five alternatives, five checks | Put it to the test. See if the answer holds. |
| 55.5 | Next: Report is clicked; the camera stays at the corner with its two export buttons; the line sits outside the window | Export it as report.html / analysis.py / analysis.do, on a wheel that each press turns |
| 58.8 | What was exported, on the comparison's two columns | Every model you tried, on the record. / The same answer. |
| 62.6 | The opening line returns, then its last block drops out | Ceteris is free / offline / for modern economists |
| 65.8 | The name goes to the middle and stays at that height; the logo comes in and pushes it to the right, then the line comes in under both | Ceteris / Econometric analysis that you can defend. |
| 69.0 | The call to action on its own page, pressed on the last note | Download on GitHub / github.com/owenbonc/ceteris / small, bottom right: Alpha, An early version. |

Pages change by a real press: the camera slides to the button that leads on, it is clicked, and the next page loads in the same window. Clean goes to Estimand by the sidebar, because the ad skips Summary. An estimand has a blank row there until its question is written, as in the app.

A line says what is about to happen before the click that does it.

An app scene always goes the same way: the whole page, then the camera goes to the part in use, the rest turns white, and one line sits in that space. When the part is in the window's corner nothing turns white: the line uses the space outside the window. `focus`, `unfocus` and `line` in `film.js` do it.

Every figure is real. The data is MROZ (Wooldridge), shown on screen as dataset.csv: 753 rows, 325 of them without a wage. The model is lwage on educ, exper and expersq, with HC1 standard errors in the app and classical ones in Software S's window.

Sound: the recording plays from start to finish with one edit: four bars come round again at 25.5. The band plays the same four bars either side of it, so the join is the recording's own. It starts sparse under the typing, and the band comes in on "you'll want to use". It goes behind a door once, for the lock, and opens on the figure at 49.5. The band eases down and stops for the track's own sparse outro on 61.5, just before "Ceteris is" comes back. The outro slows gradually to 80% speed; the logo appears on beat 154 of the edited track, and its last hit rings out under the call to action. Clicks only where a button is pressed.

The script on screen is an excerpt of the `analysis.py` the engine exports for this model, and its output is from running it. Lines are wrapped to the pane, and the import list, comments and the first two output lines are cut.

Rebuild: `./mix.sh` makes the sound, then the skill's `scripts/render.sh ceteris-promo.mp4 assets/audio/ceteris-mix.wav` makes and checks the film.

Music: "Jazz - Jazz Music" by lNPLUSMUSIC, https://pixabay.com/music/traditional-jazz-jazz-jazz-music-649034/, Pixabay Content License, downloaded 2026-12-30. It is registered with YouTube Content ID. The license does not allow sharing the track on its own, so keep `assets/audio/jazz.mp3` out of a public repo. Effects in `assets/audio/sfx/` are also from Pixabay.
