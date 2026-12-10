import { createInkState, inkMetrics, addWaterToInk, grindInk, loadBrushFromInk, clamp, WATER_DROP } from './ink-state.js?v=1.3.0';
import { InkFluid } from './ink-fluid.js?v=1.3.0';

const W = 480;
const H = 400;
const TAU = Math.PI * 2;

function randomGenerator(seed) {
  return () => {
    seed |= 0;
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function outline(ctx, inset = 0, offsetY = 0) {
  ctx.beginPath();
  ctx.moveTo(139 + inset * 0.6, 38 + inset + offsetY);
  ctx.bezierCurveTo(176, 25 + inset + offsetY, 302, 27 + inset + offsetY, 334 - inset * 0.4, 39 + inset + offsetY);
  ctx.bezierCurveTo(355 - inset, 47 + inset + offsetY, 367 - inset, 63 + offsetY, 369 - inset, 91 + offsetY);
  ctx.lineTo(385 - inset, 315 - inset + offsetY);
  ctx.bezierCurveTo(389 - inset, 351 - inset + offsetY, 366, 370 - inset + offsetY, 320, 372 - inset + offsetY);
  ctx.bezierCurveTo(262, 378 - inset + offsetY, 175, 376 - inset + offsetY, 126 + inset, 368 - inset + offsetY);
  ctx.bezierCurveTo(97 + inset, 363 - inset + offsetY, 88 + inset, 347 - inset + offsetY, 91 + inset, 316 - inset + offsetY);
  ctx.lineTo(103 + inset, 90 + offsetY);
  ctx.bezierCurveTo(105 + inset, 62 + offsetY, 115 + inset, 46 + inset + offsetY, 139 + inset * 0.6, 38 + inset + offsetY);
  ctx.closePath();
}

function basin(ctx) {
  ctx.beginPath();
  ctx.moveTo(158, 80);
  ctx.bezierCurveTo(190, 66, 290, 68, 318, 82);
  ctx.bezierCurveTo(334, 90, 339, 103, 340, 125);
  ctx.lineTo(351, 300);
  ctx.bezierCurveTo(353, 324, 337, 338, 311, 341);
  ctx.bezierCurveTo(268, 345, 197, 346, 156, 338);
  ctx.bezierCurveTo(136, 334, 126, 323, 127, 303);
  ctx.lineTo(135, 124);
  ctx.bezierCurveTo(136, 101, 142, 89, 158, 80);
  ctx.closePath();
}

// Traced against the overhead 1374×1145 stone asset, in the 480×400 stage.
function photoBasin(ctx) {
  ctx.beginPath();
  ctx.moveTo(178, 30);
  ctx.bezierCurveTo(218, 22, 285, 24, 316, 40);
  ctx.bezierCurveTo(339, 52, 348, 72, 348, 97);
  ctx.lineTo(349, 353);
  ctx.bezierCurveTo(350, 369, 343, 377, 330, 378);
  ctx.lineTo(147, 377);
  ctx.bezierCurveTo(132, 376, 124, 369, 124, 354);
  ctx.lineTo(124, 97);
  ctx.bezierCurveTo(122, 69, 132, 46, 156, 36);
  ctx.bezierCurveTo(163, 33, 170, 31, 178, 30);
  ctx.closePath();
}

export class Inkstone {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.options = options;
    this.state = createInkState();
    this.ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * this.ratio;
    canvas.height = H * this.ratio;
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
    if (!canvas.hasAttribute('aria-label')) canvas.setAttribute('aria-label', '벼루. 물을 넣은 뒤 드래그하거나 방향키로 먹을 갈 수 있습니다. 붓 모드에서는 눌러 먹을 묻힙니다.');
    this.active = false;
    this.directGrinding = false;
    this.externalGrinding = false;
    this.contactWetness = 0;
    this.lastGrindingSpeed = 0;
    this.pointerId = null;
    this.point = { x: 239, y: 179 };
    this.target = { ...this.point };
    this.velocity = { x: 0, y: 0 };
    this.pressure = .7;
    this.angle = -0.12;
    this.fluid = new InkFluid();
    this.fluidCanvas = document.createElement('canvas');
    this.fluidCanvas.width = this.fluid.columns;
    this.fluidCanvas.height = this.fluid.rows;
    this.fluidContext = this.fluidCanvas.getContext('2d');
    this.fluidPixels = this.fluidContext.createImageData(this.fluid.columns, this.fluid.rows);
    this.drops = [];
    this.lastTick = 0;
    this.lastInput = 0;
    this.wakeUntil = 0;
    this.lastEmit = 0;
    this.waterAt = -10000;
    this.lastHint = -10000;
    this.frame = 0;
    this.keyboardPhase = 0;
    this.brushContact = null;
    this.brushPointer = null;
    this.keyboardBrush = false;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.material = this.makeMaterial();
    this.stoneImage = null;
    this.inkstickImage = null;
    this.handlers = {
      pointerdown: e => this.down(e),
      pointermove: e => this.move(e),
      pointerup: e => this.up(e),
      pointercancel: e => this.up(e),
      lostpointercapture: e => this.up(e),
      keydown: e => this.key(e),
      keyup: e => this.keyUp(e),
      blur: () => this.stop(),
    };
    for (const [type, handler] of Object.entries(this.handlers)) canvas.addEventListener(type, handler);
    this.visibilityHandler = () => {
      this.lastTick = 0;
      if (document.hidden) { this.stop(); if (this.frame) cancelAnimationFrame(this.frame); this.frame = 0; }
      else this.invalidate();
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
    this.draw(performance.now());
    this.emit();
  }

  setStoneImage(image) {
    const width = image?.naturalWidth || image?.width || 0;
    const height = image?.naturalHeight || image?.height || 0;
    if (image && (!width || !height || image.complete === false)) return false;
    this.stoneImage = image || null;
    this.stonePixels = null;
    if (image) {
      // Sampling this local material provides real background refraction under
      // the changing liquid surface. It is cached once, never read each frame.
      const source = document.createElement('canvas');
      source.width = W; source.height = H;
      const material = source.getContext('2d', { willReadFrequently: true });
      material.drawImage(image, 0, 0, W, H);
      try { this.stonePixels = material.getImageData(0, 0, W, H).data; } catch { /* A foreign texture can still use reflected light. */ }
    }
    this.point = this.constrain(this.point);
    this.invalidate();
    return true;
  }

  setInkstickImage(image) {
    const width = image?.naturalWidth || image?.width || 0;
    const height = image?.naturalHeight || image?.height || 0;
    if (image && (!width || !height || image.complete === false)) return false;
    this.inkstickImage = image || null;
    this.invalidate();
    return true;
  }

  wellCenter() { return this.stoneImage ? { x: 239, y: 81 } : { x: 238, y: 145 }; }
  grindCenter() { return this.stoneImage ? { x: 239, y: 179 } : { x: 238, y: 222 }; }
  getDipPoint() { this.flushDrops(); return this.fluid.wettestPoint(this.wellCenter()); }
  basinPath(ctx) { this.stoneImage ? photoBasin(ctx) : basin(ctx); }

  makeMaterial() {
    const texture = document.createElement('canvas');
    texture.width = W;
    texture.height = H;
    const ctx = texture.getContext('2d');
    const rng = randomGenerator(75619);
    const pixels = ctx.createImageData(W, H);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const shade = rng() > 0.52 ? 205 : 2;
      pixels.data[i] = shade;
      pixels.data[i + 1] = shade;
      pixels.data[i + 2] = shade - (shade > 50 ? 10 : 0);
      pixels.data[i + 3] = 5 + rng() * 20;
    }
    ctx.putImageData(pixels, 0, 0);
    for (let n = 0; n < 280; n++) {
      const x = 85 + rng() * 300;
      const y = 30 + rng() * 345;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(229,226,210,.11)' : 'rgba(0,0,0,.3)';
      ctx.beginPath();
      ctx.ellipse(x, y, 0.3 + rng() * 1.6, 0.3 + rng() * 1.1, rng() * TAU, 0, TAU);
      ctx.fill();
    }
    for (let n = 0; n < 32; n++) {
      ctx.strokeStyle = `rgba(218,222,209,${0.008 + rng() * 0.022})`;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.ellipse(237 + rng() * 10, 231 + rng() * 8, 24 + n * 2.6, 27 + n * 2.2, 0.13, 0.12, Math.PI * 1.85);
      ctx.stroke();
    }
    return texture;
  }

  getState() { return { ...inkMetrics(this.state), surface: this.fluid.totals() }; }
  emit() { this.options.onChange?.(this.getState()); }

  hint(message) {
    const now = performance.now();
    if (now - this.lastHint > 700) {
      this.lastHint = now;
      this.options.onHint?.(message);
    }
  }

  addWater(amount = WATER_DROP, point = null, { instant = false, impact = .2 } = {}) {
    if (this.state.water >= 0.999999) {
      this.hint('벼루에 물이 충분합니다. 이제 먹을 갈아 보세요.');
      return this.getState();
    }
    const before = this.state.water;
    this.state = addWaterToInk(this.state, amount);
    const accepted = this.state.water - before;
    if (accepted <= 0) return this.getState();
    this.waterAt = performance.now();
    const well = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? this.constrain(point) : this.grindCenter();
    if (instant) {
      // The hand-held dropper has already shown this drop's flight. Transfer
      // its material once, on impact, rather than launch a second animation.
      this.fluid.addWater(accepted, well.x, well.y);
      this.fluid.impulse(well.x, well.y, Math.sqrt(accepted) * (.07 + clamp(impact) * .29));
    } else {
      this.drops.push({ x: well.x, y: well.y, amount: accepted, time: this.waterAt, duration: this.reducedMotion ? 0 : 280 });
    }
    this.wakeUntil = this.waterAt + 9000;
    this.emit();
    this.invalidate();
    return this.getState();
  }

  setMode(mode) {
    this.stop();
    this.state.mode = mode === 'brush' ? 'brush' : 'grind';
    this.canvas.style.cursor = this.state.mode === 'brush' ? 'pointer' : 'grab';
    this.emit();
    this.invalidate();
  }

  dip({ duration = .25, maxWater = Infinity, point = null } = {}) {
    this.flushDrops();
    const contactPoint = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? this.constrain(point) : this.getDipPoint();
    const local = this.fluid.sample(contactPoint.x, contactPoint.y);
    const contact = clamp(local.depth / .012);
    const next = loadBrushFromInk(this.state, { duration, maxWater, contact });
    if (!next.ink) {
      if (maxWater > .000001) this.hint(this.state.water < .0002 ? '먼저 벼루에 물을 한 방울 넣어 주세요.' : local.depth < .0001 ? '먹이 고여 있는 곳에 붓끝을 담가 주세요.' : '먹을 조금 더 갈면 붓에 묻힐 수 있습니다.');
      return null;
    }
    this.fluid.removeFraction(next.state.water / Math.max(.000001, this.state.water));
    this.state = next.state;
    this.fluid.impulse(contactPoint.x, contactPoint.y + 3, Math.min(.1, duration * .2));
    this.wakeUntil = performance.now() + 3800;
    this.emit();
    this.options.onLoadInk?.(next.ink);
    this.invalidate();
    return next.ink;
  }

  setBrushContact({ active = false, point = null, pressure = .4 } = {}) {
    const next = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? this.constrain(point) : this.getDipPoint();
    const previous = this.brushContact;
    this.brushContact = active ? { ...next, pressure: clamp(pressure), time: performance.now() } : null;
    if (active && previous) {
      const dt = clamp((performance.now() - previous.time) / 1000, .008, .1);
      this.fluid.stir(next.x, next.y, (next.x - previous.x) / dt * .25, (next.y - previous.y) / dt * .25, pressure * .3, dt);
    } else if (active !== Boolean(previous)) this.fluid.impulse(next.x, next.y, active ? .08 : -.055);
    this.wakeUntil = performance.now() + 2800;
    this.invalidate();
  }

  brushEvent(phase, point, event = {}) {
    const rect = this.canvas.getBoundingClientRect();
    this.options.onBrushContact?.({ phase, point,
      clientX: Number.isFinite(event.clientX) ? event.clientX : rect.left + point.x / W * rect.width,
      clientY: Number.isFinite(event.clientY) ? event.clientY : rect.top + point.y / H * rect.height,
      pointerId: event.pointerId, pointerType: event.pointerType || 'keyboard' });
  }

  reset() {
    const mode = this.state.mode;
    this.stop();
    this.state = { ...createInkState(), mode };
    this.fluid.reset();
    this.drops = [];
    this.lastTick = 0;
    this.wakeUntil = 0;
    this.waterAt = -10000;
    this.emit();
    this.invalidate();
  }

  position(event) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * W / Math.max(1, rect.width),
      y: (event.clientY - rect.top) * H / Math.max(1, rect.height),
    };
  }

  inside(point) {
    if (!this.stoneImage) return point.x > 129 && point.x < 349 && point.y > 77 && point.y < 336;
    if (point.x < 127 || point.x > 346 || point.y < 39 || point.y > 373) return false;
    return point.y >= 95 || ((point.x - 239) / 108) ** 2 + ((point.y - 88) / 65) ** 2 < 1;
  }

  constrain(point) {
    if (!this.stoneImage) return { x: clamp(point.x, 144, 334), y: clamp(point.y, 98, 312) };
    const x = clamp(point.x, 140, 334);
    const top = 101 - 55 * Math.sqrt(Math.max(0, 1 - ((x - 239) / 107) ** 2));
    return { x, y: clamp(point.y, top, 359) };
  }

  down(event) {
    if (event.button !== 0 && event.button !== undefined) return;
    const point = this.position(event);
    if (!this.inside(point)) return;
    event.preventDefault();
    this.canvas.focus({ preventScroll: true });
    if (this.state.mode === 'brush') {
      this.brushPointer = event.pointerId;
      this.canvas.setPointerCapture?.(event.pointerId);
      if (this.options.onBrushContact) this.brushEvent('start', this.constrain(point), event);
      else this.dip({ point: this.constrain(point) });
      return;
    }
    this.beginGrinding(point, { pressure: event.pointerType === 'pen' ? clamp(event.pressure) : .7 });
    this.pointerId = event.pointerId;
    this.canvas.setPointerCapture?.(event.pointerId);
    this.canvas.style.cursor = 'grabbing';
  }

  beginGrinding(point, { pressure = .7, external = false } = {}) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !this.inside(point)) return false;
    this.stop();
    this.flushDrops();
    this.state.mode = 'grind';
    this.active = true;
    this.directGrinding = true;
    this.externalGrinding = external;
    this.target = this.constrain(point);
    // The end touches where it is placed. A dry bed must be wetted by actually
    // passing through water; it never borrows a distant reservoir's position.
    this.point = { ...this.target };
    this.pressure = clamp(pressure);
    this.velocity = { x: 0, y: 0 };
    this.fluid.pickUp(this.point.x, this.point.y);
    this.contactWetness = clamp(this.fluid.sample(this.point.x, this.point.y).wetness + this.fluid.carriedWater / (this.fluid.capacity * .003));
    this.lastMove = this.lastInput = performance.now();
    this.wakeUntil = this.lastInput + 9000;
    this.lastGrindingSpeed = 0;
    this.options.onGrinding?.({ speed: 0, pressure: this.pressure, wetness: this.contactWetness, active: true });
    this.emit();
    if (this.state.water < .008) this.hint('벼루에 물을 놓고, 젖은 곳에서 먹봉을 천천히 문질러 보세요.');
    this.invalidate();
    return true;
  }

  moveGrinding(point, pressure = .7, elapsed = 16) {
    if (!this.active || !this.directGrinding || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const now = performance.now();
    const next = this.constrain(point);
    const old = { ...this.point };
    this.target = { ...next };
    this.point = next;
    this.pressure = clamp(pressure);
    if (Math.hypot(next.x - old.x, next.y - old.y) < .025) return;
    this.lastInput = now;
    this.wakeUntil = now + 9000;
    this.applyGrindingSegment(old, next, clamp(elapsed / 1000, .004, .3), now);
    this.invalidate();
  }

  endGrinding() { if (this.active) this.stop(); }

  rub(point, pressure = 0.7, elapsed = 20) {
    if (this.directGrinding) { this.moveGrinding(point, pressure, elapsed); return; }
    this.target = this.constrain(point);
    this.pressure = clamp(pressure);
    this.lastInput = performance.now();
    this.wakeUntil = this.lastInput + 9000;
    this.invalidate();
  }

  move(event) {
    if (this.brushPointer === event.pointerId && this.state.mode === 'brush') {
      event.preventDefault();
      this.brushEvent('move', this.constrain(this.position(event)), event);
      return;
    }
    if (!this.active || event.pointerId !== this.pointerId) return;
    event.preventDefault();
    const now = performance.now();
    this.rub(this.position(event), event.pointerType === 'pen' ? clamp(event.pressure) : .7, Math.max(4, now - this.lastMove));
    this.lastMove = now;
  }

  up(event) {
    if (this.brushPointer === event.pointerId) {
      const pointer = this.brushPointer;
      this.brushPointer = null;
      if (this.canvas.hasPointerCapture?.(pointer)) this.canvas.releasePointerCapture(pointer);
      this.brushEvent('end', this.constrain(this.position(event)), event);
      return;
    }
    if (this.pointerId !== null && event.pointerId !== this.pointerId) return;
    this.stop();
  }

  stop() {
    const wasActive = this.active;
    const pointer = this.pointerId;
    this.active = false;
    this.directGrinding = false;
    this.externalGrinding = false;
    this.lastGrindingSpeed = 0;
    this.velocity = { x: 0, y: 0 };
    this.fluid.releaseTool(this.point.x, this.point.y);
    this.pointerId = null;
    if (this.brushPointer !== null) {
      const pointer = this.brushPointer;
      this.brushPointer = null;
      if (this.canvas.hasPointerCapture?.(pointer)) this.canvas.releasePointerCapture(pointer);
      this.options.onBrushContact?.({ phase: 'end', point: this.getDipPoint() });
    }
    if (this.keyboardBrush) { this.keyboardBrush = false; this.brushEvent('end', this.getDipPoint()); }
    if (pointer !== null && this.canvas.hasPointerCapture?.(pointer)) this.canvas.releasePointerCapture(pointer);
    this.canvas.style.cursor = this.state.mode === 'brush' ? 'pointer' : 'grab';
    if (wasActive) { this.options.onGrinding?.({ speed: 0, wetness: this.contactWetness, active: false }); this.emit(); }
    this.invalidate();
  }

  key(event) {
    if (![' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    if (this.state.mode === 'brush') {
      if (!event.repeat) {
        if (this.options.onBrushContact) {
          this.keyboardBrush = true;
          this.brushEvent('start', this.getDipPoint());
        } else this.dip();
      }
      return;
    }
    if (this.state.water < 0.008) { this.hint('먼저 물을 한 방울 넣어 주세요.'); return; }
    if (!this.active) {
      this.flushDrops(); this.point = this.getDipPoint(); this.keyboardCenter = { ...this.point }; this.fluid.pickUp(this.point.x, this.point.y);
      this.directGrinding = false; this.externalGrinding = false;
    }
    this.active = true;
    this.keyboardPhase += 0.48;
    this.rub({ x: this.keyboardCenter.x + Math.cos(this.keyboardPhase) * 27, y: this.keyboardCenter.y + Math.sin(this.keyboardPhase) * 18 }, 0.7, event.repeat ? 35 : 80);
  }

  keyUp(event) {
    if ([' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) this.stop();
  }

  flushDrops() {
    for (const drop of this.drops) this.fluid.addWater(drop.amount, drop.x, drop.y);
    this.drops = [];
  }

  advanceTool(dt, now) {
    if (!this.active) return;
    if (this.directGrinding) {
      // Pointer travel, rather than the display frame rate, does the work.
      // Stillness stops friction audio even when the stick remains in contact.
      if (this.lastGrindingSpeed && now - this.lastInput > 85) {
        this.lastGrindingSpeed = 0;
        this.options.onGrinding?.({ speed: 0, pressure: this.pressure, wetness: this.contactWetness, active: true });
      }
      return;
    }
    const material = inkMetrics(this.state);
    const dx = this.target.x - this.point.x, dy = this.target.y - this.point.y;
    const old = { ...this.point };
    const local = this.fluid.sample(old.x, old.y);
    const carried = this.fluid.carriedWater / (this.fluid.capacity * .003);
    const wetness = clamp(local.wetness + carried);
    const drag = 21 + material.resistance * 7 + (1 - wetness) * 8;
    const damping = Math.exp(-drag * dt);
    this.velocity.x = (this.velocity.x + dx * 880 * dt) * damping;
    this.velocity.y = (this.velocity.y + dy * 880 * dt) * damping;
    const next = this.constrain({ x: old.x + this.velocity.x * dt, y: old.y + this.velocity.y * dt });
    const distance = Math.hypot(next.x - old.x, next.y - old.y);
    this.point = next;
    if (distance < .025) return;
    this.applyGrindingSegment(old, next, dt, now);
  }

  applyGrindingSegment(from, to, dt, now) {
    const dx = to.x - from.x, dy = to.y - from.y;
    const distance = Math.hypot(dx, dy);
    if (distance < .025) return;
    const speed = distance / Math.max(.001, dt);
    this.velocity.x = dx / Math.max(.001, dt);
    this.velocity.y = dy / Math.max(.001, dt);
    // Sampling the path prevents a fast input event from carrying the end
    // straight over a puddle without picking it up, or staining a dry gap.
    const steps = Math.max(1, Math.ceil(distance / 2.7));
    const stepDistance = distance / steps;
    let wetness = 0;
    for (let i = 1; i <= steps; i++) {
      const x = from.x + dx * i / steps, y = from.y + dy * i / steps;
      this.fluid.wetContact(x, y, stepDistance);
      const local = this.fluid.sample(x, y);
      const carried = this.fluid.carriedWater / (this.fluid.capacity * .003);
      wetness = clamp(local.wetness + carried);
      const grit = .9 + Math.sin(x * .83 + y * .57) * Math.cos(x * .31 - y * .41) * .07;
      const before = this.state.pigment;
      this.state = grindInk(this.state, { distance: stepDistance, speed, pressure: this.pressure, contactWetness: wetness, friction: grit });
      this.fluid.addPigment(this.state.pigment - before, x, y, 5.5 + this.pressure * 3.7);
      this.fluid.stir(x, y, this.velocity.x, this.velocity.y, this.pressure, dt / steps);
    }
    this.contactWetness = wetness;
    this.lastGrindingSpeed = speed;
    const desiredAngle = -.12 + clamp(this.velocity.x / 1100, -.09, .09) + clamp(this.velocity.y / 1400, -.045, .045);
    this.angle += (desiredAngle - this.angle) * (1 - Math.exp(-dt * 12));
    if (now - this.lastEmit > 65) { this.emit(); this.lastEmit = now; }
    this.options.onGrinding?.({ speed: Math.min(1500, speed), pressure: this.pressure, resistance: inkMetrics(this.state).resistance, wetness, active: true });
  }

  invalidate() {
    if (this.frame || this.destroyed || document.hidden) return;
    this.frame = requestAnimationFrame(now => {
      this.frame = 0;
      const dt = this.lastTick ? Math.min(.04, (now - this.lastTick) / 1000) : 1 / 60;
      this.lastTick = now;
      for (let i = this.drops.length - 1; i >= 0; i--) {
        const drop = this.drops[i];
        if (now - drop.time >= drop.duration) { this.fluid.addWater(drop.amount, drop.x, drop.y); this.drops.splice(i, 1); }
      }
      this.advanceTool(dt, now);
      this.fluid.step(dt);
      this.draw(now);
      const toolMoving = this.active && Math.hypot(this.target.x - this.point.x, this.target.y - this.point.y) > .1;
      const moving = toolMoving || this.drops.length || (this.active && now - this.lastInput < 120) || (now < this.wakeUntil && this.fluid.activity > .0003);
      if (moving) this.invalidate();
      else this.lastTick = 0;
    });
  }

  draw(now) {
    const ctx = this.ctx;
    const state = this.getState();
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (this.stoneImage) {
      ctx.drawImage(this.stoneImage, 0, 0, W, H);
    } else {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.65)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = '#121414';
    outline(ctx, 0, 4);
    ctx.fill();
    ctx.restore();

    // A visible cut-stone sidewall gives the slab weight and height.
    const side = ctx.createLinearGradient(0, 305, 0, 388);
    side.addColorStop(0, '#414441');
    side.addColorStop(0.54, '#262a29');
    side.addColorStop(1, '#0a0e0e');
    ctx.fillStyle = side;
    outline(ctx, 0, 6);
    ctx.fill();
    ctx.save();
    outline(ctx);
    ctx.clip();
    const surface = ctx.createLinearGradient(97, 37, 369, 367);
    surface.addColorStop(0, '#65665f');
    surface.addColorStop(0.2, '#3c403c');
    surface.addColorStop(0.66, '#252c29');
    surface.addColorStop(1, '#353a35');
    ctx.fillStyle = surface;
    ctx.fillRect(80, 20, 320, 365);
    ctx.drawImage(this.material, 0, 0);
    ctx.restore();
    outline(ctx, 1);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(208,211,190,.24)';
    ctx.stroke();
    outline(ctx, 6);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(8,12,10,.53)';
    ctx.stroke();
    outline(ctx, 11);
    ctx.strokeStyle = 'rgba(189,194,171,.11)';
    ctx.stroke();

    ctx.save();
    basin(ctx);
    ctx.fillStyle = '#131b19';
    ctx.shadowColor = 'rgba(0,0,0,.9)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = -3;
    ctx.fill();
    ctx.restore();
    ctx.save();
    basin(ctx);
    ctx.clip();
    const recess = ctx.createLinearGradient(160, 85, 288, 338);
    recess.addColorStop(0, '#141c1c');
    recess.addColorStop(0.38, '#222c29');
    recess.addColorStop(0.76, '#313831');
    recess.addColorStop(1, '#242b27');
    ctx.fillStyle = recess;
    ctx.fillRect(122, 65, 235, 282);
    ctx.globalAlpha = 0.6;
    ctx.drawImage(this.material, 0, 0);
    ctx.globalAlpha = 1;

    // The upper reservoir is deeply hollowed; the lower rubbing bed stays shallow.
    const well = ctx.createRadialGradient(235, 134, 10, 238, 147, 94);
    well.addColorStop(0, '#101615');
    well.addColorStop(0.64, '#18211d');
    well.addColorStop(1, '#313c32');
    ctx.fillStyle = well;
    ctx.beginPath();
    ctx.ellipse(238, 143, 94, 59, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.restore();
    basin(ctx);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(2,8,6,.9)';
    ctx.stroke();
    ctx.save();
    ctx.translate(0, 1.7);
    basin(ctx);
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = 'rgba(168,183,158,.19)';
    ctx.stroke();
    ctx.restore();

    // Understated recessed maker mark, rather than interface text on the object.
    ctx.font = '16px serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(5,11,8,.65)';
    ctx.fillText('먹', 238, 362);
    ctx.fillStyle = 'rgba(176,184,156,.16)';
    ctx.fillText('먹', 238, 361);
    }

    // The material asset is the dry body; the liquid is computed separately.
    ctx.save();
    this.basinPath(ctx);
    ctx.clip();
    if (state.water > 0) this.drawWater(ctx, state, now);
    ctx.restore();

    if (state.mode === 'grind') {
      if (this.active && !this.externalGrinding) this.drawStick(ctx, this.point.x, this.point.y, this.angle, true);
      else if (!this.stoneImage) this.drawStick(ctx, 356, 139, -0.3, false);
    } else {
      if (!this.stoneImage) this.drawStick(ctx, 387, 319, 0.06, false);
    }

    for (const drop of this.drops) {
      if (!drop.duration) continue;
      const progress = clamp((now - drop.time) / drop.duration);
      const x = drop.x - 57 * (1 - progress);
      const y = drop.y - 100 * (1 - progress * progress);
      const size = 1.8 + Math.sqrt(drop.amount) * 3.4;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-.24);
      const bead = ctx.createRadialGradient(-size * .35, -size * .55, .2, 0, 0, size * 2.3);
      bead.addColorStop(0, 'rgba(238,241,221,.94)');
      bead.addColorStop(.3, 'rgba(166,188,184,.66)');
      bead.addColorStop(.7, 'rgba(72,100,101,.4)');
      bead.addColorStop(1, 'rgba(15,38,39,.16)');
      ctx.fillStyle = bead;
      ctx.beginPath();
      ctx.ellipse(0, 0, size, size * (1.5 + progress * .7), 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  drawWater(ctx, state, now) {
    const fluid = this.fluid, { columns: nx, rows: ny, h, p, bed, mask, wet } = fluid;
    const pixels = this.fluidPixels.data, photo = this.stonePixels;
    const cellX = fluid.bounds.width / nx, cellY = fluid.bounds.height / ny;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const n = j * nx + i, k = n * 4, depth = h[n], soot = p[n];
      if (!mask[n] || depth < .000001 && wet[n] < .01 && soot < .00001) { pixels[k + 3] = 0; continue; }
      const coverage = clamp(depth / .008);
      const residue = 1 - Math.exp(-soot * 29);
      const surface = bed[n] + depth;
      const left = i > 0 && mask[n - 1] ? bed[n - 1] + h[n - 1] : surface;
      const right = i + 1 < nx && mask[n + 1] ? bed[n + 1] + h[n + 1] : surface;
      const up = j > 0 && mask[n - nx] ? bed[n - nx] + h[n - nx] : surface;
      const down = j + 1 < ny && mask[n + nx] ? bed[n + nx] + h[n + nx] : surface;
      // Surface normals use a restrained slope scale: steep single-cell water
      // edges must not turn the whole puddle into a white metallic bead.
      const sx = (left - right) * 3.5, sy = (up - down) * 3.5;
      const length = Math.sqrt(sx * sx + sy * sy + 1), normalX = sx / length, normalY = sy / length, normalZ = 1 / length;
      const worldX = fluid.bounds.x + (i + .5) * cellX, worldY = fluid.bounds.y + (j + .5) * cellY;
      const refractX = clamp(Math.round(worldX + normalX * (3 + depth * 7)), 0, W - 1);
      const refractY = clamp(Math.round(worldY + normalY * (3 + depth * 7)), 0, H - 1);
      const at = (refractY * W + refractX) * 4;
      const transmission = Math.exp(-depth * .55 - soot * 36);
      const underR = photo ? photo[at] : 40, underG = photo ? photo[at + 1] : 44, underB = photo ? photo[at + 2] : 42;
      // Ink is an absorbing liquid. Only a small part catches a window edge;
      // the mass of the surface stays dark, with stone still visible in clear
      // water. The reflection follows the simulated normals, never a loop.
      const ex = i / nx + normalX * .47, ey = j / ny + normalY * .39;
      const window = Math.exp(-(((ex - .26) / .22) ** 4) - (((ey - .10) / .009) ** 2));
      const sky = Math.exp(-(((ex - .24) / .43) ** 2) - (((ey - .18) / .31) ** 2));
      const specular = Math.pow(Math.max(0, normalX * -.14 + normalY * -.22 + normalZ * .9656), 130);
      const fresnel = .012 + .17 * Math.pow(1 - normalZ, 4);
      const reflected = coverage * clamp(fresnel + window * .31 + sky * .018 + specular * .075, 0, .43);
      const alpha = clamp(Math.max(coverage, residue * .9, wet[n] * .09));
      const darkR = 3 + underR * transmission * .79, darkG = 3 + underG * transmission * .79, darkB = 2 + underB * transmission * .77;
      pixels[k] = darkR * (1 - reflected) + 220 * reflected;
      pixels[k + 1] = darkG * (1 - reflected) + 218 * reflected;
      pixels[k + 2] = darkB * (1 - reflected) + 206 * reflected;
      pixels[k + 3] = alpha * 255;
    }
    this.fluidContext.putImageData(this.fluidPixels, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.fluidCanvas, fluid.bounds.x, fluid.bounds.y, fluid.bounds.width, fluid.bounds.height);
    this.drawMeniscus(ctx);
  }

  drawMeniscus(ctx) {
    const f = this.fluid, nx = f.columns, ny = f.rows, h = f.h;
    const dx = f.bounds.width / nx, dy = f.bounds.height / ny;
    const threshold = .0035;
    const dark = new Path2D(), light = new Path2D();
    // Marching the actual wet/dry boundary gives every puddle its own contact
    // edge. Nothing expands as a pre-drawn circle or loops after settling.
    for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const a = j * nx + i;
      if (!f.mask[a]) continue;
      const v0 = h[a], v1 = h[a + 1], v2 = h[a + nx + 1], v3 = h[a + nx];
      const high = Math.max(v0, v1, v2, v3), low = Math.min(v0, v1, v2, v3);
      if (high < threshold || low >= threshold) continue;
      const values = [v0, v1, v2, v3];
      const corners = [[i + .5, j + .5], [i + 1.5, j + .5], [i + 1.5, j + 1.5], [i + .5, j + 1.5]];
      const cuts = [];
      for (let edge = 0; edge < 4; edge++) {
        const next = (edge + 1) % 4;
        if ((values[edge] >= threshold) === (values[next] >= threshold)) continue;
        const t = (threshold - values[edge]) / (values[next] - values[edge]);
        cuts.push({ x: f.bounds.x + (corners[edge][0] + (corners[next][0] - corners[edge][0]) * t) * dx, y: f.bounds.y + (corners[edge][1] + (corners[next][1] - corners[edge][1]) * t) * dy });
      }
      for (let n = 0; n + 1 < cuts.length; n += 2) {
        dark.moveTo(cuts[n].x, cuts[n].y); dark.lineTo(cuts[n + 1].x, cuts[n + 1].y);
        const faceLight = h[a + 1] - h[a - 1] + (h[a + nx] - h[a - nx]) * 1.2;
        if (faceLight > .0004) { light.moveTo(cuts[n].x, cuts[n].y); light.lineTo(cuts[n + 1].x, cuts[n + 1].y); }
      }
    }
    ctx.strokeStyle = 'rgba(4,7,5,.24)'; ctx.lineWidth = .5; ctx.stroke(dark);
    ctx.strokeStyle = 'rgba(207,206,187,.14)'; ctx.lineWidth = .45; ctx.stroke(light);
  }

  drawStick(ctx, x, y, angle, pressed) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    if (pressed) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,.58)';
      ctx.shadowColor = 'rgba(0,0,0,.4)';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.ellipse(1.2, 2.0, 13.5, 3.2, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    if (this.inkstickImage) {
      // Use the exact object on the desk. Crop transparent padding at draw time,
      // then turn its long axis upright; the contacting end stays at the pointer.
      const iw = this.inkstickImage.naturalWidth || this.inkstickImage.width;
      const ih = this.inkstickImage.naturalHeight || this.inkstickImage.height;
      const sx = iw * 32 / 2172;
      const sy = ih * 181 / 724;
      const sw = iw * 2128 / 2172;
      const sh = ih * 379 / 724;
      // Perspective shortens an upright stick while leaving its contacting
      // face wide. The earlier long, thin image looked laid flat on the stone.
      const length = 89 - (pressed ? this.pressure * 3 : 0);
      const width = 24.5;
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,.18)';
      ctx.shadowColor = 'rgba(0,0,0,.23)';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(-10, 1); ctx.lineTo(15, 3); ctx.lineTo(30, -length * .65); ctx.lineTo(7, -length * .73); ctx.closePath(); ctx.fill();
      ctx.restore();
      // Narrow side face and the cut end anchor the photographic front face.
      ctx.fillStyle = '#121310';
      ctx.beginPath();
      ctx.moveTo(width / 2, 0); ctx.lineTo(width / 2 + 4, -4);
      ctx.lineTo(width / 2 + 4, -length - 3); ctx.lineTo(width / 2, -length); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#42413b';
      ctx.beginPath();
      ctx.moveTo(-width / 2, -length); ctx.lineTo(-width / 2 + 3, -length - 4);
      ctx.lineTo(width / 2 + 4, -length - 3); ctx.lineTo(width / 2, -length); ctx.closePath(); ctx.fill();
      ctx.rotate(-Math.PI / 2);
      ctx.shadowColor = 'rgba(0,0,0,.24)';
      ctx.shadowBlur = pressed ? 3 : 5;
      ctx.shadowOffsetX = 2;
      ctx.shadowOffsetY = 2;
      ctx.drawImage(this.inkstickImage, sx, sy, sw, sh, -1.5, -width / 2, length, width);
      ctx.shadowColor = 'transparent';
      const wetEnd = ctx.createLinearGradient(-1, 0, 13, 0);
      wetEnd.addColorStop(0, 'rgba(0,0,0,.65)'); wetEnd.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = wetEnd;
      ctx.fillRect(-1, -width / 2 + .5, 14, width - 1);
      ctx.strokeStyle = 'rgba(174,174,151,.2)'; ctx.lineWidth = .45;
      ctx.beginPath(); ctx.moveTo(.5, -width / 2 + 2); ctx.lineTo(.2, width / 2 - 2); ctx.stroke();
      ctx.restore();
      return;
    }
    const bodyPath = () => {
      ctx.beginPath();
      ctx.moveTo(-9.8, -105.5);
      ctx.lineTo(9.9, -105.8);
      ctx.lineTo(11.1, -103.2);
      ctx.lineTo(11.6, -73);
      ctx.lineTo(11.1, -39);
      ctx.lineTo(11.4, -1.2);
      ctx.quadraticCurveTo(10.6, 2.7, 8.7, 3.3);
      ctx.lineTo(-8.8, 3.9);
      ctx.quadraticCurveTo(-11.3, 2.2, -11.4, -0.2);
      ctx.lineTo(-11.1, -46);
      ctx.lineTo(-11.7, -80);
      ctx.lineTo(-11, -103.9);
      ctx.closePath();
    };
    ctx.shadowColor = 'rgba(0,0,0,.44)';
    ctx.shadowBlur = pressed ? 5 : 8;
    ctx.shadowOffsetX = pressed ? 5 : 3;
    ctx.shadowOffsetY = pressed ? 4 : 3;
    const body = ctx.createLinearGradient(-12, 0, 14, 0);
    body.addColorStop(0, '#121310');
    body.addColorStop(0.12, '#45443b');
    body.addColorStop(0.22, '#272922');
    body.addColorStop(0.52, '#1e211c');
    body.addColorStop(0.83, '#141912');
    body.addColorStop(1, '#0a0e09');
    ctx.fillStyle = body;
    bodyPath();
    ctx.fill();
    ctx.shadowColor = 'transparent';

    // Faint fine-grain scatter remains fixed on the inkstick as it moves.
    ctx.save();
    bodyPath();
    ctx.clip();
    ctx.globalAlpha = 0.7;
    ctx.drawImage(this.material, 136, 94, 115, 280, -11.5, -106, 23, 110);
    const sheen = ctx.createLinearGradient(-10, -101, 10, -10);
    sheen.addColorStop(0, 'rgba(174,173,149,.045)');
    sheen.addColorStop(0.55, 'rgba(174,173,149,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,.12)');
    ctx.fillStyle = sheen;
    ctx.fillRect(-12, -106, 25, 111);
    ctx.restore();

    // Slightly chipped, thin bevels replace a uniform outlined block.
    ctx.fillStyle = '#414239';
    ctx.beginPath();
    ctx.moveTo(-11, -103.9);
    ctx.lineTo(-8.6, -108.4);
    ctx.lineTo(10.6, -108.1);
    ctx.lineTo(13.2, -104.3);
    ctx.lineTo(11.1, -103.2);
    ctx.lineTo(9.9, -105.8);
    ctx.lineTo(-9.8, -105.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#10140e';
    ctx.beginPath();
    ctx.moveTo(11.1, -103.2);
    ctx.lineTo(13.2, -104.3);
    ctx.lineTo(13.6, -4.1);
    ctx.lineTo(11.4, -1.2);
    ctx.lineTo(11.1, -39);
    ctx.lineTo(11.6, -73);
    ctx.closePath();
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(14,15,11,.8)';
    ctx.font = '16px "Noto Serif KR", "Batang", serif';
    ctx.fillText('먹', 0.3, -65);
    ctx.fillStyle = 'rgba(166,142,86,.66)';
    ctx.fillText('먹', 0, -65.5);
    ctx.fillStyle = 'rgba(137,76,55,.24)';
    ctx.fillRect(-2.8, -34, 5.6, 6.4);
    ctx.strokeStyle = 'rgba(192,183,146,.18)';
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.moveTo(-9.5, -101);
    ctx.lineTo(-9.8, -84);
    ctx.moveTo(-9.2, -78);
    ctx.lineTo(-9.1, -40);
    ctx.moveTo(-9.2, -35);
    ctx.lineTo(-9.4, -11);
    ctx.stroke();
    ctx.fillStyle = pressed ? '#030704' : '#242a21';
    ctx.beginPath();
    ctx.ellipse(0.1, 2.6, 10.7, 2.1, -0.04, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = pressed ? 'rgba(102,125,102,.16)' : 'rgba(178,177,151,.1)';
    ctx.lineWidth = 0.55;
    ctx.stroke();
    ctx.restore();
  }

  destroy() {
    this.destroyed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    for (const [type, handler] of Object.entries(this.handlers)) this.canvas.removeEventListener(type, handler);
    this.options.onGrinding?.({ speed: 0, active: false });
    this.drops = [];
    this.fluid.reset();
    document.removeEventListener('visibilitychange', this.visibilityHandler);
  }
}
