import { createInkState, inkMetrics, addWaterToInk, grindInk, loadBrushFromInk, clamp } from './ink-state.js';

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
    this.pointerId = null;
    this.point = { x: 260, y: 235 };
    this.angle = -0.32;
    this.ripples = [];
    this.trails = [];
    this.waterAt = -10000;
    this.lastHint = -10000;
    this.frame = 0;
    this.keyboardPhase = 0;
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
    this.draw(performance.now());
    this.emit();
  }

  setStoneImage(image) {
    const width = image?.naturalWidth || image?.width || 0;
    const height = image?.naturalHeight || image?.height || 0;
    if (image && (!width || !height || image.complete === false)) return false;
    this.stoneImage = image || null;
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

  getState() { return inkMetrics(this.state); }
  emit() { this.options.onChange?.(this.getState()); }

  hint(message) {
    const now = performance.now();
    if (now - this.lastHint > 700) {
      this.lastHint = now;
      this.options.onHint?.(message);
    }
  }

  addWater() {
    if (this.state.water >= 0.99) {
      this.hint('벼루에 물이 충분합니다. 이제 먹을 갈아 보세요.');
      return this.getState();
    }
    this.state = addWaterToInk(this.state);
    this.waterAt = performance.now();
    const well = this.wellCenter();
    this.ripple(well.x, well.y, 1.2);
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

  dip() {
    const next = loadBrushFromInk(this.state);
    if (!next.ink) {
      this.hint(this.state.water < 0.008 ? '먼저 벼루에 물을 한 방울 넣어 주세요.' : '먹을 조금 더 갈면 붓에 묻힐 수 있습니다.');
      return null;
    }
    this.state = next.state;
    const well = this.wellCenter();
    this.ripple(well.x, well.y + 6, 1.4);
    this.emit();
    this.options.onLoadInk?.(next.ink);
    this.invalidate();
    return next.ink;
  }

  reset() {
    const mode = this.state.mode;
    this.stop();
    this.state = { ...createInkState(), mode };
    this.trails = [];
    this.ripples = [];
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
    if (this.state.mode === 'brush') { this.dip(); return; }
    if (this.state.water < 0.008) {
      this.hint('연적에서 물을 한 방울 떨어뜨린 뒤 먹을 갈아 주세요.');
      return;
    }
    this.active = true;
    this.pointerId = event.pointerId;
    this.point = this.constrain(point);
    this.lastMove = performance.now();
    this.canvas.setPointerCapture?.(event.pointerId);
    this.canvas.style.cursor = 'grabbing';
    this.options.onGrinding?.({ speed: 0, active: true });
    this.invalidate();
  }

  rub(point, pressure = 0.7, elapsed = 20) {
    const next = this.constrain(point);
    const dx = next.x - this.point.x;
    const dy = next.y - this.point.y;
    const distance = Math.hypot(dx, dy);
    const speed = distance / Math.max(4, elapsed) * 1000;
    if (distance > 0.15) {
      const old = { ...this.point };
      this.state = grindInk(this.state, { distance, speed, pressure });
      this.angle = -0.32 + Math.sin(Math.atan2(dy, dx)) * 0.16;
      const now = performance.now();
      this.trails.push({ from: old, to: next, time: now, width: 5 + pressure * 7 });
      if (this.trails.length > 100) this.trails.splice(0, this.trails.length - 100);
      if (now - (this.lastRipple || 0) > 100) {
        this.ripple(next.x, next.y, 0.35);
        this.lastRipple = now;
      }
      this.point = next;
      this.emit();
      this.options.onGrinding?.({ speed: Math.min(1500, speed), active: true });
    }
    this.invalidate();
  }

  move(event) {
    if (!this.active || event.pointerId !== this.pointerId) return;
    event.preventDefault();
    const events = event.getCoalescedEvents?.() || [];
    const all = events.length ? events : [event];
    const now = performance.now();
    const interval = Math.max(4, now - this.lastMove) / all.length;
    for (const point of all) this.rub(this.position(point), point.pointerType === 'pen' ? clamp(point.pressure, 0.1, 1) : 0.7, interval);
    this.lastMove = now;
  }

  up(event) {
    if (this.pointerId !== null && event.pointerId !== this.pointerId) return;
    this.stop();
  }

  stop() {
    const wasActive = this.active;
    const pointer = this.pointerId;
    this.active = false;
    this.pointerId = null;
    if (pointer !== null && this.canvas.hasPointerCapture?.(pointer)) this.canvas.releasePointerCapture(pointer);
    this.canvas.style.cursor = this.state.mode === 'brush' ? 'pointer' : 'grab';
    if (wasActive) this.options.onGrinding?.({ speed: 0, active: false });
    this.invalidate();
  }

  key(event) {
    if (![' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    if (this.state.mode === 'brush') { if (!event.repeat) this.dip(); return; }
    if (this.state.water < 0.008) { this.hint('먼저 물을 한 방울 넣어 주세요.'); return; }
    this.active = true;
    this.keyboardPhase += 0.48;
    this.rub({ x: 238 + Math.cos(this.keyboardPhase) * 61, y: 223 + Math.sin(this.keyboardPhase) * 61 }, 0.7, event.repeat ? 35 : 80);
  }

  keyUp(event) {
    if ([' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) this.stop();
  }

  ripple(x, y, strength) {
    if (!this.reducedMotion) this.ripples.push({ x, y, strength, time: performance.now() });
    if (this.ripples.length > 16) this.ripples.shift();
  }

  invalidate() {
    if (this.frame || this.destroyed) return;
    this.frame = requestAnimationFrame(now => {
      this.frame = 0;
      this.draw(now);
      const moving = this.active || this.ripples.length || this.trails.length || now - this.waterAt < 650;
      if (moving && !this.reducedMotion) this.invalidate();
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

    // The photo is the complete dry body. Only material and movement are added.
    ctx.save();
    this.basinPath(ctx);
    ctx.clip();
    if (state.water > 0) this.drawWater(ctx, state, now);
    ctx.restore();

    if (state.mode === 'grind') {
      if (this.active) this.drawStick(ctx, this.point.x, this.point.y, this.angle, true);
      else if (!this.stoneImage) this.drawStick(ctx, 356, 139, -0.3, false);
    } else {
      if (!this.stoneImage) this.drawStick(ctx, 387, 319, 0.06, false);
    }

    const dropAge = now - this.waterAt;
    if (dropAge >= 0 && dropAge < 340 && !this.reducedMotion) {
      const progress = dropAge / 340;
      const well = this.wellCenter();
      const startY = Math.max(0, well.y - 96);
      const y = startY + (well.y - startY) * progress * progress;
      ctx.save();
      ctx.shadowColor = 'rgba(188,210,210,.18)';
      ctx.shadowBlur = 9;
      ctx.fillStyle = 'rgba(198,217,211,.75)';
      ctx.beginPath();
      ctx.ellipse(well.x, y, 2.5, 5.5 - progress * 2, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    if (this.reducedMotion) {
      this.ripples = [];
      this.trails = [];
    }
  }

  drawWater(ctx, state, now) {
    const depth = Math.sqrt(state.water);
    const density = state.concentration;
    const photo = !!this.stoneImage;
    const well = this.wellCenter();
    const alpha = photo ? 0.035 + density * (0.24 + depth * 0.23) : 0.38 + depth * 0.45;
    const wash = ctx.createRadialGradient(238, photo ? 164 : 181, 16, 239, 218, photo ? 162 : 137);
    wash.addColorStop(0, `rgba(${Math.round(27 - density * 23)},${Math.round(43 - density * 35)},${Math.round(40 - density * 33)},${alpha})`);
    wash.addColorStop(0.7, `rgba(3,8,6,${(photo ? 0.025 + density * 0.31 : 0.14 + density * 0.6) * depth})`);
    wash.addColorStop(1, 'rgba(3,9,8,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(122, photo ? 29 : 72, 232, photo ? 351 : 274);

    const pool = ctx.createLinearGradient(0, well.y - 46, 0, well.y + 49);
    const a = Math.round(39 * (1 - density) + 3);
    const poolAlpha = photo ? 0.075 + depth * 0.1 + density * 0.74 : 0.96;
    pool.addColorStop(0, `rgba(${a + 1},${a + 8},${a + 6},${poolAlpha * 0.82})`);
    pool.addColorStop(0.46, `rgba(${a},${a + 5},${a + 4},${poolAlpha})`);
    pool.addColorStop(1, `rgba(${a + 4},${a + 8},${a + 6},${poolAlpha * 0.9})`);
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.ellipse(well.x, well.y, (photo ? 82 : 72) + depth * 19, (photo ? 35 : 38) + depth * 12, 0, 0, TAU);
    ctx.fill();
    if (photo) {
      // The same broad upper-left light as the photographed stone, reflected in
      // liquid rather than outlined around it. The pool boundary clips the sheen.
      ctx.save();
      ctx.clip();
      ctx.translate(well.x - 31, well.y - 16);
      ctx.rotate(-0.18);
      ctx.scale(1, 0.34);
      const reflection = ctx.createRadialGradient(-5, -2, 0, 0, 0, 70);
      const shine = (0.085 + depth * 0.035) * (0.85 + density * 0.15);
      reflection.addColorStop(0, `rgba(183,192,176,${shine})`);
      reflection.addColorStop(0.38, `rgba(170,182,168,${shine * 0.5})`);
      reflection.addColorStop(1, 'rgba(170,182,168,0)');
      ctx.fillStyle = reflection;
      ctx.fillRect(-72, -72, 144, 144);
      ctx.restore();
    }
    ctx.strokeStyle = `rgba(149,167,158,${photo ? 0.035 + depth * 0.06 : 0.09 + (1 - density) * 0.08})`;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(well.x - 2, well.y - 1.5, (photo ? 80 : 69) + depth * 19, (photo ? 34 : 37) + depth * 12, 0, Math.PI * 1.06, Math.PI * 1.62);
    ctx.strokeStyle = `rgba(210,220,209,${photo ? 0.035 + depth * 0.075 : 0.1 + depth * 0.12})`;
    ctx.lineWidth = photo ? 0.65 : 1.1;
    ctx.stroke();

    ctx.save();
    ctx.lineCap = 'round';
    this.trails = this.trails.filter(trail => now - trail.time < 1800);
    for (const trail of this.trails) {
      const fade = 1 - (now - trail.time) / 1800;
      ctx.strokeStyle = `rgba(1,3,2,${fade * (0.09 + density * 0.13)})`;
      ctx.lineWidth = trail.width;
      ctx.beginPath();
      ctx.moveTo(trail.from.x, trail.from.y);
      ctx.lineTo(trail.to.x, trail.to.y);
      ctx.stroke();
      ctx.strokeStyle = `rgba(155,179,161,${fade * 0.055})`;
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    this.ripples = this.ripples.filter(ripple => now - ripple.time < 1400);
    for (const ripple of this.ripples) {
      const age = (now - ripple.time) / 1400;
      ctx.strokeStyle = `rgba(187,207,196,${(1 - age) * 0.13 * ripple.strength})`;
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.ellipse(ripple.x, ripple.y, 5 + age * 52, 2.5 + age * 29, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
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
      ctx.ellipse(2.5, 3.5, 15, 4.2, 0, 0, TAU);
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
      const length = 126;
      const width = length * sh / sw;
      ctx.rotate(-Math.PI / 2);
      ctx.shadowColor = 'rgba(0,0,0,.24)';
      ctx.shadowBlur = pressed ? 3 : 5;
      ctx.shadowOffsetX = 2;
      ctx.shadowOffsetY = 2;
      ctx.drawImage(this.inkstickImage, sx, sy, sw, sh, -2, -width / 2, length, width);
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
    this.ripples = [];
    this.trails = [];
  }
}
