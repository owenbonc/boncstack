---
name: promo-video
description: Owen's way of making product videos, sleek like Notion's or Apple's iOS films. Use when Owen asks for a promo, ad, launch, demo or walkthrough video of a product, or gives feedback on one.
---

# Promo video

Two kinds, always two separate videos:

- **Ad**: sells. Simplified, animated scenes. As long as the content needs, under 90 seconds.
- **Walkthrough**: shows the work, about 2 minutes. The real app on realistic, messy data.

[style.md](style.md) holds Owen's taste. Read all of it before proposing or changing anything a viewer sees or hears.
[build.md](build.md) holds the technique. Read it before writing or editing the film's code or sound.

The film is made with HyperFrames. From the `hyperframes` skill, follow its Contract section. Where its story, look, frame rate or file layout differs from here, this skill wins.

## Propose, then build

Wording, scenes, story order, music and the end card are Owen's picks. For each, describe how it would look on screen, give two or three options with one recommended, and wait for the pick. At most three picks a message, the ones everything else depends on first. Phrases Owen offers are placeholders to improve on, so offer something better beside them.

When sourcing music, include links and licenses with the options. Download only with Owen’s approval.

What Owen says decides what you do:

| Owen says | You do |
|---|---|
| An exact change ("remove the title bar") | Build it |
| Something looks or runs wrong ("the caption disappears while the card grows") | Fix it everywhere it happens |
| A comment or question about what the film says ("it doesn't say why we lock it", "is this really needed?") | Answer it, propose, wait |
| "Would X be too much?" | Give a straight opinion and a recommendation, wait |

## Steps

1. **Learn the product.** Run the real app and read its spec or README. Done when every claim, number, file type and button you might show has a source you checked.
2. **Settle the choices.** First the selling point, the opening and the order of the story; then every on-screen line word for word, with the comparison and the ending; then the music. Done when Owen has said yes to every line and the order.
3. **Storyboard.** For an ad, write what was agreed into `STORYBOARD.md` beside the film, one row per scene: time, picture, words. It needs no second yes. For a walkthrough, make a page with a picture per scene and wait for Owen's approval.
4. **Cut the music, then build to it.** Time key actions to musical accents. For a new creative direction, show a short demo with the opening and a couple of representative interactions. Wait for Owen’s pick before applying it throughout. Look at stills of every scene you touch before rendering.
5. **Check the export.** For a full render, use `scripts/render.sh` with the mix once there is sound. Check for a clean exit, no FAIL and inspect the whole contact sheet. For a short preview or an edit that copies a stream, use the [targeted checks](build.md#check-a-targeted-edit) on the delivered file.
6. **Send the video file** in the chat, or open it if the app can't. Give the timestamps of the changes and say what got shorter to make room. Say which checks you couldn’t do. Nothing is committed, published or posted without Owen's yes.

## Feedback

- For a single animation change, send a short preview with the lead-in and landing alongside the full revised film. Keep a requested demo separate until Owen approves it.
- Preserve everything outside the requested edit. For a sound-only change, keep the approved picture and timing exactly as they are.
- A fix is a rule. Look for the same problem in every other scene, fix the clear cases and name any you left and why.
- A change that takes time has to give it back somewhere. Say which scenes paid.
- When a change alters size or position, rebalance what sits next to it (logo, tagline, button).
- Update `STORYBOARD.md` with every change. It describes the current cut only.
- When Owen reveals a taste that would hold for another product, open a pull request to boncstack in the same turn that adds it to [style.md](style.md), replacing whatever it overrules. Choices about one product stay with that product.

## Before it is posted

Remind Owen of anything on screen that isn't true yet: a download page with no release behind it, an export nobody has tested. State the music's license and whether YouTube may claim it.
