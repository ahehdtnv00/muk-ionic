import { clamp, randomFromSeed, mousePressure, brushResponse, angleToward, resampleSegment, mapCanvasPoint, smoothNoise1D, inkOpacity } from './ink-math.js?v=1.2.0';
import { createPaperEdge, drawPaperMask, shadePaperEdge, paperContains } from './paper-edge.js?v=1.2.0';
import { createBrushMaterial, brushMaterialMetrics, loadBrushMaterial, remainingBrushWater, advanceBrushMaterial, depositBrushMaterial, resizeBrushMaterial } from './brush-material.js?v=1.2.0';

const W = 1600;
const H = 1000;
const TAU = Math.PI * 2;
const INK = '20,24,22';
const layer = () => {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  return c;
};

/** A small, deterministic bristle model. Paper, ink and wet fringe stay separate. */
export class InkPainter {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = options;
    this.canvas.width = W; this.canvas.height = H;
    this.canvas.style.touchAction = 'none';
    this.canvas.setAttribute('aria-label', '한지. 벼루에서 먹을 묻힌 뒤 붓으로 그리세요.');
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.paper = layer(); this.paperMask = layer();
    this.base = layer(); this.ink = layer(); this.live = layer(); this.wet = layer();
    this.paperKind = 'hanji'; this.kind = 'round'; this.size = 32;
    this.paperTexture = null; this.textureRevision = 0;
    this.material = createBrushMaterial({ kind: this.kind, size: this.size });
    this._syncMaterial();
    this.lastMoistureAt = performance.now();
    this.dryTimer = 0; this.motionSpeed = 0; this.canvasRotation = 0;
    this.cursorInside = false; this.lastCursorEvent = null; this.exhaustedNotified = false;
    this.enabled = true; this.painting = false; this.destroyed = false;
    this.history = []; this.future = []; this.baseCount = 0;
    this.active = null; this.drying = null; this.pointer = null;
    this.frame = 0; this.lastFrame = 0; this.lastStateLoad = 0;
    this._makePaper();
    this._down = this._down.bind(this); this._move = this._move.bind(this);
    this._up = this._up.bind(this); this._tick = this._tick.bind(this);
    this._lost = () => { if (this.painting) this._finish(); };
    this._leave = () => { this.cursorInside = false; this.options.onCursor?.({ visible: false }); };
    this._visibility = () => { if (document.hidden) { this._finish(); this._settle(); } };
    canvas.addEventListener('pointerdown', this._down);
    canvas.addEventListener('pointermove', this._move);
    canvas.addEventListener('pointerup', this._up);
    canvas.addEventListener('pointercancel', this._up);
    canvas.addEventListener('lostpointercapture', this._lost);
    canvas.addEventListener('pointerleave', this._leave);
    document.addEventListener('visibilitychange', this._visibility);
    this._render(); this._emit();
  }

  getState() {
    let strokeCount = this.baseCount;
    for (const command of this.history) {
      if (command.type === 'clear') strokeCount = 0;
      else if (command.type === 'stroke') strokeCount++;
    }
    const material = brushMaterialMetrics(this.material);
    return { load: this._effectiveLoad(), pigmentLoad: material.pigmentLoad, wetness: this.wetness,
      concentration: this.concentration, isDry: this._isDry(), strokeCount,
      fill: material.fill, saturation: material.fill, tipWetness: material.tipWetness,
      bellySaturation: material.bellySaturation, tipSaturation: material.tipSaturation,
      reservoirWater: material.water, reservoirPigment: material.pigment,
      capacity: material.capacity, liquidVolume: material.liquidVolume,
      canUndo: this.history.length > 0, canRedo: this.future.length > 0, isPainting: this.painting };
  }

  setEnabled(value) {
    if (!value) { this._finish(); this.cursorInside = false; this.options.onCursor?.({ visible: false }); }
    this.enabled = Boolean(value);
  }
  setBrush(kind, size = this.size) {
    this._finish();
    this.kind = ['round', 'fine', 'flat'].includes(kind) ? kind : 'round';
    this.size = clamp(Number(size), 8, 70);
    this.material = resizeBrushMaterial(this.material, this.kind, this.size);
    this._syncMaterial(); this._emit();
  }
  setCanvasRotation(degrees = 0) {
    this._finish(); this.canvasRotation = clamp(Number(degrees), -45, 45);
  }
  getLoadCapacity(concentration = this.concentration) {
    this._evaporate();
    return remainingBrushWater(this.material, concentration);
  }
  loadInk(ink = {}) {
    this._finish(); this._evaporate();
    const result = loadBrushMaterial(this.material, ink);
    this.material = result.material;
    this._syncMaterial();
    this.lastMoistureAt = performance.now();
    this.exhaustedNotified = false; this._emit(); this._armDrying();
    return { acceptedWater: result.acceptedWater, acceptedPigment: result.acceptedPigment,
      rejectedWater: result.rejectedWater, rejectedPigment: result.rejectedPigment,
      ...this.getState() };
  }
  setPaper(kind) {
    this._finish(); this._settle();
    this.paperKind = kind === 'smooth' ? 'smooth' : 'hanji';
    this._makePaper(); this._render();
  }
  async setPaperTexture(source) {
    const revision = ++this.textureRevision;
    if (!source) {
      this.paperTexture = null; this._makePaper(); this._render(); return true;
    }
    try {
      let texture = source;
      if (typeof source === 'string') {
        texture = new Image(); texture.crossOrigin = 'anonymous'; texture.decoding = 'async'; texture.src = source;
      }
      if (typeof texture.decode === 'function') await texture.decode();
      else if ('complete' in texture && !texture.complete) {
        await new Promise((resolve, reject) => {
          texture.addEventListener('load', resolve, { once: true });
          texture.addEventListener('error', reject, { once: true });
        });
      }
      const width = texture.naturalWidth || texture.width, height = texture.naturalHeight || texture.height;
      if (!(width > 0 && height > 0)) return false;
      // Reject unsafe cross-origin sources before they can taint the artwork/export canvas.
      const check = document.createElement('canvas'); check.width = 1; check.height = 1;
      const checkCtx = check.getContext('2d'); checkCtx.drawImage(texture, 0, 0, 1, 1); checkCtx.getImageData(0, 0, 1, 1);
      if (this.destroyed || revision !== this.textureRevision) return false;
      this.paperTexture = texture; this._makePaper(); this._render(); return true;
    } catch {
      return false; // Retain the already rendered procedural paper if an asset cannot load.
    }
  }
  clear() {
    this._finish(); this._settle();
    this._push({ type: 'clear' });
    for (const c of [this.ink, this.live, this.wet]) c.getContext('2d').clearRect(0, 0, W, H);
    this._render(); this._emit();
  }
  undo() {
    this._finish(); this._settle();
    if (!this.history.length) return false;
    this.future.push(this.history.pop()); this._rebuild(); this._emit(); return true;
  }
  redo() {
    this._finish(); this._settle();
    if (!this.future.length) return false;
    this.history.push(this.future.pop()); this._rebuild(); this._emit(); return true;
  }
  addSeal(text = '먹') {
    this._finish(); this._settle();
    const value = String(text).replace(/\s+/g, '').slice(0, 8) || '먹';
    const c = { type: 'seal', text: value, seed: 301, x: W - 150, y: H - 155 };
    this._push(c); this._drawSeal(this.ink.getContext('2d'), c); this._render(); this._emit();
  }
  async exportBlob() {
    this._finish(); this._settle(); this._render();
    return new Promise((resolve, reject) => this.canvas.toBlob(b => b ? resolve(b) : reject(new Error('이미지를 저장하지 못했습니다.')), 'image/png'));
  }
  destroy() {
    this._finish(); this.destroyed = true; cancelAnimationFrame(this.frame);
    clearTimeout(this.dryTimer); this.lastCursorEvent = null;
    this.canvas.removeEventListener('pointerdown', this._down);
    this.canvas.removeEventListener('pointermove', this._move);
    this.canvas.removeEventListener('pointerup', this._up);
    this.canvas.removeEventListener('pointercancel', this._up);
    this.canvas.removeEventListener('lostpointercapture', this._lost);
    this.canvas.removeEventListener('pointerleave', this._leave);
    this.options.onCursor?.({ visible: false });
    document.removeEventListener('visibilitychange', this._visibility);
  }

  _syncMaterial() {
    const m = brushMaterialMetrics(this.material);
    this.load = m.load; this.wetness = m.wetness; this.tipWetness = m.tipWetness;
    this.concentration = m.tipConcentration; this.pigmentLoad = m.pigmentLoad;
    return m;
  }
  _effectiveLoad() { return brushMaterialMetrics(this.material).load; }
  _isDry() { return brushMaterialMetrics(this.material).isDry; }
  _takeInk(distance, width, pressure, seconds = 0, speed = 0) {
    const result = depositBrushMaterial(this.material, { distance, width, pressure, seconds, speed,
      absorption: this.paperKind === 'smooth' ? .77 : 1 });
    this.material = result.material; this._syncMaterial(); return result;
  }
  _emit() { this.lastStateLoad = this._effectiveLoad(); this.options.onState?.(this.getState()); }
  _schedule() { if (!this.frame && !this.destroyed) this.frame = requestAnimationFrame(this._tick); }
  _evaporate(now = performance.now()) {
    const seconds = clamp((now - this.lastMoistureAt) / 1000, 0, 3600);
    this.material = advanceBrushMaterial(this.material, seconds, { capillary: !this.painting });
    this._syncMaterial();
    this.lastMoistureAt = now;
  }
  _armDrying() {
    clearTimeout(this.dryTimer);
    if (this.destroyed || this._isDry()) return;
    this.dryTimer = setTimeout(() => {
      this._evaporate(); this._emit();
      if (this.cursorInside && this.lastCursorEvent) this._cursor(this.lastCursorEvent);
      this._armDrying();
    }, 1000);
  }
  _localPoint(event) {
    const point = mapCanvasPoint({ clientX: event.clientX, clientY: event.clientY,
      rect: this.canvas.getBoundingClientRect(), width: this.canvas.clientWidth,
      height: this.canvas.clientHeight, rotation: this.canvasRotation });
    point.inside = point.inside && paperContains(this.paperEdge, point.x, point.y);
    return point;
  }
  _cursor(event) {
    if (!this.options.onCursor) return;
    this.lastCursorEvent = { clientX: event.clientX, clientY: event.clientY, pointerType: event.pointerType,
      tiltX: event.tiltX || 0, tiltY: event.tiltY || 0 };
    const local = this._localPoint(event);
    const point = this.active?.points.at(-1);
    const response = brushResponse({ size: this.size, kind: this.kind, pressure: point?.pressure ?? .55,
      speed: point?.speed ?? 0, load: this.load, wetness: this.wetness, tipWetness: this.tipWetness,
      concentration: this.concentration });
    const material = brushMaterialMetrics(this.material);
    const width = point?.width ?? response.width;
    this.cursorInside = this.enabled && event.pointerType !== 'touch' && local.inside;
    this.options.onCursor({
      visible: this.cursorInside, x: local.x, y: local.y,
      clientX: event.clientX, clientY: event.clientY,
      width, widthPx: width * local.scale,
      angle: (point?.angle ?? -.55) + this.canvasRotation * Math.PI / 180,
      loaded: !this._isDry(), isPainting: this.painting,
      pressure: response.pressure, wetness: this.wetness, load: this._effectiveLoad(),
      pigmentLoad: material.pigmentLoad, concentration: this.concentration, speed: point?.speed ?? 0,
      fill: material.fill, saturation: material.fill, tipWetness: material.tipWetness,
      bellySaturation: material.bellySaturation, soakProgress: material.fill,
      tiltX: event.tiltX || 0, tiltY: event.tiltY || 0,
      dryness: response.dryness, flow: material.flow, opacity: response.opacity
    });
  }
  _point(event) {
    const local = this._localPoint(event);
    return { x: clamp(local.x, -100, W + 100), y: clamp(local.y, -100, H + 100),
      time: event.timeStamp || performance.now(),
      pressure: event.pointerType === 'pen' ? clamp(event.pressure, .025, 1) : null,
      tilt: event.pointerType === 'pen' && Math.hypot(event.tiltX || 0, event.tiltY || 0) > 5
        ? Math.atan2(event.tiltY || 0, event.tiltX || 0) : null };
  }
  _down(event) {
    if (!this.enabled || event.button > 0 || this.painting) return;
    if (!this._localPoint(event).inside) return;
    event.preventDefault();
    this._evaporate();
    if (this._isDry() || this.concentration <= .002) { this._emit(); this.options.onNeedInk?.(); return; }
    this._settle();
    this.pointer = event.pointerId;
    try { this.canvas.setPointerCapture(event.pointerId); } catch {}
    this.painting = true; this.lastRaw = this._point(event);
    this.motionSpeed = 0; this.exhaustedNotified = false;
    this.lastMovement = performance.now(); this.lastPool = this.lastMovement; this.poolCount = 0;
    const seed = (Date.now() + Math.floor(this.lastRaw.x * 17 + this.lastRaw.y * 31)) >>> 0;
    this.active = { type: 'stroke', points: [], seed, kind: this.kind, size: this.size,
      concentration: this.concentration, wetness: this.wetness, paper: this.paperKind,
      inkOpacity: inkOpacity(this.concentration),
      fibers: this._fibers(seed, this.kind), start: performance.now(), bleed: [] };
    const pressure = this.lastRaw.pressure ?? .64;
    const response = brushResponse({ ...this, pressure, speed: 0 });
    const p = { ...this.lastRaw, ...response, angle: this.lastRaw.tilt ?? -.55, seed: 0, time: 0, speed: 0, distance: 0 };
    this.active.points.push(p);
    this._deposit(this.live.getContext('2d'), p, this.active, .65);
    this._takeInk(response.width * .22, response.width, pressure);
    this._addBleed(this.active, p);
    this._cursor(event);
    this._emit(); this._schedule();
  }
  _move(event) {
    if (!this.painting || event.pointerId !== this.pointer) { this._cursor(event); return; }
    event.preventDefault();
    const events = event.getCoalescedEvents?.() || [];
    for (const e of events.length ? events : [event]) this._advance(this._point(e));
    this._cursor(event);
    this._schedule();
  }
  _advance(raw) {
    if (!this.active) return;
    this._evaporate();
    if (this._isDry()) {
      if (!this.exhaustedNotified) { this.exhaustedNotified = true; this._emit(); this.options.onNeedInk?.(); }
      return;
    }
    const from = this.lastRaw;
    const distance = Math.hypot(raw.x - from.x, raw.y - from.y);
    if (distance < .18) return;
    const dt = Math.max(5, raw.time - from.time);
    const measuredSpeed = clamp(distance / dt, 0, 6);
    const speed = this.motionSpeed + (measuredSpeed - this.motionSpeed) * (1 - Math.exp(-Math.min(dt, 80) / 65));
    this.motionSpeed = speed;
    let previous = this.active.points[this.active.points.length - 1];
    const pressure = raw.pressure ?? mousePressure(speed);
    const targetAngle = raw.tilt ?? Math.atan2(raw.y - from.y, raw.x - from.x);
    const samples = resampleSegment(from, raw, 2.1, 180);
    const ctx = this.live.getContext('2d');
    for (const sample of samples) {
      const stepDistance = Math.hypot(sample.x - previous.x, sample.y - previous.y);
      const compliance = 1 - Math.exp(-stepDistance / 13);
      this.material = advanceBrushMaterial(this.material, dt / 1000 / samples.length,
        { contact: true, pressure, evaporate: false });
      this._syncMaterial();
      const response = brushResponse({ size: this.size, kind: this.kind, pressure: previous.pressure + (pressure - previous.pressure) * compliance,
        speed, load: this.load, wetness: this.wetness, tipWetness: this.tipWetness, concentration: this.concentration });
      response.width = previous.width + (response.width - previous.width) * compliance;
      const deposited = this._takeInk(stepDistance, response.width, response.pressure, 0, speed);
      response.opacity *= Math.sqrt(deposited.served);
      const p = { x: sample.x, y: sample.y, ...response, angle: angleToward(previous.angle, targetAngle, .26),
        seed: this.active.points.length, time: performance.now() - this.active.start, speed,
        distance: (previous.distance || 0) + stepDistance };
      this._segment(ctx, previous, p, this.active);
      this.active.points.push(p);
      if (p.seed % 3 === 0) this._addBleed(this.active, p);
      previous = p;
    }
    this.lastRaw = raw; this.lastMovement = performance.now(); this.poolCount = 0;
    this.options.onActivity?.({ speed, pressure, wetness: this.wetness });
    if (Math.abs(this._effectiveLoad() - this.lastStateLoad) > .012) this._emit();
  }
  _up(event) {
    if (!this.painting || event.pointerId !== this.pointer) return;
    if (event.type === 'pointerup') { this._advance(this._point(event)); this._lift(); }
    this._finish();
    this._cursor(event);
  }
  _lift() {
    const command = this.active;
    if (!command || command.points.length < 3 || performance.now() - this.lastMovement > 150) return;
    const start = command.points.at(-1), before = command.points.at(-2);
    const dx = start.x - before.x, dy = start.y - before.y, distance = Math.hypot(dx, dy);
    if (distance < .01) return;
    const length = Math.min(8, start.width * .22);
    let previous = start;
    for (let i = 1; i <= 4; i++) {
      const t = i / 4;
      const p = { ...start, x: start.x + dx / distance * length * t, y: start.y + dy / distance * length * t,
        width: start.width * (1 - t * .92), pressure: Math.max(.025, start.pressure * (1 - t)),
        opacity: start.opacity * (1 - t * .68), seed: command.points.length };
      this._segment(this.live.getContext('2d'), previous, p, command); command.points.push(p);
      this._takeInk(length / 4, p.width, p.pressure); previous = p;
    }
  }
  _finish() {
    if (!this.painting || !this.active) return;
    const c = this.active;
    this.painting = false;
    try { if (this.canvas.hasPointerCapture(this.pointer)) this.canvas.releasePointerCapture(this.pointer); } catch {}
    this.pointer = null;
    this._compositeStroke(this.ink.getContext('2d'), this.live, c);
    this.live.getContext('2d').clearRect(0, 0, W, H);
    this._push(c); this.drying = { command: c, time: performance.now() }; this.active = null;
    this.options.onActivity?.({ speed: 0, pressure: 0, wetness: this.wetness });
    this._emit(); this._schedule();
  }
  _push(command) {
    this.future.length = 0;
    this.history.push(command);
    if (this.history.length > 12) {
      const old = this.history.shift(); this._drawCommand(this.base.getContext('2d'), old);
      if (old.type === 'stroke') this.baseCount++;
      else if (old.type === 'clear') this.baseCount = 0;
    }
  }
  _tick(now) {
    this.frame = 0;
    if (this.destroyed) return;
    if (now - this.lastFrame < 25) { this._schedule(); return; }
    this.lastFrame = now;
    if (this.painting && this.active && !this._isDry() && now - this.lastMovement > 130 && now - this.lastPool > 140 && this.poolCount < 9) {
      const last = this.active.points[this.active.points.length - 1];
      this._evaporate(now);
      this.material = advanceBrushMaterial(this.material, (now - this.lastPool) / 1000,
        { contact: true, pressure: last.pressure, evaporate: false });
      this._syncMaterial();
      const pigment = brushResponse({ concentration: this.concentration, load: this.load,
        wetness: this.wetness, tipWetness: this.tipWetness }).opacity;
      const p = { ...last, width: last.width * 1.012, opacity: pigment * .13,
        seed: this.active.points.length, pool: true, time: now - this.active.start };
      this.active.points.push(p); this._deposit(this.live.getContext('2d'), p, this.active, 1);
      this._addBleed(this.active, p);
      this._takeInk(.8, p.width, p.pressure);
      this.poolCount++; this.lastPool = now;
    }
    const wetCtx = this.wet.getContext('2d');
    wetCtx.clearRect(0, 0, W, H);
    if (this.active) this._drawBleed(wetCtx, this.active, .35 + .65 * clamp((now - this.active.start) / 1700));
    if (this.drying) {
      const growth = clamp((now - this.drying.time) / 1600);
      this._drawBleed(wetCtx, this.drying.command, .65 + .35 * growth);
      if (growth >= 1) this._settle(false);
    }
    this._render();
    if ((this.painting && !this._isDry()) || this.drying) this._schedule();
  }
  _settle(render = true) {
    if (this.drying) {
      const ctx = this.ink.getContext('2d');
      ctx.save(); ctx.globalCompositeOperation = 'destination-over';
      this._drawBleed(ctx, this.drying.command, 1); ctx.restore();
      this.drying = null;
    }
    this.wet.getContext('2d').clearRect(0, 0, W, H);
    if (render) this._render();
  }

  _fibers(seed, kind) {
    const rng = randomFromSeed(seed);
    const n = kind === 'fine' ? 24 : kind === 'flat' ? 54 : 46;
    const bundles = Array.from({ length: 10 }, () => ({ threshold: rng(), seed: Math.floor(rng() * 1000000), period: 60 + rng() * 115 }));
    const fibers = Array.from({ length: n }, (_, i) => {
      const bundle = bundles[Math.min(9, Math.floor(i / n * 10))];
      return { u: (i / (n - 1) * 2 - 1) * (.96 + rng() * .08),
        v: (rng() - .5) * .65, strength: .55 + rng() * .45, phase: rng() * TAU,
        threshold: rng() * .38 + bundle.threshold * .62, hair: .45 + rng() * .9,
        bundleSeed: bundle.seed, bundlePeriod: bundle.period, noiseSeed: Math.floor(rng() * 1000000), period: 27 + rng() * 90 };
    });
    for (let i = 0; i < 7; i++) fibers.push({ u: (i % 2 ? -1 : 1) * (1.02 + rng() * .2),
      v: (rng() - .5) * .8, strength: .3 + rng() * .3, phase: rng() * TAU,
      threshold: .55 + rng() * .45, hair: .2 + rng() * .3, stray: true,
      bundleSeed: Math.floor(rng() * 1000000), bundlePeriod: 45 + rng() * 80,
      noiseSeed: Math.floor(rng() * 1000000), period: 25 + rng() * 60 });
    return fibers;
  }
  _hairPosition(p, f, command) {
    const s = Math.sin(p.angle), c = Math.cos(p.angle);
    const lateral = f.u * p.width * .5;
    const longitudinal = f.v * p.width * (command.kind === 'flat' ? .12 : .45);
    const travel = p.distance || p.seed * 2;
    const wander = smoothNoise1D(travel / f.bundlePeriod, f.bundleSeed) * .8
      + smoothNoise1D(travel / f.period, f.noiseSeed) * .2;
    const looseness = f.stray ? .8 : (.1 + p.dryness * .9) * (.35 + .65 * Math.abs(f.u));
    const wobble = wander * Math.min(.95, p.width * .028) * looseness;
    return { x: p.x - s * (lateral + wobble) + c * longitudinal,
      y: p.y + c * (lateral + wobble) + s * longitudinal };
  }
  _segment(ctx, a, b, command) {
    if (b.opacity < .001) return;
    const coverage = clamp(b.opacity / Math.max(.0001, command.inkOpacity ?? inkOpacity(command.concentration)));
    // A freshly loaded brush lays down a single cohesive belly of ink. Individual
    // bristle bundles become prominent only as the reservoir is depleted.
    const wetCore = coverage * (.97 + b.wetness * .03) * (1 - b.dryness) ** 1.35;
    const ar = a.width * (.435 + .005 * smoothNoise1D((a.distance || 0) / 83, command.seed));
    const br = b.width * (.435 + .005 * smoothNoise1D((b.distance || 0) / 83, command.seed));
    const anx = -Math.sin(a.angle), any = Math.cos(a.angle), bnx = -Math.sin(b.angle), bny = Math.cos(b.angle);
    if (wetCore > .005) {
      ctx.fillStyle = `rgba(${INK},${wetCore})`;
      ctx.beginPath();
      ctx.moveTo(a.x + anx * ar, a.y + any * ar);
      ctx.lineTo(b.x + bnx * br, b.y + bny * br);
      ctx.lineTo(b.x - bnx * br, b.y - bny * br);
      ctx.lineTo(a.x - anx * ar, a.y - any * ar);
      ctx.closePath(); ctx.fill();
    }
    ctx.lineCap = 'round';
    for (const f of command.fibers) {
      const disruption = .025 * smoothNoise1D((b.distance || 0) / 37, f.noiseSeed + 41);
      if (f.threshold < b.dryness * .84 + disruption) continue;
      if (f.stray && smoothNoise1D((b.distance || 0) / (f.period * .6), f.noiseSeed) < -.1) continue;
      const pa = this._hairPosition(a, f, command), pb = this._hairPosition(b, f, command);
      const edge = Math.max(.12, 1 - Math.abs(f.u) ** 3 * .55);
      ctx.strokeStyle = `rgba(${INK},${coverage * f.strength * edge * (.54 + b.wetness * .2)})`;
      ctx.lineWidth = Math.max(.35, f.hair * (.65 + b.width / 42) * (1 - b.dryness * .55));
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    }
    // Local dry fibers cut only this stroke, never erase the earlier drawing.
    if (b.dryness > .38 && b.seed % 3 === 0 && smoothNoise1D((b.distance || 0) / 9, command.seed + 71) > -.1) {
      const rng = randomFromSeed(command.seed + b.seed * 97);
      ctx.save(); ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = `rgba(0,0,0,${(b.dryness - .3) * .46})`; ctx.lineWidth = .35 + rng() * .55;
      const offset = (rng() - .5) * b.width * .7;
      ctx.beginPath(); ctx.moveTo(a.x + anx * offset, a.y + any * offset);
      ctx.lineTo(b.x + bnx * offset, b.y + bny * offset); ctx.stroke(); ctx.restore();
    }
  }
  _deposit(ctx, p, command, multiplier = 1) {
    const rng = randomFromSeed(command.seed + p.seed * 193);
    const radius = p.width * .47;
    const coverage = clamp(p.opacity / Math.max(.0001, command.inkOpacity ?? inkOpacity(command.concentration)));
    ctx.fillStyle = `rgba(${INK},${coverage * .8 * multiplier})`;
    ctx.beginPath();
    for (let i = 0; i < 23; i++) {
      const t = i / 22 * TAU;
      const r = radius * (.88 + rng() * .16);
      const lx = Math.cos(t) * r, ly = Math.sin(t) * r * .64;
      const x = p.x + Math.cos(p.angle) * ly - Math.sin(p.angle) * lx;
      const y = p.y + Math.sin(p.angle) * ly + Math.cos(p.angle) * lx;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath(); ctx.fill();
    for (const f of command.fibers) {
      if (f.threshold < p.dryness * .85) continue;
      const pos = this._hairPosition(p, f, command);
      ctx.fillStyle = `rgba(${INK},${coverage * f.strength * .45 * multiplier})`;
      ctx.fillRect(pos.x, pos.y, .65 + f.hair, 1.3);
    }
  }
  _addBleed(command, point) {
    if (command.wetness < .08 || command.bleed.length >= 850) return;
    command.bleed.push(point);
  }
  _drawBleed(ctx, command, growth) {
    if (command.type !== 'stroke') return;
    const absorb = command.paper === 'smooth' ? .22 : 1;
    ctx.lineCap = 'round';
    for (const p of command.bleed) {
      const rng = randomFromSeed(command.seed + p.seed * 811);
      const radius = p.width * .48;
      const reach = (.65 + p.width * .095) * p.wetness * absorb * growth;
      const alpha = p.opacity * p.wetness * .09 * growth;
      if (alpha < .001) continue;
      const nx = -Math.sin(p.angle), ny = Math.cos(p.angle);
      for (const sign of [-1, 1]) {
        const x = p.x + nx * radius * sign, y = p.y + ny * radius * sign;
        ctx.strokeStyle = `rgba(${INK},${alpha})`;
        ctx.lineWidth = 1.2 + p.width * .045;
        ctx.beginPath(); ctx.moveTo(x - Math.cos(p.angle), y - Math.sin(p.angle));
        ctx.lineTo(x + nx * reach * sign, y + ny * reach * sign); ctx.stroke();
        ctx.strokeStyle = `rgba(${INK},${alpha * .7})`; ctx.lineWidth = .35 + rng() * .8;
        ctx.beginPath(); ctx.moveTo(x, y);
        ctx.lineTo(x + nx * reach * sign * (1.3 + rng()), y + ny * reach * sign * (1.3 + rng())); ctx.stroke();
      }
    }
  }
  _drawCommand(ctx, command) {
    if (command.type === 'clear') { ctx.clearRect(0, 0, W, H); return; }
    if (command.type === 'seal') { this._drawSeal(ctx, command); return; }
    const temp = this.live.getContext('2d');
    temp.clearRect(0, 0, W, H);
    command.points.forEach((p, i) => {
      if (!i || p.pool) this._deposit(temp, p, command, i ? 1 : .65);
      else this._segment(temp, command.points[i - 1], p, command);
    });
    this._drawBleed(ctx, command, 1);
    this._compositeStroke(ctx, this.live, command);
    temp.clearRect(0, 0, W, H);
  }
  _rebuild() {
    const ctx = this.ink.getContext('2d'); ctx.clearRect(0, 0, W, H); ctx.drawImage(this.base, 0, 0);
    for (const c of this.history) this._drawCommand(ctx, c);
    this._render();
  }
  _compositeStroke(ctx, surface, command) {
    ctx.save();
    ctx.globalAlpha = command.inkOpacity ?? inkOpacity(command.concentration);
    ctx.drawImage(surface, 0, 0);
    ctx.restore();
  }
  _drawSeal(ctx, command) {
    const stamp = document.createElement('canvas'); stamp.width = 108; stamp.height = 108;
    const c = stamp.getContext('2d'), rng = randomFromSeed(command.seed);
    c.fillStyle = '#9b342b'; c.fillRect(6, 6, 96, 96);
    c.clearRect(10, 10, 88, 88); c.fillStyle = '#9b342b';
    c.font = 'bold 36px "StudioSerif", "Noto Serif KR", "Batang", serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    const chars = Array.from(command.text).slice(0, 4);
    if (chars.length === 1) { c.font = 'bold 58px "StudioSerif", "Noto Serif KR", "Batang", serif'; c.fillText(chars[0], 54, 57); }
    else if (chars.length === 2) { c.fillText(chars[0], 54, 34); c.fillText(chars[1], 54, 76); }
    else chars.forEach((ch, i) => c.fillText(ch, i % 2 ? 76 : 33, i < 2 ? 34 : 76));
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 550; i++) { c.globalAlpha = .2 + rng() * .65; c.fillRect(rng() * 108, rng() * 108, .4 + rng() * 1.5, .4 + rng() * 2); }
    ctx.save(); ctx.translate(command.x + 54, command.y + 54); ctx.rotate(-.022); ctx.globalAlpha = .86;
    ctx.drawImage(stamp, -54, -54); ctx.restore();
  }
  _makePaper() {
    const ctx = this.paper.getContext('2d'), rng = randomFromSeed(71391);
    this.paperEdge = createPaperEdge(W, H, this.paperKind);
    drawPaperMask(this.paperMask.getContext('2d'), this.paperEdge);
    ctx.clearRect(0, 0, W, H);
    const tile = document.createElement('canvas'); tile.width = 256; tile.height = 256;
    const tc = tile.getContext('2d'), data = tc.createImageData(256, 256);
    const color = this.paperKind === 'smooth' ? [248, 246, 240] : [246, 241, 227];
    for (let i = 0; i < data.data.length; i += 4) {
      const noise = (rng() - .5) * (this.paperKind === 'smooth' ? 2.4 : 6.2);
      data.data[i] = color[0] + noise; data.data[i + 1] = color[1] + noise; data.data[i + 2] = color[2] + noise;
      data.data[i + 3] = 255;
    }
    tc.putImageData(data, 0, 0);
    ctx.fillStyle = ctx.createPattern(tile, 'repeat'); ctx.fillRect(0, 0, W, H);
    if (this.paperKind === 'hanji' && this.paperTexture) {
      const iw = this.paperTexture.naturalWidth || this.paperTexture.width;
      const ih = this.paperTexture.naturalHeight || this.paperTexture.height;
      const scale = Math.max(W / iw, H / ih);
      const sw = W / scale, sh = H / scale;
      ctx.drawImage(this.paperTexture, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, W, H);
      // A very light neutral sizing wash keeps the fibers visible without a yellow cast.
      ctx.fillStyle = 'rgba(250,248,241,.12)'; ctx.fillRect(0, 0, W, H);
    }
    if (this.paperKind === 'hanji') {
      ctx.lineWidth = .45;
      for (let i = 0; i < 6400; i++) {
        const x = rng() * W, y = rng() * H, length = 2 + rng() * 18;
        ctx.strokeStyle = i % 3 ? `rgba(128,111,75,${.015 + rng() * .04})` : 'rgba(255,255,255,.16)';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + length * .5, y + (rng() - .5) * 3, x + length, y + (rng() - .5) * 4); ctx.stroke();
      }
    }
    shadePaperEdge(ctx, this.paperEdge);
  }
  _render() {
    if (this.destroyed) return;
    this.ctx.save();
    this.ctx.globalCompositeOperation = 'source-over';
    this.ctx.clearRect(0, 0, W, H);
    this.ctx.drawImage(this.paper, 0, 0); this.ctx.drawImage(this.wet, 0, 0);
    this.ctx.drawImage(this.ink, 0, 0);
    if (this.active) this._compositeStroke(this.ctx, this.live, this.active);
    // The exported canvas is this same composite. Erasing an old stroke, changing
    // paper or placing a seal cannot leave ink beyond the deckled sheet.
    this.ctx.globalCompositeOperation = 'destination-in';
    this.ctx.drawImage(this.paperMask, 0, 0);
    this.ctx.restore();
  }
}
