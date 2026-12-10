// The original bamboo, ferrule and hair texture are retained. The tuft is warped
// along an elastic centre line; persistent fibre bundles move with the contact.
const WIDTH = 180, HEIGHT = 380, TIP_X = 90, TIP_Y = 355;
const PHOTO_SCALE = .133, PHOTO_ROOT = 1622, PHOTO_CUT = 1628, PHOTO_HEIGHT = 2172;
const HAIR_START = 1618, HAIR_END = 2167, ROWS = 58;
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
function randomSequence(seed = 761824) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// A small visual rod model, not measured material physics. Exposed for tests.
export function createBrushDynamics() {
  const random = randomSequence(90213);
  return { x: 0, y: 0, vx: 0, vy: 0, tufts: Array.from({ length: 9 }, (_, i) => ({
    position: (i - 4) / 4, x: 0, y: 0, vx: 0, vy: 0,
    stiffness: .83 + random() * .32, memory: .8 + random() * .4,
  })) };
}
export function advanceBrushDynamics(model, input, seconds) {
  const duration = clamp(seconds, 0, .08), steps = Math.max(1, Math.ceil(duration / .009)), dt = duration / steps;
  const x = clamp(input.bendX ?? 0, -24, 24), y = clamp(input.bendY ?? 0, -9, 9);
  const wetness = clamp(input.wetness), pressure = clamp(input.pressure);
  const split = (1 - wetness) ** 1.8 * (input.contact ? 1.6 : 3.7);
  const spring = (item, axis, goal, k, damping) => {
    const velocity = axis === 'x' ? 'vx' : 'vy';
    item[velocity] += (k * (goal - item[axis]) - damping * item[velocity]) * dt;
    item[axis] += item[velocity] * dt;
    if (!Number.isFinite(item[axis]) || !Number.isFinite(item[velocity])) { item[axis] = goal; item[velocity] = 0; }
  };
  for (let s = 0; s < steps; s++) {
    spring(model, 'x', x, 325, 35); spring(model, 'y', y, 325, 35);
    for (const tuft of model.tufts) {
      const stiffness = (132 + wetness * 95) * tuft.stiffness;
      const deflection = tuft.position * split + model.x * (.035 + pressure * .048) * tuft.memory;
      spring(tuft, 'x', deflection, stiffness, 2 * Math.sqrt(stiffness) * .94);
      spring(tuft, 'y', Math.abs(tuft.position) * pressure * .6 + model.y * .045, stiffness, 2 * Math.sqrt(stiffness));
    }
  }
  model.x = clamp(model.x, -27, 27); model.y = clamp(model.y, -10, 10);
  return Math.abs(x - model.x) + Math.abs(y - model.y) + Math.abs(model.vx) * .025 + Math.abs(model.vy) * .025
    + model.tufts.reduce((n, t) => n + (Math.abs(t.vx) + Math.abs(t.vy)) * .025, 0);
}
export function brushCentre(t, length, bendX, bendY) {
  t = clamp(t); const q = 1 - t;
  // The contact stays exactly at (0,0), even as the belly folds and root moves.
  return { x: q * q * q * bendX + 3 * q * q * t * bendX * 1.13 - 3 * q * t * t * bendX * .22,
    y: -length * q + bendY * q * q };
}

export class BrushCursor {
  constructor(canvas) {
    this.canvas = canvas; this.kind = 'round'; this.load = 0;
    this.visible = false; this.ready = false; this.frame = 0;
    this.previousPointer = null; this.lastInput = 0; this.lastFrame = 0;
    this.ratio = Math.min(2.25, window.devicePixelRatio || 1);
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.mode = 'hover'; this.painting = false; this.stain = 0; this.stainFront = 0;
    this.dynamics = createBrushDynamics();
    this.target = { pressure: 0, bendX: 0, bendY: 0, angle: 23, wetness: 0,
      fill: 0, belly: 0, load: 0, pigmentLoad: 0, concentration: 0, width: 1,
      dryness: 1, immersion: 0, soak: 0, lift: 1, scale: 1 };
    this.current = { ...this.target };
    this.element = document.createElement('div'); this.element.className = 'brush-cursor';
    this.element.setAttribute('aria-hidden', 'true');
    this.surface = document.createElement('canvas');
    this.surface.width = Math.round(WIDTH * this.ratio); this.surface.height = Math.round(HEIGHT * this.ratio);
    this.surface.style.width = `${WIDTH}px`; this.surface.style.height = `${HEIGHT}px`;
    this.element.append(this.surface); document.body.append(this.element);
    this.context = this.surface.getContext('2d');
    this.hairLayer = document.createElement('canvas');
    this.hairLayer.width = this.surface.width; this.hairLayer.height = this.surface.height;
    this.hairContext = this.hairLayer.getContext('2d'); this.texture = null; this.rows = [];
    const random = randomSequence();
    this.hairs = Array.from({ length: 126 }, (_, i) => {
      const tuft = i % 9, position = (tuft - 4) / 4;
      return { tuft, position, root: clamp(position * .89 + (random() - .5) * .21, -1, 1),
        tip: clamp(position * .92 + (random() - .5) * .19, -1.1, 1.1),
        thickness: .15 + random() * .19, shade: Math.floor(random() * 5),
        curl: (random() - .5) * 1.7, length: .963 + random() * .037,
        stray: Math.abs(position) > .7 && random() < .15 };
    }).sort((a, b) => Math.abs(b.root) - Math.abs(a.root));
    this.photo = new Image();
    this.photo.onload = () => { this._prepareTexture(); this.ready = true; if (this.visible) this.schedule(); };
    this.photo.src = './assets/brush.webp'; this._tick = now => this.tick(now);
    this._visibility = () => { if (document.hidden) this.hide(); }; this._blur = () => this.hide();
    document.addEventListener('visibilitychange', this._visibility); window.addEventListener('blur', this._blur);
  }
  _prepareTexture() {
    const factor = this.photo.naturalHeight / PHOTO_HEIGHT;
    const width = this.photo.naturalWidth, start = Math.round(HAIR_START * factor), height = Math.round((HAIR_END - HAIR_START) * factor);
    this.texture = document.createElement('canvas'); this.texture.width = width; this.texture.height = height;
    const ctx = this.texture.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(this.photo, 0, start, width, height, 0, 0, width, height);
    // Suppress bright extraction fringes, retaining photographic hair detail.
    const data = ctx.getImageData(0, 0, width, height);
    for (let i = 0; i < data.data.length; i += 4) {
      const r = data.data[i], g = data.data[i + 1], b = data.data[i + 2];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma > 95 && (r > g * 1.32 || g > r * 1.28 || (r > 170 && g > 140 && b < 75))) data.data[i + 3] = 0;
      const grey = r * .299 + g * .587 + b * .114;
      data.data[i] = mix(r, grey + 5, .72); data.data[i + 1] = mix(g, grey + 2, .72); data.data[i + 2] = mix(b, grey - 4, .72);
    }
    ctx.putImageData(data, 0, 0);
    for (let i = 0; i < ROWS; i++) {
      const y = Math.floor(i / ROWS * height), end = Math.min(height, Math.ceil((i + 1) / ROWS * height));
      const scanY = Math.min(height - 1, Math.floor((y + end) / 2)); let left = width, right = 0;
      for (let x = 0; x < width; x++) if (data.data[(scanY * width + x) * 4 + 3] > 45) { left = Math.min(left, x); right = x; }
      if (left >= right) { left = width * .49; right = width * .51; }
      const pad = 3 * factor;
      this.rows.push({ y, height: Math.max(1, end - y), left: Math.max(0, left - pad), width: right - left + pad * 2, t: (i + .5) / ROWS });
    }
  }
  setLoad(value) { this.load = clamp(value); this.target.load = this.load; if (this.visible) this.schedule(); }
  setKind(value) { this.kind = ['round', 'fine', 'flat'].includes(value) ? value : 'round'; if (this.visible) this.schedule(); }
  hide() {
    this.visible = false; this.element.classList.remove('visible', 'touching', 'dipping');
    document.body.classList.remove('brush-in-hand'); this.canvas.style.cursor = ''; this.previousPointer = null;
    if (this.frame) cancelAnimationFrame(this.frame); this.frame = 0;
  }
  destroy() {
    this.hide(); document.removeEventListener('visibilitychange', this._visibility); window.removeEventListener('blur', this._blur); this.element.remove();
  }
  /** clientX/Y locate the working tip. visualScale rotates/scales there.
   * Station mode:'dip' accepts immersion, soakProgress, lift, angleDeg.
   * Reservoir fields: saturation/fill, bellySaturation, tipWetness, concentration.
   */
  update(state) {
    if (!state.visible || !this.ready || document.querySelector('dialog[open]')) { this.hide(); return; }
    const now = performance.now(), previous = this.previousPointer;
    const elapsed = previous ? clamp(now - previous.time, 8, 150) : 16;
    const vx = previous ? clamp((state.clientX - previous.x) / elapsed, -4.5, 4.5) : 0;
    const vy = previous ? clamp((state.clientY - previous.y) / elapsed, -4.5, 4.5) : 0;
    const moved = !previous || Math.hypot(state.clientX - previous.x, state.clientY - previous.y) > .12;
    this.mode = state.mode === 'dip' ? 'dip' : state.isPainting ? 'paint' : 'hover'; this.painting = this.mode === 'paint';
    const fill = clamp(state.fill ?? state.saturation ?? state.load ?? this.load), wetness = clamp(state.tipWetness ?? state.wetness ?? fill);
    const pressure = this.painting ? clamp(state.pressure ?? .5, .015, 1) : 0, scale = clamp(state.visualScale ?? 1, .6, 1.2);
    const tiltX = clamp(state.tiltX ?? 0, -70, 70), tiltY = clamp(state.tiltY ?? 0, -70, 70);
    const nominalAngle = Number.isFinite(state.angleDeg) ? clamp(state.angleDeg, -80, 80) : 23 + (this.painting ? Math.sin(state.angle || 0) * 4 : 0) + tiltX * .12;
    const a = nominalAngle * Math.PI / 180, localX = vx * Math.cos(a) + vy * Math.sin(a), localY = -vx * Math.sin(a) + vy * Math.cos(a);
    const contact = this.painting ? .4 + pressure * .6 : this.mode === 'dip' ? .22 : .12;
    const desiredBendX = clamp(localX * (7 + wetness * 3.5) * contact + tiltX * pressure * .14, -22, 22);
    const desiredBendY = clamp(localY * 1.65 * contact + tiltY * pressure * .035, -7, 7);
    this.target = { pressure,
      bendX: this.reducedMotion ? desiredBendX * .35 : moved ? desiredBendX : this.painting ? this.target.bendX : 0,
      bendY: this.reducedMotion ? desiredBendY * .35 : moved ? desiredBendY : this.painting ? this.target.bendY : 0,
      angle: nominalAngle, wetness, fill, belly: clamp(state.bellySaturation ?? fill), load: clamp(state.load ?? this.load),
      pigmentLoad: clamp(state.pigmentLoad ?? fill), concentration: clamp(state.concentration ?? this.current.concentration),
      width: this.painting ? clamp((state.widthPx || 9) / scale, .7, 50) : 1,
      dryness: clamp(state.dryness ?? (1 - wetness) * .85 + (1 - fill) * .15),
      immersion: this.mode === 'dip' ? clamp(state.immersion) : 0, soak: clamp(state.soakProgress ?? fill),
      lift: clamp(state.lift ?? (this.painting ? 0 : 1)), scale };
    // Dry pigment stains hair; running out of liquid does not bleach the tuft.
    if (this.target.concentration > .001 && fill > .005) {
      this.stain = Math.max(this.stain, (1 - Math.exp(-9 * this.target.concentration)) * (.45 + fill * .55));
      this.stainFront = Math.max(this.stainFront, .2 + .73 * Math.sqrt(fill));
    }
    this.previousPointer = { x: state.clientX, y: state.clientY, time: now }; if (moved) this.lastInput = now;
    this.element.style.left = `${state.clientX}px`; this.element.style.top = `${state.clientY}px`;
    this.element.classList.toggle('touching', this.painting); this.element.classList.toggle('dipping', this.mode === 'dip');
    this.element.classList.add('visible'); this.element.dataset.mode = this.mode;
    this.element.dataset.saturation = fill.toFixed(3); this.element.dataset.tipWetness = wetness.toFixed(3); this.element.dataset.immersion = this.target.immersion.toFixed(3);
    document.body.classList.add('brush-in-hand'); this.canvas.style.cursor = 'none';
    if (!this.visible) { this.current = { ...this.target, bendX: 0, bendY: 0 }; this.dynamics = createBrushDynamics(); this.lastFrame = now; }
    this.visible = true; this.schedule();
  }
  schedule() { if (!this.frame && this.visible) this.frame = requestAnimationFrame(this._tick); }
  tick(now) {
    this.frame = 0; if (!this.visible) return;
    const elapsed = clamp(now - this.lastFrame, 1, 42); this.lastFrame = now;
    // A planted wet tip keeps its bend. Lifting releases the fibre memory.
    if (!this.painting && now - this.lastInput > 70) { this.target.bendX *= .78; this.target.bendY *= .78; }
    let unsettled = 0;
    for (const key of Object.keys(this.current)) {
      const response = key === 'pressure' || key === 'width' ? 18 : key === 'wetness' || key === 'fill' || key === 'belly' ? 85 : 33;
      const gain = this.reducedMotion ? 1 : 1 - Math.exp(-elapsed / response);
      this.current[key] = mix(this.current[key], this.target[key], gain); unsettled += Math.abs(this.current[key] - this.target[key]);
    }
    unsettled += advanceBrushDynamics(this.dynamics, { ...this.current, contact: this.painting }, elapsed / 1000);
    this.element.style.transform = `translate(${-TIP_X}px, ${-TIP_Y}px) rotate(${this.current.angle.toFixed(3)}deg) scale(${this.current.scale.toFixed(3)})`;
    const lift = this.mode === 'dip' ? mix(this.current.lift, .08, this.current.immersion) : this.current.lift;
    this.element.style.setProperty('--brush-shadow-x', `${mix(1.8, 5.5, lift).toFixed(2)}px`);
    this.element.style.setProperty('--brush-shadow-y', `${mix(2.6, 9, lift).toFixed(2)}px`);
    this.element.style.setProperty('--brush-shadow-blur', `${mix(.85, 3.7, lift).toFixed(2)}px`);
    this.draw(); if (unsettled > .018 || now - this.lastInput < 115) this.schedule();
  }
  draw() {
    if (!this.ready || !this.context || !this.texture) return;
    const ctx = this.context, hc = this.hairContext, s = this.current, d = this.dynamics;
    const kindScale = this.kind === 'fine' ? .72 : this.kind === 'flat' ? 1.16 : 1;
    const length = (this.kind === 'fine' ? 67 : this.kind === 'flat' ? 59 : 72) - s.pressure * 16;
    const rootRadius = 7.25, contact = this.painting ? s.width * .5 : .45 + (1 - s.wetness) * .25;
    const centre = t => { const p = brushCentre(t, length, d.x, d.y); return { x: TIP_X + p.x, y: TIP_Y + p.y }; };
    const root = centre(0), drySplit = smooth(.32, .97, s.dryness) * (1 - s.wetness * .75);
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0); ctx.clearRect(0, 0, WIDTH, HEIGHT);
    hc.setTransform(this.ratio, 0, 0, this.ratio, 0, 0); hc.clearRect(0, 0, WIDTH, HEIGHT);
    hc.globalCompositeOperation = 'source-over'; hc.imageSmoothingEnabled = true; hc.imageSmoothingQuality = 'high';
    const sourceScale = PHOTO_SCALE * PHOTO_HEIGHT / this.photo.naturalHeight, halfRoot = this.rows[0].width * sourceScale * .5;
    for (const row of this.rows) {
      const t = row.t, c = centre(t), press = this.painting ? smooth(.36, 1, t) ** 1.6 : 0;
      const naturalWidth = row.width * sourceScale * kindScale * (1 + s.pressure * .13 * Math.sin(Math.PI * t));
      const targetWidth = Math.max(.25, mix(naturalWidth, contact * 2, press)), height = length / ROWS + .75;
      // Wet hair remains one photographic slice. Only dry tips split into
      // persistent bundles, so no random holes appear in a freshly loaded tuft.
      const sections = drySplit > .09 && t > .54 ? 9 : 1;
      for (let j = 0; j < sections; j++) {
        const portion = 1 / sections, tuft = d.tufts[sections === 1 ? 4 : j];
        const split = sections === 1 ? 0 : tuft.x * smooth(.5, 1, t) * drySplit;
        const x = c.x - targetWidth * .5 + targetWidth * j * portion + split;
        hc.globalAlpha = this.mode === 'dip' && t > 1 - s.immersion * .3 ? .86 : 1;
        hc.drawImage(this.texture, row.left + row.width * j * portion, row.y, row.width * portion, row.height,
          x, c.y - height * .5, targetWidth * portion + .16, height);
      }
    }
    hc.globalAlpha = 1;
    const front = clamp(Math.max(this.stainFront, .15 + .78 * Math.sqrt(s.fill), s.immersion * .63 + s.soak * .3), .02, .96);
    const fresh = (1 - Math.exp(-9 * s.concentration)) * (.54 + s.wetness * .46);
    const darkness = clamp(Math.max(fresh, this.stain * .76), 0, .98);
    const tint = hc.createLinearGradient(root.x, root.y, TIP_X, TIP_Y);
    tint.addColorStop(0, `rgba(13,16,14,${darkness * .035})`);
    tint.addColorStop(clamp(1 - front - .08, .01, .88), `rgba(13,16,14,${darkness * .08})`);
    tint.addColorStop(clamp(1 - front + .14, .16, .96), `rgba(9,13,11,${darkness * .81})`);
    tint.addColorStop(1, `rgba(7,11,9,${Math.min(.96, darkness * .94 + s.wetness * .025)})`);
    hc.globalCompositeOperation = 'source-atop'; hc.fillStyle = tint; hc.fillRect(0, root.y - 3, WIDTH, length + 15);
    hc.globalCompositeOperation = 'source-over'; ctx.drawImage(this.hairLayer, 0, 0, WIDTH, HEIGHT);
    ctx.lineCap = 'round';
    const fibreGradients = Array.from({ length: 5 }, (_, shade) => {
      const variation = (shade - 2) * 10, g = ctx.createLinearGradient(root.x, root.y, TIP_X, TIP_Y);
      const upper = Math.round(145 + variation - darkness * s.belly * 63), lower = Math.round(91 + variation * .4 - darkness * 70);
      g.addColorStop(0, `rgb(${upper + 13},${upper + 9},${upper})`);
      const middle = Math.round(mix(upper, lower, .52)); g.addColorStop(.48, `rgb(${middle},${middle},${middle - 3})`);
      g.addColorStop(1, `rgb(${lower},${lower + 3},${lower + 1})`); return g;
    });
    for (const hair of this.hairs) {
      const tuft = d.tufts[hair.tuft], stray = hair.stray ? 1 : 0;
      const spread = (drySplit * (stray ? 3.7 : 1.2) + (1 - s.wetness) * .3) * hair.position;
      const start = { x: root.x + hair.root * Math.min(halfRoot, rootRadius), y: root.y + Math.abs(hair.root) * .65 };
      const end = { x: TIP_X + hair.tip * contact + spread + tuft.x * drySplit * .42,
        y: TIP_Y - (1 - hair.length) * length - stray * (1.7 + drySplit * 2.3) - tuft.y * drySplit };
      const p1 = centre(.3), p2 = centre(.77), fan = (9.3 + s.pressure * 1.8) * kindScale;
      ctx.strokeStyle = fibreGradients[hair.shade]; ctx.globalAlpha = stray ? .5 + drySplit * .2 : .17 + drySplit * .13;
      ctx.lineWidth = hair.thickness; ctx.beginPath(); ctx.moveTo(start.x, start.y - 1.1);
      ctx.bezierCurveTo(p1.x + hair.root * fan + hair.curl * .18, p1.y,
        p2.x + mix(hair.root * fan * .65, hair.tip * contact, s.pressure * .75) + tuft.x * .24 + hair.curl * drySplit,
        p2.y, end.x, end.y); ctx.stroke();
    }
    // Reflections follow a few wet bundles; never a luminous silhouette.
    if (s.wetness > .22 && darkness > .2) {
      ctx.lineWidth = .45; ctx.strokeStyle = '#c8c9b5';
      for (const offset of [-.33, -.12, .19]) {
        const p1 = centre(.42), p2 = centre(.68), p3 = centre(.84);
        ctx.globalAlpha = (.025 + s.wetness * .065) * (1 - Math.abs(offset));
        ctx.beginPath(); ctx.moveTo(p1.x + offset * 12, p1.y);
        ctx.quadraticCurveTo(p2.x + offset * 9, p2.y, p3.x + offset * contact * .7, p3.y); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    // Ferrule overlaps the hair roots exactly, including during compression.
    const photoScale = PHOTO_SCALE * PHOTO_HEIGHT / this.photo.naturalHeight, factor = this.photo.naturalHeight / PHOTO_HEIGHT;
    ctx.drawImage(this.photo, 0, 0, this.photo.naturalWidth, PHOTO_CUT * factor,
      root.x - this.photo.naturalWidth * (360 / 724) * photoScale, root.y - PHOTO_ROOT * factor * photoScale,
      this.photo.naturalWidth * photoScale, PHOTO_CUT * factor * photoScale);
  }
}
