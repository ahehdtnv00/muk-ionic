// The bamboo and ferrule retain their photographic material. Each hair below
// the ferrule is drawn separately so the working tip can bend and open.
const WIDTH = 160;
const HEIGHT = 360;
const TIP_X = 80;
const TIP_Y = 340;
const PHOTO_SCALE = .133;
const PHOTO_CUT = 1628 / 2172;
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
const mix = (a, b, t) => a + (b - a) * t;
const rgb = (a, b, t, variation = 0) => `rgb(${a.map((v, i) => Math.round(clamp(mix(v, b[i], t) + variation, 0, 255))).join(' ')})`;

function randomSequence() {
  let seed = 761824;
  return () => {
    seed |= 0;
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export class BrushCursor {
  constructor(canvas) {
    this.canvas = canvas;
    this.kind = 'round';
    this.load = 0;
    this.visible = false;
    this.ready = false;
    this.frame = 0;
    this.previousPointer = null;
    this.lastInput = 0;
    this.lastFrame = 0;
    this.ratio = Math.min(2.5, window.devicePixelRatio || 1);
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.target = { pressure: .035, bendX: 0, bendY: 0, angle: 24, wetness: 0, load: 0, pigmentLoad: 0, concentration: .65, width: 1.1, dryness: 1 };
    this.current = { ...this.target };
    this.painting = false;
    this.element = document.createElement('div');
    this.element.className = 'brush-cursor';
    this.element.setAttribute('aria-hidden', 'true');
    this.surface = document.createElement('canvas');
    this.surface.width = Math.round(WIDTH * this.ratio);
    this.surface.height = Math.round(HEIGHT * this.ratio);
    this.surface.style.width = `${WIDTH}px`;
    this.surface.style.height = `${HEIGHT}px`;
    this.element.append(this.surface);
    document.body.append(this.element);
    this.context = this.surface.getContext('2d');

    const random = randomSequence();
    // Nine tufts, each with a slightly different length and curl. A few outer
    // hairs are deliberately shorter and stray beyond the regular silhouette.
    this.hairs = Array.from({ length: 117 }, (_, index) => {
      const tuft = index % 9;
      const position = (tuft - 4) / 4;
      return {
        tuft,
        position,
        root: clamp(position * .86 + (random() - .5) * .23, -1, 1),
        end: clamp(position * .94 + (random() - .5) * .2, -1.15, 1.15),
        thickness: .21 + random() * .32,
        variation: (random() - .5) * 34,
        curl: (random() - .5) * 2.4,
        length: .973 + random() * .027,
        stray: Math.abs(position) > .7 && random() < .21,
        phase: random() * Math.PI * 2,
      };
    }).sort((a, b) => Math.abs(b.root) - Math.abs(a.root));

    this.photo = new Image();
    this.photo.onload = () => {
      this.ready = true;
      this.draw();
    };
    this.photo.src = './assets/brush.webp';
    this._tick = now => this.tick(now);
    this._visibility = () => { if (document.hidden) this.hide(); };
    this._blur = () => this.hide();
    document.addEventListener('visibilitychange', this._visibility);
    window.addEventListener('blur', this._blur);
  }

  setLoad(value) {
    this.load = clamp(value);
    this.target.load = this.load;
    if (this.visible) this.schedule();
  }

  setKind(value) {
    this.kind = ['round', 'fine', 'flat'].includes(value) ? value : 'round';
    if (this.visible) this.schedule();
  }

  hide() {
    this.visible = false;
    this.element.classList.remove('visible', 'touching');
    document.body.classList.remove('brush-in-hand');
    this.canvas.style.cursor = '';
    this.previousPointer = null;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  destroy() {
    this.hide();
    document.removeEventListener('visibilitychange', this._visibility);
    window.removeEventListener('blur', this._blur);
    this.element.remove();
  }

  update(state) {
    if (!state.visible || !this.ready || document.querySelector('dialog[open]')) {
      this.hide();
      return;
    }
    const now = performance.now();
    const previous = this.previousPointer;
    const elapsed = previous ? clamp(now - previous.time, 8, 120) : 16;
    const vx = previous ? clamp((state.clientX - previous.x) / elapsed, -4, 4) : 0;
    const vy = previous ? clamp((state.clientY - previous.y) / elapsed, -4, 4) : 0;
    const moved = !previous || Math.hypot(state.clientX - previous.x, state.clientY - previous.y) > .15;
    const angle = this.current.angle * Math.PI / 180;
    const localX = vx * Math.cos(angle) + vy * Math.sin(angle);
    const localY = -vx * Math.sin(angle) + vy * Math.cos(angle);
    const wetness = clamp(state.wetness ?? Math.sqrt(this.load) * .7);
    const pressure = state.isPainting ? clamp(state.pressure ?? .5, .025, 1) : .035;
    this.target = {
      pressure,
      bendX: this.reducedMotion ? 0 : clamp(localX * (2.9 + wetness * 2.5) * (state.isPainting ? 1 : .35), -11, 11),
      bendY: this.reducedMotion ? 0 : clamp(localY * 1.35, -3, 3),
      angle: 24 + (state.isPainting ? Math.sin(state.angle || 0) * 6.5 : 0),
      wetness,
      load: clamp(state.load ?? this.load),
      pigmentLoad: clamp(state.pigmentLoad ?? state.load ?? this.load),
      concentration: clamp(state.concentration ?? .65),
      width: state.isPainting ? clamp(state.widthPx || 9, 1.1, 37) : 1.1,
      dryness: clamp(state.dryness ?? (1 - this.load) * .7 + (1 - wetness) * .3),
    };
    this.painting = !!state.isPainting;
    this.previousPointer = { x: state.clientX, y: state.clientY, time: now };
    if (moved) this.lastInput = now;
    // The contact point moves immediately; only the flexible body lags.
    this.element.style.left = `${state.clientX}px`;
    this.element.style.top = `${state.clientY}px`;
    this.element.classList.toggle('touching', this.painting);
    this.element.classList.add('visible');
    document.body.classList.add('brush-in-hand');
    this.canvas.style.cursor = 'none';
    if (!this.visible) {
      this.current = { ...this.target, bendX: 0, bendY: 0 };
      this.lastFrame = now;
    }
    this.visible = true;
    this.schedule();
  }

  schedule() {
    if (!this.frame && this.visible) this.frame = requestAnimationFrame(this._tick);
  }

  tick(now) {
    this.frame = 0;
    if (!this.visible) return;
    const elapsed = clamp(now - this.lastFrame, 1, 40);
    this.lastFrame = now;
    if (now - this.lastInput > 60) {
      this.target.bendX *= .7;
      this.target.bendY *= .7;
    }
    const tension = this.reducedMotion ? 1 : 1 - Math.exp(-elapsed / (23 + this.target.wetness * 15));
    let unsettled = 0;
    for (const key of Object.keys(this.current)) {
      this.current[key] = mix(this.current[key], this.target[key], tension);
      unsettled += Math.abs(this.current[key] - this.target[key]);
    }
    this.element.style.transform = `translate(${-TIP_X}px, ${-TIP_Y}px) rotate(${this.current.angle.toFixed(3)}deg)`;
    this.draw();
    if (unsettled > .008 || now - this.lastInput < 110) this.schedule();
  }

  draw() {
    if (!this.ready || !this.context) return;
    const ctx = this.context;
    const state = this.current;
    const kindScale = this.kind === 'fine' ? .73 : this.kind === 'flat' ? 1.19 : 1;
    const rootRadius = 7.25;
    const length = (this.kind === 'fine' ? 76 : this.kind === 'flat' ? 62 : 73) - state.pressure * 12;
    const rootX = TIP_X + state.bendX;
    const rootY = TIP_Y - length + state.bendY;
    const contact = this.painting ? state.width * .5 : .55;
    const fan = rootRadius * (1.38 + state.pressure * .49) * kindScale;
    const dryness = state.dryness;
    const pigment = clamp(state.concentration * (.36 + Math.sqrt(state.pigmentLoad) * .64));
    const moistureDarkening = state.wetness * .1;
    const photoWidth = this.photo.naturalWidth;
    const photoHeight = this.photo.naturalHeight;
    const photoScale = PHOTO_SCALE * 2172 / photoHeight;
    const cutHeight = photoHeight * PHOTO_CUT;
    const photoRoot = photoHeight * (1622 / 2172);
    const photoCenter = photoWidth * (360 / 724);
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.lineCap = 'round';

    const body = ctx.createLinearGradient(rootX, rootY, TIP_X, TIP_Y);
    body.addColorStop(0, rgb([183, 173, 151], [140, 131, 111], moistureDarkening));
    body.addColorStop(.31, rgb([164, 152, 128], [83, 80, 65], pigment * .4 + moistureDarkening));
    body.addColorStop(.67, rgb([123, 114, 94], [27, 31, 27], pigment * .95));
    body.addColorStop(1, rgb([103, 95, 78], [12, 17, 14], pigment));
    ctx.globalAlpha = .73 - dryness * .13;
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(rootX - rootRadius, rootY - 1);
    ctx.bezierCurveTo(rootX - fan, rootY + length * .25, TIP_X - contact - fan * .32, TIP_Y - length * .28, TIP_X - contact, TIP_Y - .4);
    ctx.quadraticCurveTo(TIP_X, TIP_Y + .7, TIP_X + contact, TIP_Y - .4);
    ctx.bezierCurveTo(TIP_X + contact + fan * .32, TIP_Y - length * .28, rootX + fan, rootY + length * .25, rootX + rootRadius, rootY - 1);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;

    for (const hair of this.hairs) {
      const stray = hair.stray ? 1 : 0;
      const separation = dryness * (.32 + stray * 1.8);
      const originX = rootX + hair.root * rootRadius;
      const originY = rootY + Math.abs(hair.root) * .45;
      const endX = TIP_X + hair.end * contact + Math.sign(hair.root) * separation;
      const endY = TIP_Y - (1 - hair.length) * length - stray * (2.2 + dryness * 2.8) + (this.painting ? Math.sin(hair.phase) * .55 : 0);
      const curl = hair.curl * (.2 + dryness * .42) + stray * hair.root * 2;
      const c1x = originX + hair.root * fan * .54 + state.bendX * .05 + curl;
      const c1y = originY + length * .28;
      const c2x = mix(originX, endX, .65) + hair.root * fan * .33 + curl * .45 - state.bendX * .13;
      const c2y = endY - length * (.21 + stray * .05);
      const gradient = ctx.createLinearGradient(originX, originY, endX, endY);
      gradient.addColorStop(0, rgb([201, 192, 173], [151, 145, 126], moistureDarkening, hair.variation));
      gradient.addColorStop(.30, rgb([179, 168, 144], [107, 103, 85], pigment * .32 + moistureDarkening, hair.variation * .8));
      gradient.addColorStop(.63, rgb([139, 127, 103], [37, 43, 36], pigment * .93, hair.variation * .35));
      gradient.addColorStop(1, rgb([112, 101, 81], [14, 20, 16], pigment, hair.variation * .2));
      ctx.strokeStyle = gradient;
      ctx.globalAlpha = stray ? .58 + dryness * .3 : .73 + state.wetness * .18;
      ctx.lineWidth = hair.thickness * (stray ? .82 : 1);
      ctx.beginPath();
      ctx.moveTo(originX, originY - .9);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, endX, endY);
      ctx.stroke();
    }

    // A few very restrained wet glints follow individual bundles, rather than
    // a glossy outline around the complete brush.
    if (state.wetness > .44 && state.load > .1) {
      ctx.globalAlpha = .09 * state.wetness;
      ctx.strokeStyle = '#d0cbb8';
      ctx.lineWidth = .42;
      for (const offset of [-.42, -.18]) {
        ctx.beginPath();
        ctx.moveTo(rootX + rootRadius * offset, rootY + length * .44);
        ctx.quadraticCurveTo(rootX + rootRadius * offset * 1.3, rootY + length * .63, TIP_X + contact * offset, TIP_Y - length * .17);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    // Drawing the ferrule last conceals the roots of the individual hairs.
    ctx.drawImage(this.photo, 0, 0, photoWidth, cutHeight,
      rootX - photoCenter * photoScale,
      rootY - photoRoot * photoScale,
      photoWidth * photoScale,
      cutHeight * photoScale);
  }
}
