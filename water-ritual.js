// A vessel is held, moved and tipped. Water belongs to the stone only after
// its flight has ended; the material clock never depends on the display rate.
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, Number.isFinite(n) ? n : a));
const mix = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);
const radians = n => n * Math.PI / 180;

export function waterPourRate(tilt) {
  // An upright spout retains its meniscus. A small inclination yields drops;
  // a greater one produces a slender, continuous thread of water.
  const open = clamp((tilt - 18) / 50);
  return .095 * open * open;
}

export function waterFlight(origin, angle, scale = 1, rate = 0) {
  const openness = clamp(rate / .095);
  const direction = radians(angle - 30);
  const speed = (8 + openness * 13) * scale;
  const vx = Math.cos(direction) * speed;
  const vy = Math.max(0, Math.sin(direction) * speed) + 3 * scale;
  const gravity = 1060 * scale;
  const height = (38 - openness * 7) * scale;
  const seconds = (Math.sqrt(vy * vy + 2 * gravity * height) - vy) / gravity;
  return {
    origin: { ...origin }, vx, vy, gravity, seconds,
    hit: { x: origin.x + vx * seconds, y: origin.y + height },
    impact: clamp((vy + gravity * seconds) / 430, .12, .72),
  };
}

// Integrates a piecewise-constant hand position exactly. The small remainder
// stays at the lip between frames, and pinches off once when the vessel closes.
export class WaterFlow {
  constructor(emit, dose = .0024) {
    this.emit = emit;
    this.dose = dose;
    this.time = null;
    this.rate = 0;
    this.context = null;
    this.remainder = 0;
    this.total = 0;
  }
  set(now, rate, context) {
    this.advance(now);
    if (!(rate > 0) && this.rate > 0) this.flush(now);
    this.rate = Math.max(0, Number.isFinite(rate) ? rate : 0);
    this.context = context;
  }
  advance(now) {
    if (!Number.isFinite(now)) return;
    if (this.time === null) { this.time = now; return; }
    if (now <= this.time) return;
    const started = this.time;
    this.time = now;
    if (!this.rate || !this.context) return;
    const previous = this.remainder;
    const available = previous + (now - started) / 1000 * this.rate;
    const count = Math.floor((available + 1e-12) / this.dose);
    this.remainder = Math.max(0, available - count * this.dose);
    // A suspended display may return after seconds. Older parcels have all
    // landed already; combine only that old tail rather than dropping time.
    const bulk = Math.max(0, count - 128);
    if (bulk) this.deliver(bulk * this.dose, started + (bulk * this.dose - previous) / this.rate * 1000);
    for (let n = bulk + 1; n <= count; n++) {
      this.deliver(this.dose, started + (n * this.dose - previous) / this.rate * 1000);
    }
  }
  deliver(amount, at) {
    if (!(amount > 1e-12)) return;
    this.total += amount;
    this.emit({ amount, at, context: this.context });
  }
  flush(now) {
    const amount = this.remainder;
    this.remainder = 0;
    this.deliver(amount, now);
  }
  stop(now) {
    this.advance(now);
    this.flush(now);
    this.rate = 0;
  }
}

export class WaterRitual {
  constructor({ stone, button, onActiveChange, onImpact, onHint }) {
    this.stone = stone;
    this.button = button;
    this.onActiveChange = onActiveChange;
    this.onImpact = onImpact;
    this.onHint = onHint;
    this.image = button.querySelector('.dropper-object');
    this.session = null;
    this.pointer = null;
    this.frame = 0;
    this.arrivalTimer = 0;
    this.arrivalDeadline = Infinity;
    this.lastActivation = -Infinity;
    this.lastSound = -Infinity;
    this.soundAmount = 0;
    this.soundImpact = 0;
    this.soundPoint = null;
    this.delivered = 0;
    this.flights = [];
    this.impacts = [];
    this.listeners = [];
    this.destroyed = false;
    this.pointerHintShown = false;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.flow = new WaterFlow(parcel => this.emit(parcel));
    this._tick = now => this.tick(now);

    this.overlay = document.createElement('div');
    this.overlay.className = 'water-ritual';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'water-ritual-flight';
    this.context = this.canvas.getContext('2d');
    this.vessel = document.createElement('div');
    this.vessel.className = 'water-ritual-vessel';
    const heldImage = this.image.cloneNode();
    heldImage.removeAttribute('class');
    heldImage.removeAttribute('id');
    heldImage.draggable = false;
    this.vessel.append(heldImage);
    this.overlay.append(this.canvas, this.vessel);
    document.body.append(this.overlay);
    this.resize();
    this.updateData();

    this.listen(button, 'pointerdown', event => {
      if (event.button !== 0 || button.disabled || this.pointer !== null) return;
      event.preventDefault();
      button.focus({ preventScroll: true });
      if (!this.begin('pointer', event)) return;
      this.pointer = event.pointerId;
      try { button.setPointerCapture?.(event.pointerId); } catch {}
    });
    this.listen(window, 'pointermove', event => {
      if (event.pointerId !== this.pointer || this.session?.phase !== 'held') return;
      event.preventDefault();
      this.move(event);
    }, { passive: false });
    this.listen(window, 'pointerup', event => {
      if (event.pointerId !== this.pointer) return;
      event.preventDefault();
      // Pointerup can contain a final position absent from pointermove.
      this.move(event);
      this.release();
    });
    this.listen(window, 'pointercancel', event => {
      if (event.pointerId === this.pointer) this.cancel();
    });
    this.listen(button, 'lostpointercapture', event => {
      if (event.pointerId === this.pointer) this.cancel();
    });
    this.listen(button, 'keydown', event => this.key(event));
    this.listen(button, 'click', event => {
      event.preventDefault();
      // Mouse/touch clicks never pour. The zero-detail path supports assistive
      // activation without replaying the synthetic click after a drag/key.
      if (event.detail === 0 && performance.now() - this.lastActivation > 500 && !this.active) this.begin('keyboard');
    });
    this.listen(button, 'blur', () => this.cancel());
    this.listen(window, 'blur', () => this.cancel());
    this.listen(document, 'visibilitychange', () => { if (document.hidden) this.cancel(); });
    this.listen(window, 'pagehide', () => this.cancel());
    this.listen(window, 'resize', () => { this.cancel(); this.resize(); });
  }

  get active() { return !!this.session; }
  listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    this.listeners.push([target, type, handler, options]);
  }
  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.ceil(this.width * this.dpr);
    this.canvas.height = Math.ceil(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  }
  dock() {
    const rect = this.image.getBoundingClientRect();
    const transform = getComputedStyle(this.image).transform;
    let angle = -6;
    try {
      const matrix = new DOMMatrixReadOnly(transform === 'none' ? undefined : transform);
      angle = Math.atan2(matrix.b, matrix.a) * 180 / Math.PI;
    } catch {}
    return {
      x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
      width: this.image.clientWidth || rect.width,
      height: this.image.clientHeight || rect.height,
      angle, scale: 1,
    };
  }
  screenPoint(point) {
    const r = this.stone.canvas.getBoundingClientRect();
    return { x: r.left + point.x / 480 * r.width, y: r.top + point.y / 400 * r.height };
  }
  begin(kind, event) {
    if (this.destroyed || document.querySelector('dialog[open]')) return false;
    if (this.active) this.cancel();
    const now = performance.now();
    this.lastActivation = now;
    const dock = this.dock();
    const hand = event ? { x: event.clientX, y: event.clientY } : { x: dock.x, y: dock.y };
    this.session = {
      phase: 'held', kind, dock, started: now, tilt: 0, entryY: null,
      hand, previousHand: { ...hand },
      grip: { x: hand.x - dock.x, y: hand.y - dock.y },
      center: { x: dock.x, y: dock.y }, moved: false,
    };
    if (kind === 'keyboard') {
      const target = this.screenPoint({ x: 239, y: 174 });
      // Position the held body so a moderate pour falls near the stone's
      // centre, leaving the working face visible below the spout.
      const offset = this.mouth({ ...dock, x: 0, y: 0, angle: dock.angle + 43, scale: 1.035 });
      const flight = waterFlight(offset, dock.angle + 43, dock.width / 123, waterPourRate(43));
      this.session.center = { x: target.x - flight.hit.x, y: target.y - flight.hit.y + 13 * dock.width / 123 };
      this.session.moved = true;
      this.onHint?.('↓·↑ 기울이기 · ←·→ 옮기기 · Shift+↑·↓ 앞뒤로 · Enter 내려놓기');
    } else if (!this.pointerHintShown) {
      this.pointerHintShown = true;
      this.onHint?.('연적을 벼루 위로 끌어오고, 손을 조금 아래로 내려 기울여 보세요.');
    }
    this.vessel.style.width = `${dock.width}px`;
    this.vessel.style.height = `${dock.height}px`;
    this.vessel.hidden = false;
    this.overlay.classList.add('visible');
    document.body.classList.add('water-in-hand');
    this.flow.set(now, 0, null);
    this.onActiveChange?.(true);
    this.sync(now);
    this.ensureFrame();
    return true;
  }
  mouth(pose) {
    const dock = this.session?.dock || pose;
    const width = dock.width, height = dock.height;
    // Coordinates of the visible opening in the existing ceramic material.
    // object-fit:contain leaves vertical space inside the button's image box.
    const fit = Math.min(width / 1312, height / 1199);
    const dx = (1064 - 1312 / 2) * fit * pose.scale;
    const dy = (323 - 1199 / 2) * fit * pose.scale;
    const angle = radians(pose.angle);
    return { x: pose.x + dx * Math.cos(angle) - dy * Math.sin(angle), y: pose.y + dx * Math.sin(angle) + dy * Math.cos(angle) };
  }
  pose(now) {
    const s = this.session;
    if (!s) return null;
    if (s.phase === 'return') {
      const u = ease(clamp((now - s.started) / (this.reducedMotion ? 90 : 250)));
      return { x: mix(s.from.x, s.dock.x, u), y: mix(s.from.y, s.dock.y, u), angle: mix(s.from.angle, s.dock.angle, u), scale: mix(s.from.scale, 1, u) };
    }
    const lift = ease(clamp((now - s.started) / 130));
    return { x: s.center.x, y: s.center.y - 13 * s.dock.width / 123 * lift, angle: s.dock.angle + s.tilt, scale: 1 + .035 * lift };
  }
  geometry(now) {
    const s = this.session;
    const pose = this.pose(now);
    if (!s || !pose) return null;
    const rate = s.phase === 'held' && s.moved ? waterPourRate(s.tilt) : 0;
    const scale = s.dock.width / 123;
    const flight = waterFlight(this.mouth(pose), pose.angle, scale, rate);
    const point = this.stone.position({ clientX: flight.hit.x, clientY: flight.hit.y });
    return { ...flight, rate, scale, point, inside: this.stone.inside(point) };
  }
  entry(from, to) {
    const count = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 4));
    for (let n = 0; n <= count; n++) {
      const point = { x: mix(from.x, to.x, n / count), y: mix(from.y, to.y, n / count) };
      if (this.stone.inside(this.stone.position({ clientX: point.x, clientY: point.y }))) return point;
    }
    return null;
  }
  move(event) {
    const s = this.session;
    if (!s || s.kind !== 'pointer' || s.phase !== 'held') return;
    const now = performance.now();
    // Account for the old pose up to this input event, even if no animation
    // frame has run since the last move.
    this.flow.advance(now);
    const next = { x: event.clientX, y: event.clientY };
    if (Math.hypot(next.x - s.hand.x, next.y - s.hand.y) > 3) s.moved = true;
    if (s.entryY === null && s.moved) {
      const entry = this.entry(s.previousHand, next);
      if (entry) s.entryY = entry.y;
    }
    s.previousHand = next;
    s.center = { x: next.x - s.grip.x, y: next.y - s.grip.y };
    if (s.entryY !== null) {
      const scale = s.dock.width / 123;
      s.tilt = 68 * clamp((next.y - s.entryY - 5 * scale) / (63 * scale));
    }
    this.sync(now);
    this.ensureFrame();
  }
  key(event) {
    if (event.key === 'Tab') { if (this.active) this.cancel(); return; }
    if (event.key === 'Escape') {
      if (this.active) { event.preventDefault(); event.stopPropagation(); this.cancel(); }
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (event.repeat || this.button.disabled) return;
      this.lastActivation = performance.now();
      if (this.active) this.release(); else this.begin('keyboard');
      return;
    }
    const s = this.session;
    if (!s || s.kind !== 'keyboard' || s.phase !== 'held' || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    const now = performance.now();
    this.flow.advance(now);
    const step = 8 * s.dock.width / 123;
    if (event.key === 'ArrowLeft') s.center.x -= step;
    if (event.key === 'ArrowRight') s.center.x += step;
    if (event.key === 'ArrowDown') { if (event.shiftKey) s.center.y += step; else s.tilt = Math.min(68, s.tilt + 7); }
    if (event.key === 'ArrowUp') { if (event.shiftKey) s.center.y -= step; else s.tilt = Math.max(0, s.tilt - 7); }
    this.sync(now);
    this.ensureFrame();
  }
  sync(now) {
    const geometry = this.geometry(now);
    this.flow.set(now, geometry?.rate || 0, geometry);
    this.currentGeometry = geometry;
    // Keep the held object under the hand even when the compositor has not
    // delivered a new animation frame yet.
    const pose = this.pose(now);
    if (pose) {
      const dock = this.session.dock;
      this.vessel.style.transform = `translate3d(${pose.x - dock.width / 2}px,${pose.y - dock.height / 2}px,0) rotate(${pose.angle}deg) scale(${pose.scale})`;
    }
    this.updateData();
  }
  clearPointer() {
    const pointer = this.pointer;
    this.pointer = null;
    if (pointer !== null) {
      try { if (this.button.hasPointerCapture?.(pointer)) this.button.releasePointerCapture(pointer); } catch {}
    }
  }
  release() {
    const s = this.session;
    if (!s || s.phase !== 'held') return;
    const now = performance.now();
    this.lastActivation = now;
    this.flow.stop(now);
    this.clearPointer();
    s.from = this.pose(now);
    s.phase = 'return';
    s.started = now;
    this.updateData();
    this.ensureFrame();
  }
  finish() {
    if (!this.session) return;
    this.session = null;
    this.currentGeometry = null;
    this.vessel.hidden = true;
    document.body.classList.remove('water-in-hand');
    this.updateData();
    this.onActiveChange?.(false);
  }
  cancel() {
    if (!this.active) return;
    this.lastActivation = performance.now();
    this.flow.stop(this.lastActivation);
    this.clearPointer();
    this.finish();
    // Detached water keeps its original destination and arrival deadline.
    this.scheduleArrival();
    this.ensureFrame();
  }
  emit({ amount, at, context }) {
    if (!context) return;
    this.flights.push({ ...context, amount, at, arrives: at + context.seconds * 1000 });
    this.overlay.classList.add('visible');
    this.scheduleArrival();
  }
  settle(now) {
    const remaining = [];
    for (const parcel of this.flights) {
      if (parcel.arrives > now) { remaining.push(parcel); continue; }
      let accepted = 0;
      if (parcel.inside) {
        const before = this.stone.getState?.().water;
        const state = this.stone.addWater(parcel.amount, parcel.point, { instant: true, impact: parcel.impact });
        accepted = Number.isFinite(before) && Number.isFinite(state?.water) ? Math.max(0, state.water - before) : parcel.amount;
        this.delivered += accepted;
      }
      if (now - parcel.arrives < 220 && !this.destroyed) this.impacts.push({ ...parcel.hit, at: parcel.arrives, amount: parcel.amount, scale: parcel.scale, inside: parcel.inside });
      if (accepted > 0) {
        this.soundAmount += accepted;
        this.soundImpact += accepted * parcel.impact;
        this.soundPoint = parcel.point;
      }
    }
    this.flights = remaining;
    this.flushSound(now);
  }
  flushSound(now) {
    if (!this.soundAmount || (now - this.lastSound < 100 && (this.flights.length || this.flow.rate > 0))) return;
    this.onImpact?.({ amount: this.soundAmount, impact: this.soundImpact / this.soundAmount, point: this.soundPoint });
    this.soundAmount = 0;
    this.soundImpact = 0;
    this.lastSound = now;
  }
  scheduleArrival() {
    const due = this.flights.reduce((earliest, parcel) => Math.min(earliest, parcel.arrives), Infinity);
    if (this.arrivalTimer && Math.abs(due - this.arrivalDeadline) < .1) return;
    clearTimeout(this.arrivalTimer);
    this.arrivalTimer = 0;
    this.arrivalDeadline = due;
    if (!Number.isFinite(due)) return;
    this.arrivalTimer = setTimeout(() => {
      this.arrivalTimer = 0;
      this.settle(performance.now());
      this.updateData();
      this.scheduleArrival();
      this.ensureFrame();
    }, Math.max(1, due - performance.now()));
  }
  ensureFrame() {
    if (!this.frame && !this.destroyed) this.frame = requestAnimationFrame(this._tick);
  }
  updateData() {
    if (this.destroyed) return;
    const s = this.session;
    this.button.dataset.waterMode = s?.phase || 'rest';
    this.button.dataset.waterTilt = (s?.tilt || 0).toFixed(1);
    this.button.dataset.waterRate = this.flow.rate.toFixed(5);
    this.button.dataset.waterDelivered = this.delivered.toFixed(6);
    this.button.dataset.waterEmitted = this.flow.total.toFixed(6);
    this.button.dataset.waterInFlight = String(this.flights.length);
    this.button.dataset.waterOverStone = String(!!this.currentGeometry?.inside);
    this.button.setAttribute('aria-pressed', String(!!s));
  }
  tick(now) {
    this.frame = 0;
    if (this.destroyed) return;
    if (this.session?.phase === 'held') this.sync(now);
    this.settle(now);
    this.scheduleArrival();
    const pose = this.pose(now);
    if (pose) {
      const dock = this.session.dock;
      this.vessel.style.transform = `translate3d(${pose.x - dock.width / 2}px,${pose.y - dock.height / 2}px,0) rotate(${pose.angle}deg) scale(${pose.scale})`;
      if (this.session.phase === 'return' && now - this.session.started >= (this.reducedMotion ? 90 : 250)) this.finish();
    }
    this.draw(now);
    this.updateData();
    if (this.active || this.flights.length || this.impacts.length || this.soundAmount) this.ensureFrame();
    else this.overlay.classList.remove('visible');
  }
  draw(now) {
    const ctx = this.context;
    if (!ctx) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const positions = this.flights.map(parcel => {
      const age = clamp((now - parcel.at) / 1000, 0, parcel.seconds);
      return { parcel, x: parcel.origin.x + parcel.vx * age, y: parcel.origin.y + parcel.vy * age + .5 * parcel.gravity * age * age, vy: parcel.vy + parcel.gravity * age };
    });
    // Adjacent portions of a strong pour form a fine, refracting thread.
    // Its bends retain the hand's earlier positions instead of moving as a
    // rigid line when the vessel moves.
    const drawThread = (a, b, scale) => {
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = 'rgba(19,28,24,.32)'; ctx.lineWidth = 2.7 * scale; ctx.stroke();
      ctx.strokeStyle = 'rgba(205,225,215,.38)'; ctx.lineWidth = 1.45 * scale; ctx.stroke();
      ctx.strokeStyle = 'rgba(248,249,230,.62)'; ctx.lineWidth = .4 * scale; ctx.stroke();
    };
    for (let n = 1; n < positions.length; n++) {
      const a = positions[n - 1], b = positions[n];
      if (a.parcel.rate > .025 && b.parcel.rate > .025 && b.parcel.at - a.parcel.at < 85 && Math.hypot(b.x - a.x, b.y - a.y) < 24 * b.parcel.scale) drawThread(a, b, b.parcel.scale);
    }
    const newest = positions.at(-1);
    if (newest && this.flow.rate > .025 && now - newest.parcel.at < 85 && this.currentGeometry && Math.hypot(newest.x - this.currentGeometry.origin.x, newest.y - this.currentGeometry.origin.y) < 24 * newest.parcel.scale) drawThread(newest, this.currentGeometry.origin, newest.parcel.scale);
    for (const p of positions) {
      const ratio = clamp(p.parcel.amount / this.flow.dose, .1, 1.3);
      const radius = (1.1 + Math.sqrt(ratio) * .65) * p.parcel.scale;
      const stretch = 1 + clamp(p.vy / 260, 0, .9);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(-Math.atan2(p.parcel.vx, Math.max(1, p.vy)));
      const lens = ctx.createRadialGradient(-radius * .28, -radius * .4, 0, 0, 0, radius * stretch);
      lens.addColorStop(0, 'rgba(245,250,235,.62)');
      lens.addColorStop(.35, 'rgba(203,225,212,.22)');
      lens.addColorStop(.8, 'rgba(37,55,45,.34)');
      lens.addColorStop(1, 'rgba(217,235,224,.18)');
      ctx.fillStyle = lens;
      ctx.beginPath(); ctx.ellipse(0, 0, radius, radius * stretch, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(229,244,232,.57)'; ctx.lineWidth = .35 * p.parcel.scale; ctx.stroke();
      ctx.restore();
    }
    if (this.session?.phase === 'held' && this.flow.rate > 0 && this.currentGeometry) {
      const lip = this.currentGeometry.origin;
      const size = (.7 + 1.3 * clamp(this.flow.remainder / this.flow.dose)) * this.currentGeometry.scale;
      ctx.beginPath(); ctx.ellipse(lip.x, lip.y + size * .3, size * .85, size, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(201,222,208,.3)'; ctx.fill();
      ctx.strokeStyle = 'rgba(242,249,232,.65)'; ctx.lineWidth = .45; ctx.stroke();
    }
    this.impacts = this.impacts.filter(impact => now - impact.at < 220);
    for (const impact of this.impacts) {
      const t = clamp((now - impact.at) / 220);
      const scale = impact.scale * Math.sqrt(clamp(impact.amount / .0024, .2, 2));
      const radius = (1.1 + t * 4.2) * scale;
      ctx.beginPath(); ctx.ellipse(impact.x, impact.y, radius, radius * .3, 0, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(192,214,198,${(1 - t) * .23})`;
      ctx.lineWidth = .55 * scale; ctx.stroke();
      if (t < .25) {
        ctx.beginPath(); ctx.ellipse(impact.x - .3, impact.y - .4, 1.15 * scale, .45 * scale, 0, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(230,240,222,${(.25 - t) * 1.5})`; ctx.fill();
      }
    }
  }
  destroy() {
    if (this.destroyed) return;
    this.cancel();
    for (const [target, type, handler, options] of this.listeners) target.removeEventListener(type, handler, options);
    this.listeners = [];
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.destroyed = true;
    this.overlay.remove();
    this.onActiveChange = this.onImpact = this.onHint = null;
    // The small arrival timer survives only until the last detached parcel
    // lands. Destroying the controller cannot erase already-poured water.
    this.scheduleArrival();
  }
}
