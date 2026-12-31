// One paused GSAP timeline drives the film. The helpers come first; the scenes at the bottom are a demo of each, to replace.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

function split(el) {
  const out = [];
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) {
        const f = document.createDocumentFragment();
        for (const ch of n.textContent) { const s = document.createElement('span'); s.className = 'l'; s.textContent = ch; f.append(s); out.push(s); }
        n.replaceWith(f);
      } else walk(n);
    }
  };
  walk(el);
  return out;
}

document.fonts.ready.then(() => {
  const tl = gsap.timeline({ paused: true });
  // Letters rise a little out of the line one after another, then hold dead still.
  const roll = (letters, t, { each = 0.024, dur = 0.42, y = 0.34 } = {}) => {
    letters.forEach((l, i) => tl.fromTo(l, { y: y * parseFloat(getComputedStyle(l).fontSize), opacity: 0 }, { y: 0, opacity: 1, duration: dur, ease: 'expo.out' }, t + i * each));
  };
  const show = (id, a, b) => { tl.set(id, { autoAlpha: 1 }, a); if (b < 99) tl.set(id, { autoAlpha: 0 }, b); };
  gsap.set('.scene', { autoAlpha: 0 });

  /* ---------- cursor: a point tweened on two curves, so it arcs ---------- */
  const cur = '#cur';
  gsap.set(cur, { x: 2100, y: 1200, opacity: 1 });
  let cx0 = 2100, cy0 = 1200;
  const go = (x, y, t, dur) => {
    tl.fromTo(cur, { x: cx0 }, { x: x - 12, duration: dur, ease: 'power3.inOut', immediateRender: false }, t);
    tl.fromTo(cur, { y: cy0 }, { y: y - 8, duration: dur, ease: 'power2.inOut', immediateRender: false }, t);
    cx0 = x - 12; cy0 = y - 8;
  };
  const press = (t) => {
    tl.to(cur, { scale: 0.8, duration: 0.07, ease: 'power2.out' }, t - 0.07); tl.to(cur, { scale: 1, duration: 0.3, ease: 'expo.out' }, t + 0.09);
    tl.set('#ring', { x: cx0 + 12, y: cy0 + 8 }, t).fromTo('#ring', { scale: 0.25, opacity: 0.9 }, { scale: 1, opacity: 0, duration: 0.45, ease: 'power2.out', immediateRender: false }, t);
  };
  const tap = (el, t) => { press(t); tl.fromTo(el, { scale: 1, filter: 'brightness(1)' }, { scale: 0.92, filter: 'brightness(0.92)', duration: 0.08, immediateRender: false }, t - 0.08).to(el, { scale: 1, filter: 'brightness(1)', duration: 0.22 }, t + 0.06); };

  /* ---------- camera ---------- */
  const place = ([cx, cy, s]) => ({ x: 960 - cx * s, y: 540 - cy * s, scale: s });
  const toScreen = ([cx, cy, s], x, y) => [960 + (x - cx) * s, 540 + (y - cy) * s];
  const cams = {};
  const cam = (id, to, t, dur, ease = 'expo.inOut') => { tl.fromTo(id, place(cams[id]), { ...place(to), duration: dur, ease, immediateRender: false }, t); cams[id] = to; };
  const WIDE = [680, 425, 1.13]; // the whole window: its center in window pixels, then the scale

  /* ---------- one part of the app at a time ----------
     The camera goes to the part in use, the rest of the page turns white, and the line sits in the space that leaves. */
  const SP = { o: 0, l: 0, t: 0, w: 1920, h: 1080, r: 0 }, LINE = 116;
  const view = ([x, y, w, h], max = 2.9) => {
    const s = Math.min(1640 / w, 690 / h, max), top = (1080 - h * s + LINE) / 2;
    return { rect: [x, y, w, h], cam: [x + w / 2, y + h / 2 - (top + (h * s) / 2 - 540) / s, s], y: top - LINE };
  };
  const hole = ([x, y, w, h], c) => { const [l, t] = toScreen(c, x, y); return { l, t, w: w * c[2], h: h * c[2], r: 16 * c[2] }; };
  let shown = null;
  const focus = (id, v, t, dur = 0.6) => {
    tl.fromTo(SP, hole(shown || v.rect, cams[id]), { ...hole(v.rect, v.cam), duration: dur, ease: 'expo.inOut', immediateRender: false }, t);
    if (!shown) tl.fromTo(SP, { o: 0 }, { o: 1, duration: 0.3, ease: 'power2.inOut', immediateRender: false }, t + 0.15);
    cam(id, v.cam, t, dur); shown = v.rect;
  };
  const unfocus = (id, t, to = WIDE, dur = 0.5) => { tl.to(SP, { ...hole(shown, to), duration: dur, ease: 'expo.inOut' }, t).to(SP, { o: 0, duration: 0.25, ease: 'power2.inOut' }, t + 0.1); cam(id, to, t, dur); shown = null; };

  /* ---------- from page to page ----------
     The camera slides to the button that leads on, it is pressed, and the next page loads in the same window. */
  const onButton = (el, c) => { let x = el.offsetWidth * 0.6, y = el.offsetHeight * 0.6; for (let e = el; !e.matches('.win'); e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return toScreen(c, x, y); };
  const load = (from, to, t, parts) => {
    cams[to] = cams[from]; gsap.set(to, { ...place(cams[to]), opacity: 0 });
    tl.set(from, { opacity: 0 }, t).set(to, { opacity: 1 }, t);
    $$(parts).forEach((el, i) => tl.fromTo(el, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.3, ease: 'expo.out' }, t + i * 0.04));
  };
  const line = (text, y, a, b) => { const el = document.createElement('p'); el.textContent = text; el.dataset.layoutAllowOverlap = ''; el.style.top = `${y}px`; $('#lines').append(el); roll(split(el), a, { each: 0.012 }); tl.to(el, { opacity: 0, duration: 0.16, ease: 'power2.in' }, b); return el; };

  /* ---------- sentences whose words are pieces of the app ---------- */
  const pop1 = (el, t) => tl.fromTo(el, { scale: 0.86, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.4, ease: 'expo.out' }, t);
  const say = (id, t) => [...$(id).children].forEach((el) => { if (el.matches('.pl')) { pop1(el, t); t += 0.16; } else { const ls = split(el); roll(ls, t, { each: 0.02 }); t += ls.length * 0.02 + 0.03; } });
  // File names on a wheel that turns downward: the next one rolls in over the top as the last rolls out underneath.
  // Only the one in front shows at rest.
  const picker = (el, names, turns) => {
    const R = parseFloat(getComputedStyle(el).fontSize) * 0.72, TURN = 82;
    el.innerHTML = names.map((n) => `<b data-layout-allow-overlap>${n}</b>`).join('');
    const faces = [...el.children]; el.style.width = `${Math.max(...faces.map((f) => f.offsetWidth))}px`;
    gsap.set(faces, { transformPerspective: 1400, transformOrigin: `0% 50% ${-R}px`, rotationX: (k) => (k ? TURN : 0), opacity: (k) => (k ? 0 : 1) });
    turns.forEach((t, i) => {
      tl.to(faces[i], { rotationX: -TURN, duration: 0.42, ease: 'power3.inOut' }, t).to(faces[i], { opacity: 0, duration: 0.12, ease: 'none' }, t + 0.2);
      tl.to(faces[i + 1], { rotationX: 0, duration: 0.42, ease: 'power3.inOut' }, t).to(faces[i + 1], { opacity: 1, duration: 0.12, ease: 'none' }, t + 0.1);
    });
  };
  // The background's window: it opens out of a piece of a sentence.
  const BG = { on: 0, t: 0, r: 0, b: 0, l: 0, rad: 0 };
  const openFrom = (el, t) => { const { offsetTop: y, offsetLeft: x, offsetWidth: w, offsetHeight: h } = $(el); tl.set(BG, { on: 1, t: y, l: x, r: 1920 - x - w, b: 1080 - y - h, rad: 28 }, t).to(BG, { t: 0, r: 0, b: 0, l: 0, rad: 0, duration: 0.6, ease: 'expo.inOut' }, t).to(el, { opacity: 0, duration: 0.14 }, t + 0.02); };

  /* ================= demo scenes ================= */
  // A sentence whose file name turns on a wheel, then opens into the app.
  show('#w', 0, 3.6); picker($('.whl'), ['.csv', '.xlsx', '.csv'], [1.4, 2.1]); say('#w', 0.2); openFrom('#w .pl', 3);
  tl.to('#w > span:first-child', { opacity: 0, duration: 0.2 }, 3);

  // The page, the part in use with its line, then the press that leads on.
  show('#p1', 3.2, 99); cams['#p1'] = WIDE; gsap.set('#p1', place(WIDE)); tl.fromTo('#p1', { opacity: 0 }, { opacity: 1, duration: 0.4 }, 3.2);
  const part = view([40, 90, 560, 230]), NEXT = [1360 - 460 / 1.7, 850 - 260 / 1.7, 1.7];
  focus('#p1', part, 4.2); line('Say what is about to happen.', part.y, 4.6, 6.2);
  unfocus('#p1', 6.3, NEXT); go(...onButton($('#p1 .btn'), NEXT), 6.2, 0.7); tap('#p1 .btn', 7);
  show('#p2', 7.1, 9.6); load('#p1', '#p2', 7.1, '#p2 > *'); cam('#p2', WIDE, 7.4, 0.6);
  tl.to(cur, { x: 2100, y: 1250, duration: 0.45, ease: 'power2.in' }, 7.3).to('#p2', { opacity: 0, duration: 0.25 }, 9.3).set(BG, { on: 0 }, 9.6);

  // The end card: the name first, then the logo nudges it right, then the tagline.
  const wide = $('#name').offsetWidth, x0 = 960 - (88 + 22 + wide) / 2;
  show('#end', 9.7, 99); gsap.set('#name', { x: 960 - wide / 2 });
  tl.fromTo('#name', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 9.7).to('#name', { x: x0 + 110, duration: 0.5, ease: 'expo.inOut' }, 10.4);
  tl.fromTo('#mark', { x: x0, scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: 'expo.out' }, 10.65);
  tl.fromTo('#tag', { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.45, ease: 'expo.out' }, 10.9).set({}, {}, 12.5);

  /* ---------- drawn on the timeline's own update, so every tweened value is current ---------- */
  const spot = $('#spot'), bg = $('#bg');
  const draw = () => {
    const { l, t, w, h, r } = SP;
    Object.assign(spot.style, { opacity: SP.o, left: `${l}px`, top: `${t}px`, width: `${w}px`, height: `${h}px`, borderRadius: `${r}px` });
    Object.assign(bg.style, { opacity: BG.on, clipPath: `inset(${BG.t}px ${BG.r}px ${BG.b}px ${BG.l}px round ${BG.rad}px)` });
  };
  tl.eventCallback('onUpdate', draw);
  // Written on a 0.5 s beat. 5 / 6 fits a 100 BPM track, whose beat is 0.6 s: change it to the track's beat.
  const paced = gsap.timeline({ paused: true }).add(tl.timeScale(5 / 6).paused(false), 0);
  window.__timelines = window.__timelines || {};
  window.__timelines.main = paced;
  paced.seek(0.001); draw();
});
