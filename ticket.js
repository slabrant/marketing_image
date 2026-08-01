/* ==================================================================
   Ticket engine. One entry point:

     const t = createTicket(hostElement, options);
     t.update({ w: 640, mode: 'cover' });
     t.path();          // current clip-path 'd' string
     t.options;         // resolved options

   Options (all optional):
     src          image URL or data URI
     mode         'cover'  image IS the ticket
                  'contain' image sits in the middle of a paper ticket
     chrome       show printed text: strips, side stubs, tagline
     w,h          size in px
     r            corner bite radius
     notches      scallops per vertical edge
     depth        scallop depth
     fit,pos      object-fit / object-position for cover mode
     matchAspect  in cover mode, set height from the image's aspect ratio
     accent       'auto' (sampled from the image) or any CSS colour
     autoFit      scale the whole scene to fill the host element
     bg           background painted behind the ticket
     entrance, float, tilt, drag, flip, grain, gloss   booleans

   DEFAULTS is the single source of truth: a value's type decides how the
   query-string codec reads and writes it, so adding an option here is the
   only edit needed to make it addressable.
================================================================== */
(function (global) {
'use strict';

const DEFAULTS = {
  src: '',
  mode: 'cover',
  chrome: false,
  w: 550, h: 300, r: 30, notches: 12, depth: 8,
  fit: 'cover', pos: 'center',
  matchAspect: false,
  accent: 'auto',
  shadow: 1,
  paper: '#fffdf9',
  ink: '#3d3929',
  bg: '',
  tagline: '',
  stripText: 'Admit one  •  valid for: anything',
  stubText: 'Click here',
  serial: '0000001',
  backNote: 'Click again to turn it back over.',
  entrance: true, float: true, tilt: true, drag: true,
  flip: true, grain: true, gloss: true,
  autoFit: false,        // scale the whole scene to fill the host element
  fitPadding: 28,        // breathing room for the shadow, float and hover lift
  fitMax: 4              // ceiling on upscaling
};

// embedded contexts fill their frame; both embed.html and exported pages
// seed from this rather than each deciding for themselves
const EMBED_DEFAULTS = { autoFit: true };

const kindOf = k => typeof DEFAULTS[k];
const round = n => Math.round(n * 100) / 100;

/* ------------------------------------------------------------------
   THE SHAPE
   Concave quarter-circle bites at the four corners, evenly spaced
   cubic scallops down the two vertical edges. Every layer on the
   ticket is clipped by this one string.
------------------------------------------------------------------ */
function ticketPath({ w, h, r = 30, notches = 12, depth = 8 }) {
  r = Math.min(r, w / 2, h / 2);
  const span = h - 2 * r;
  // notch height, then gaps sized to fill whatever straight edge is left
  const nh  = notches > 0 ? Math.min(depth * 1.25, span / (notches * 2)) : 0;
  const gap = notches > 0 ? (span - notches * nh) / (notches + 1) : span;

  const p = [];
  p.push(`M 0 ${r}`, `A ${r} ${r} 0 0 0 ${r} 0`);              // top-left bite
  p.push(`L ${w - r} 0`, `A ${r} ${r} 0 0 0 ${w} ${r}`);       // top-right bite

  let y = r;                                                    // right edge, downward
  for (let i = 0; i < notches; i++) {
    y += gap;
    p.push(`L ${w} ${round(y)}`);
    p.push(`C ${w - depth} ${round(y)} ${w - depth} ${round(y + nh)} ${w} ${round(y + nh)}`);
    y += nh;
  }

  p.push(`L ${w} ${h - r}`, `A ${r} ${r} 0 0 0 ${w - r} ${h}`); // bottom-right bite
  p.push(`L ${r} ${h}`, `A ${r} ${r} 0 0 0 0 ${h - r}`);        // bottom-left bite

  y = h - r;                                                    // left edge, upward
  for (let i = 0; i < notches; i++) {
    y -= gap;
    p.push(`L 0 ${round(y)}`);
    p.push(`C ${depth} ${round(y)} ${depth} ${round(y - nh)} 0 ${round(y - nh)}`);
    y -= nh;
  }

  p.push(`L 0 ${r}`, 'Z');
  return p.join(' ');
}

/* the frame size a design of this size wants, so the studio's iframe
   snippets and the fit maths cannot disagree */
function frameSize(opts) {
  const o = Object.assign({}, DEFAULTS, opts);
  return { w: Math.round(o.w + o.fitPadding * 2), h: Math.round(o.h + o.fitPadding * 2) };
}

/* ------------------------------------------------------------------
   ACCENT COLOUR FROM ANY IMAGE
   Downscale to 32px, average the opaque mid-tone pixels, then force
   saturation and lightness into a band that stays readable.
------------------------------------------------------------------ */
function accentFrom(img) {
  const size = 32;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);

  let data;
  try { data = ctx.getImageData(0, 0, size, size).data; }
  catch { return null; }                                    // cross-origin taint

  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
    if (lum > 245 || lum < 12) continue;                    // skip flat white/black
    r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
  }
  if (!n) return null;

  const [hu, s, l] = rgbToHsl(r / n, g / n, b / n);
  const sat = Math.round(Math.min(85, Math.max(35, s * 100 + 15)));
  const lig = Math.round(Math.min(62, Math.max(38, l * 100)));
  return `hsl(${Math.round(hu)} ${sat}% ${lig}%)`;
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = l > .5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r)      h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else                h = (r - g) / d + 4;
  return [h * 60, s, l];
}

/* ------------------------------------------------------------------
   MARKUP
   Theming is entirely custom properties on the host, so instances need
   no ids and this can be one invariant string.
------------------------------------------------------------------ */
const TEMPLATE = `
  <div class="tkt-fit">
  <div class="tkt-entrance">
    <div class="tkt" data-mode="cover" data-chrome="0">

      <div class="tkt-shadow tkt-shadow-far"><div class="tkt-clip"></div></div>
      <div class="tkt-shadow tkt-shadow-near"><div class="tkt-clip"></div></div>

      <div class="tkt-side tkt-front">
        <div class="tkt-clip tkt-face"></div>
        <img class="tkt-clip tkt-photo" alt="" draggable="false">
        <div class="tkt-clip tkt-scrim"></div>
        <div class="tkt-clip tkt-grain"></div>

        <svg class="tkt-outline" preserveAspectRatio="none"><path></path></svg>

        <div class="tkt-chrome">
          <div class="tkt-content">
            <span class="tkt-art"><img alt="" draggable="false"><span class="tkt-shine"></span></span>
            <span class="tkt-tagline"></span>
          </div>
          <div class="tkt-strip tkt-strip-top"></div>
          <div class="tkt-strip tkt-strip-bottom"></div>
          <div class="tkt-stub tkt-stub-left"><span class="t"></span><span class="tkt-dot">•</span><span class="s"></span></div>
          <div class="tkt-stub tkt-stub-right"><span class="t"></span><span class="tkt-dot">•</span><span class="s"></span></div>
        </div>

        <div class="tkt-clip tkt-gloss"></div>
      </div>

      <div class="tkt-side tkt-back">
        <div class="tkt-clip tkt-face"></div>
        <div class="tkt-clip tkt-grain"></div>
        <svg class="tkt-outline" preserveAspectRatio="none"><path></path></svg>
        <div class="tkt-back-content">
          <div class="tkt-barcode"></div>
          <div class="tkt-serial"></div>
          <div class="tkt-back-note"></div>
        </div>
      </div>

    </div>
  </div>
  </div>`;

/* ------------------------------------------------------------------
   FACTORY
------------------------------------------------------------------ */
function createTicket(host, userOpts) {
  const o = Object.assign({}, DEFAULTS, userOpts || {});

  host.classList.add('tkt-stage');
  host.innerHTML = TEMPLATE;

  const q = sel => host.querySelector(sel);
  const el = {
    fit:      q('.tkt-fit'),
    ticket:   q('.tkt'),
    photo:    q('.tkt-photo'),
    art:      q('.tkt-art img'),
    shine:    q('.tkt-shine'),
    gloss:    q('.tkt-gloss'),
    tagline:  q('.tkt-tagline'),
    barcode:  q('.tkt-barcode'),
    serial:   q('.tkt-serial'),
    note:     q('.tkt-back-note'),
    strips:   host.querySelectorAll('.tkt-strip'),
    outlines: host.querySelectorAll('.tkt-outline'),
    stubT:    host.querySelectorAll('.tkt-stub .t'),
    stubS:    host.querySelectorAll('.tkt-stub .s'),
    shadows:  host.querySelectorAll('.tkt-shadow')
  };
  const ticket = el.ticket;
  const [shadowNear, shadowFar] = [el.shadows[1], el.shadows[0]];
  let currentPath = '';
  let barcodeBuilt = false;

  /* ---- geometry + content ----
     Booleans become data attributes and CSS reacts; nothing here writes
     an inline `display`, so a host page can still override any of it. */
  function apply() {
    currentPath = ticketPath(o);
    host.style.setProperty('--tkt-path', `path("${currentPath}")`);
    host.style.setProperty('--tkt-w', o.w + 'px');
    host.style.setProperty('--tkt-h', o.h + 'px');
    host.style.setProperty('--tkt-paper', o.paper);
    host.style.setProperty('--tkt-ink', o.ink);
    host.style.setProperty('--tkt-fit', o.fit);
    host.style.setProperty('--tkt-pos', o.pos);
    host.style.setProperty('--tkt-shadow', o.shadow);
    host.style.background = o.bg;
    if (o.accent && o.accent !== 'auto') host.style.setProperty('--tkt-accent', o.accent);

    ticket.dataset.mode = o.mode;
    ticket.dataset.chrome = o.chrome ? '1' : '0';
    ticket.dataset.drag = o.drag ? '1' : '0';
    ticket.dataset.flip = o.flip ? '1' : '0';
    ticket.dataset.gloss = o.gloss ? '1' : '0';
    host.dataset.entrance = o.entrance ? '1' : '0';
    host.dataset.grain = o.grain ? '1' : '0';
    host.dataset.autofit = o.autoFit ? '1' : '0';

    if (o.chrome) {
      // dashed rule: same corners, no scallops — matches the printed original
      const inset = 12;
      const inner = ticketPath({
        w: Math.max(1, o.w - inset * 2),
        h: Math.max(1, o.h - inset * 2),
        r: Math.max(0, o.r - inset * 0.4),
        notches: 0
      });
      el.outlines.forEach(svg => {
        svg.setAttribute('viewBox', `0 0 ${o.w} ${o.h}`);
        const p = svg.querySelector('path');
        p.setAttribute('d', inner);
        p.setAttribute('transform', `translate(${inset} ${inset})`);
      });
    }

    // the middle artwork and its mask depend on the mode, not just the src, so
    // they are wired here — switching mode alone never re-runs setImage
    const inMiddle = o.mode === 'contain' && !!o.src;
    el.art.src = inMiddle ? o.src : '';
    host.style.setProperty('--tkt-art-src', inMiddle ? `url("${o.src}")` : 'none');

    el.tagline.textContent = o.tagline;
    el.strips.forEach(n => n.textContent = o.stripText);
    el.stubT.forEach(n => n.textContent = o.stubText);
    el.stubS.forEach(n => n.textContent = o.serial);
    el.serial.textContent = `No. ${o.serial}  •  non-transferable`;
    el.note.textContent = o.backNote;
    if (o.flip && !barcodeBuilt) buildBarcode();

    fit();
  }

  /* ---- scale the scene to whatever box the host is given ----
     The clip-path is in real px, so the ticket cannot be laid out fluidly.
     It keeps its geometry and the wrapper is scaled instead. Pointer maths
     stays correct because it reads getBoundingClientRect, which already
     accounts for the scale. */
  function fit() {
    if (!o.autoFit) {
      el.fit.style.cssText = '';
      return;
    }
    const box = host.getBoundingClientRect();
    if (!box.width || !box.height) return;

    const availW = Math.max(1, box.width  - o.fitPadding * 2);
    const availH = Math.max(1, box.height - o.fitPadding * 2);
    const k = Math.max(0.05, Math.min(availW / o.w, availH / o.h, o.fitMax));

    // scaling happens about the element's centre, so lining the unscaled box
    // up with the container's centre keeps the scaled result centred too
    el.fit.style.left = ((box.width  - o.w) / 2).toFixed(2) + 'px';
    el.fit.style.top  = ((box.height - o.h) / 2).toFixed(2) + 'px';
    el.fit.style.transform = `scale(${k.toFixed(4)})`;
  }

  const resizes = new ResizeObserver(fit);
  resizes.observe(host);

  function setImage(src) {
    o.src = src;
    apply();                                  // picks up the new src for cover/contain
    if (!src) return;

    const probe = new Image();
    probe.crossOrigin = 'anonymous';
    probe.onload = () => {
      el.photo.src = src;

      if (o.matchAspect && probe.naturalWidth) {
        o.h = Math.round(Math.max(120, o.w * probe.naturalHeight / probe.naturalWidth));
      }
      if (o.accent === 'auto') {
        const a = accentFrom(probe);
        if (a) host.style.setProperty('--tkt-accent', a);
      }
      apply();
      host.dispatchEvent(new CustomEvent('tkt:load', { detail: {
        w: probe.naturalWidth, h: probe.naturalHeight
      }}));
    };
    probe.onerror = () => console.warn('[ticket] image failed to load:', String(src).slice(0, 80));
    probe.src = src;
  }

  function buildBarcode() {
    barcodeBuilt = true;
    el.barcode.innerHTML = Array.from({ length: 44 }, () => {
      const w = 1 + Math.floor(Math.random() * 4);
      const h = 55 + Math.floor(Math.random() * 45);
      return `<i style="width:${w}px;height:${h}%"></i>`;
    }).join('');
  }

  /* ------------------------------------------------------------------
     MOTION
     One rAF loop owns .tkt's transform. Every input — pointer tilt,
     drag, flip, idle float — writes to a target and the springs chase
     it, so nothing stomps on anything else mid-animation.
  ------------------------------------------------------------------ */
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const S = {                                    // value / velocity / target
    rx: { v: 0, vel: 0, t: 0 },                  // tilt up-down
    ry: { v: 0, vel: 0, t: 0 },                  // tilt left-right
    rz: { v: 0, vel: 0, t: 0 },                  // in-plane lean
    x:  { v: 0, vel: 0, t: 0 },                  // drag offset
    y:  { v: 0, vel: 0, t: 0 },
    sc: { v: 1, vel: 0, t: 1 },                  // lift on hover
    flip: { v: 0, vel: 0, t: 0, k: .09, damp: .8 }   // 0 = front, 180 = back
  };
  const channels = Object.values(S);
  const K = .14, DAMP = .76;

  let hovering = false, dragging = false, raf = 0;
  const drag = { startX: 0, startY: 0, moved: 0 };
  const clamp = (n, lim) => Math.max(-lim, Math.min(lim, n));

  function step(ch) {
    ch.vel += (ch.t - ch.v) * (ch.k || K);
    ch.vel *= ch.damp || DAMP;
    ch.v   += ch.vel;
  }

  const atRest = () => channels.every(c => Math.abs(c.t - c.v) < .002 && Math.abs(c.vel) < .002);

  function frame(now) {
    const t = now / 1000;
    const idle = o.float && !hovering && !dragging && !reduced;
    const floatY  = idle ? Math.sin(t * 1.1) * 7 : 0;
    const floatRz = idle ? Math.sin(t * .7) * 1.4 : 0;
    const floatRy = idle ? Math.sin(t * .45) * 4 : 0;

    // the hover lift is a pure function of the two pointer flags, so it is
    // derived here rather than assigned from four separate handlers
    S.sc.t = dragging ? 1.06 : (hovering && o.tilt ? 1.03 : 1);

    // with the float off (or reduced motion) the springs settle and every
    // further frame would write byte-identical values
    if (idle || !atRest()) {
      channels.forEach(step);

      ticket.style.transform =
        `translate3d(${S.x.v.toFixed(2)}px, ${(S.y.v + floatY).toFixed(2)}px, 0)` +
        ` rotateX(${S.rx.v.toFixed(2)}deg)` +
        ` rotateY(${(S.ry.v + floatRy + S.flip.v).toFixed(2)}deg)` +
        ` rotateZ(${(S.rz.v + floatRz).toFixed(2)}deg)` +
        ` scale(${S.sc.v.toFixed(3)})`;

      // shadows lag behind the card, which is what sells the depth
      const lagX = -(S.ry.v + floatRy) * .5 - S.x.v * .06;
      const lagY = S.rx.v * .5 + 6 + floatY * .5;
      shadowNear.style.translate = `${(lagX * 1.1).toFixed(2)}px ${(lagY * 1.1).toFixed(2)}px`;
      shadowFar.style.translate  = `${(lagX * 2.2).toFixed(2)}px ${(lagY * 2.2).toFixed(2)}px`;
    }

    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  ticket.addEventListener('pointerenter', () => {
    hovering = true;
    if (o.gloss) ticket.classList.add('tkt-lit');
  });

  ticket.addEventListener('pointerleave', () => {
    hovering = false;
    ticket.classList.remove('tkt-lit');
    if (!dragging) S.rx.t = S.ry.t = S.rz.t = 0;
  });

  ticket.addEventListener('pointermove', e => {
    const b = ticket.getBoundingClientRect();
    const px = (e.clientX - b.left) / b.width;
    const py = (e.clientY - b.top) / b.height;

    if (dragging) {
      drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY));
      S.x.t = e.clientX - drag.startX;
      S.y.t = e.clientY - drag.startY;
      S.rz.t = clamp(S.x.t * .05, 14);      // lean into the throw
      S.ry.t = clamp(S.x.t * .06, 20);
      S.rx.t = clamp(-S.y.t * .05, 16);
    } else if (o.tilt) {
      S.ry.t = (px - .5) * 20;
      S.rx.t = (.5 - py) * 15;
      S.rz.t = (px - .5) * 2;
    }

    // both highlights are inert unless something is showing them
    if (o.gloss) {
      const pxs = (px * 100).toFixed(1) + '%';
      el.gloss.style.setProperty('--tkt-px', pxs);
      el.gloss.style.setProperty('--tkt-py', (py * 100).toFixed(1) + '%');
      if (o.mode === 'contain' && o.chrome) {
        el.shine.style.setProperty('--tkt-shine-pos', pxs);
        el.shine.style.setProperty('--tkt-shine-angle', (60 + py * 80).toFixed(1) + 'deg');
      }
    }
  });

  // belt and braces: some browsers still start a native drag from the
  // clipped layers, which cancels the pointer capture mid-gesture
  ticket.addEventListener('dragstart', e => e.preventDefault());

  ticket.addEventListener('pointerdown', e => {
    if (!o.drag && !o.flip) return;
    e.preventDefault();
    dragging = o.drag;
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.moved = 0;
    if (o.drag) {
      ticket.classList.add('tkt-dragging');
      ticket.setPointerCapture(e.pointerId);
    }
  });

  ticket.addEventListener('pointerup', e => {
    const wasDragging = dragging;
    dragging = false;
    ticket.classList.remove('tkt-dragging');

    // let go and it springs home, overshooting slightly
    S.x.t = S.y.t = S.rz.t = S.rx.t = S.ry.t = 0;

    const moved = wasDragging ? drag.moved
                              : Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
    if (o.flip && moved < 6) S.flip.t = S.flip.t === 0 ? 180 : 0;   // a click, not a drag
  });

  apply();
  setImage(o.src);

  return {
    options: o,
    path: () => currentPath,
    element: ticket,
    update(patch) {
      const nextSrc = patch && 'src' in patch && patch.src !== o.src;
      Object.assign(o, patch);
      apply();
      if (nextSrc) setImage(o.src);
    },
    destroy() {
      cancelAnimationFrame(raf);
      resizes.disconnect();
      host.innerHTML = '';
    }
  };
}

/* ------------------------------------------------------------------
   QUERY-STRING OPTIONS, for iframe embeds
   ?src=…&mode=cover&w=640&h=340&chrome=1&float=0
------------------------------------------------------------------ */
function optionsFromQuery(search) {
  const q = new URLSearchParams(search === undefined ? location.search : search);
  const out = {};
  for (const [k, raw] of q.entries()) {
    if (!(k in DEFAULTS)) continue;
    if (kindOf(k) === 'number')       out[k] = Number(raw);
    else if (kindOf(k) === 'boolean') out[k] = raw !== '0' && raw !== 'false';
    else                              out[k] = raw;
  }
  return out;
}

function optionsToQuery(opts) {
  const q = new URLSearchParams();
  for (const [k, v] of nonDefault(opts)) {
    q.set(k, kindOf(k) === 'boolean' ? (v ? '1' : '0') : String(v));
  }
  return q.toString();
}

/* the options that actually differ from the defaults — keeps URLs short and
   keeps baked-in config in an export down to what was authored */
function nonDefault(opts) {
  return Object.keys(DEFAULTS)
    .filter(k => k in opts && opts[k] !== DEFAULTS[k])
    .map(k => [k, opts[k]]);
}

global.createTicket = createTicket;
global.ticketPath = ticketPath;
global.ticketFrameSize = frameSize;
global.ticketOptionsFromQuery = optionsFromQuery;
global.ticketOptionsToQuery = optionsToQuery;
global.ticketNonDefaultOptions = opts => Object.fromEntries(nonDefault(opts));
global.TICKET_DEFAULTS = DEFAULTS;
global.TICKET_EMBED_DEFAULTS = EMBED_DEFAULTS;

})(window);
