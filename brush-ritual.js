// The brush travels into the liquid before any material is transferred.
// Short visits wet the tip; holding or returning to the stone fills the belly.
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, Number.isFinite(n) ? n : a));
const mix = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);

export class BrushRitual {
  constructor({ stone, painter, cursor, button, onContact, onComplete }) {
    this.stone = stone;
    this.painter = painter;
    this.cursor = cursor;
    this.button = button;
    this.onContact = onContact;
    this.onComplete = onComplete;
    this.session = null;
    this.frame = 0;
    this.pointer = null;
    this.lastActivation = -Infinity;
    this._tick = now => this.tick(now);
    this.listeners = [];
    this.listen(button, 'pointerdown', event => {
      if (event.button !== 0 || button.disabled) return;
      event.preventDefault();
      button.focus({ preventScroll: true });
      this.pointer = event.pointerId;
      button.setPointerCapture?.(event.pointerId);
      this.begin({ held: true });
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.listen(button, type, event => {
        if (event.pointerId !== this.pointer) return;
        this.pointer = null;
        this.release(type !== 'pointerup');
      });
    }
    this.listen(button, 'keydown', event => {
      if (![' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat) this.begin({ held: true });
    });
    this.listen(button, 'keyup', event => {
      if (![' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      this.release();
    });
    this.listen(button, 'click', event => {
      if (event.detail === 0 && performance.now() - this.lastActivation > 450) this.begin({ held: false });
    });
    this.listen(button, 'blur', () => this.release());
    this.listen(window, 'blur', () => this.cancel());
    this.listen(document, 'visibilitychange', () => { if (document.hidden) this.cancel(); });
    this.listen(window, 'pagehide', () => this.cancel());
  }

  get active() { return !!this.session; }
  listen(target, name, listener) {
    target.addEventListener(name, listener);
    this.listeners.push([target, name, listener]);
  }
  dock() {
    const image = this.button.querySelector('.brush-object');
    const r = image.getBoundingClientRect();
    const style = getComputedStyle(image);
    const matrix = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform);
    const origin = style.transformOrigin.split(' ').map(Number.parseFloat);
    const width = image.clientWidth, height = image.clientHeight;
    const project = (x, y) => ({
      x: matrix.a * (x - origin[0]) + matrix.c * (y - origin[1]) + matrix.e + origin[0],
      y: matrix.b * (x - origin[0]) + matrix.d * (y - origin[1]) + matrix.f + origin[1],
    });
    const corners = [project(0, 0), project(width, 0), project(0, height), project(width, height)];
    const tip = project(width * (364 / 724), height * (2164 / 2172));
    return {
      x: r.left + tip.x - Math.min(...corners.map(p => p.x)),
      y: r.top + tip.y - Math.min(...corners.map(p => p.y)),
      angle: Math.atan2(matrix.b, matrix.a) * 180 / Math.PI,
      scale: clamp(height / 288, .6, 1.2),
    };
  }
  screenPoint(point) {
    const r = this.stone.canvas.getBoundingClientRect();
    return { x: r.left + point.x / 480 * r.width, y: r.top + point.y / 400 * r.height };
  }
  begin({ held = false, point = null, direct = false } = {}) {
    if (!this.stone.getState().ready || document.querySelector('dialog[open]')) return false;
    const now = performance.now();
    this.lastActivation = now;
    if (this.session) {
      this.session.held = held;
      this.session.minimumUntil = Math.max(this.session.minimumUntil, now) + 340;
      if (point) this.session.point = point;
      if (this.session.phase === 'lift') {
        this.session.phase = 'approach';
        this.session.started = now;
        this.session.from = { ...this.session.lastPosition };
      }
      return true;
    }
    const dock = this.dock();
    this.session = {
      phase: 'approach', held, direct, point: point || this.stone.getDipPoint(),
      from: dock, dock, lastPosition: dock, started: now, last: now,
      contactStarted: 0, minimumUntil: now + (direct ? 410 : 710), pulse: 0,
      movedWater: 0, contactSound: false,
    };
    document.body.classList.add('brush-dipping');
    this.button.dataset.soaking = 'true';
    if (this.stone.getState().mode !== 'brush') this.stone.setMode('brush');
    this.painter.setEnabled(false);
    this.frame = requestAnimationFrame(this._tick);
    return true;
  }
  handleContact(event) {
    if (event.phase === 'start') this.begin({ held: true, point: event.point, direct: true });
    else if (event.phase === 'move' && this.session?.direct) this.session.point = event.point;
    else if (event.phase === 'end' && this.session?.direct) this.release();
  }
  release(immediate = false) {
    if (!this.session) return;
    this.session.held = false;
    if (immediate) this.cancel();
  }
  startLift(now) {
    const s = this.session;
    if (!s || s.phase === 'lift') return;
    s.phase = 'lift';
    s.started = now;
    s.from = { ...s.lastPosition };
    this.stone.setBrushContact({ active: false, point: s.point });
  }
  absorb(session) {
    const duration = session.pulse;
    session.pulse = 0;
    if (duration <= 0) return;
    const capacity = this.painter.getLoadCapacity(this.stone.getState().concentration);
    if (capacity > .0000001) {
      const ink = this.stone.dip({ duration, maxWater: capacity, point: session.point });
      session.movedWater += ink?.transferredWater || 0;
    }
  }
  tick(now) {
    this.frame = 0;
    const s = this.session;
    if (!s) return;
    // Material uptake follows elapsed contact time, not a capped animation
    // step. A slower display must not silently discard most of a held soak.
    const contactSeconds = clamp((now - s.last) / 1000, 0, 5);
    s.last = now;
    const target = this.screenPoint(s.point);
    let x = target.x, y = target.y, immersion = 0, lift = 0, angle = s.dock.angle;
    if (s.phase === 'approach') {
      const t = clamp((now - s.started) / (s.direct ? 170 : 310));
      const u = ease(t);
      x = mix(s.from.x, target.x, u);
      y = mix(s.from.y, target.y, u) - Math.sin(t * Math.PI) * 21 * s.dock.scale;
      angle = mix(s.dock.angle, 18, u);
      lift = Math.sin(t * Math.PI) * .5;
      if (t === 1) {
        s.phase = 'soak';
        s.contactStarted = now;
        s.minimumUntil = Math.max(s.minimumUntil, now + (s.direct ? 280 : 380));
        s.started = now;
      }
    } else if (s.phase === 'soak') {
      const age = (now - s.contactStarted) / 1000;
      immersion = .3 + .64 * ease(clamp(age / .45));
      const turn = Math.sin(age * 2.1);
      x += turn * 2.1 * s.dock.scale;
      y += immersion * 3.5 * s.dock.scale;
      angle = 18 + turn * 2.2;
      s.pulse += contactSeconds;
      if (!s.contactSound) { s.contactSound = true; this.onContact?.(); }
      this.stone.setBrushContact({ active: true, point: s.point, pressure: .16 + immersion * .18, immersion });
      if (s.pulse >= .075) this.absorb(s);
      const full = this.painter.getLoadCapacity(this.stone.getState().concentration) <= .0000001;
      if ((full || !s.held || !this.stone.getState().ready) && now >= s.minimumUntil) {
        this.absorb(s);
        this.startLift(now);
      }
    } else {
      const t = clamp((now - s.started) / 360);
      const u = ease(t);
      x = mix(s.from.x, s.dock.x, u);
      y = mix(s.from.y, s.dock.y, u) - Math.sin(t * Math.PI) * 26 * s.dock.scale;
      lift = Math.sin(t * Math.PI) * .65;
      immersion = (1 - clamp(t * 5)) * .5;
      angle = mix(18, s.dock.angle, u);
      if (t === 1) { this.finish(); return; }
    }
    s.lastPosition = { x, y };
    const material = this.painter.getState();
    this.cursor.update({
      visible: true, clientX: x, clientY: y, mode: 'dip', immersion, lift,
      fill: material.saturation || 0, load: material.load || 0,
      bellySaturation: material.bellySaturation || 0,
      tipWetness: material.tipWetness || 0, wetness: material.wetness || 0,
      pigmentLoad: material.pigmentLoad || 0, concentration: material.concentration || 0,
      soakProgress: material.bellySaturation || 0, angleDeg: angle,
      visualScale: s.dock.scale, pressure: .03, isPainting: false,
    });
    this.frame = requestAnimationFrame(this._tick);
  }
  finish() {
    const s = this.session;
    if (!s) return;
    this.stone.setBrushContact({ active: false, point: s.point });
    this.session = null;
    document.body.classList.remove('brush-dipping');
    this.button.dataset.soaking = 'false';
    this.cursor.hide();
    this.painter.setEnabled(true);
    this.onComplete?.({ transferredWater: s.movedWater });
  }
  cancel() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.finish();
    this.pointer = null;
  }
  destroy() {
    this.cancel();
    for (const [target, name, listener] of this.listeners) target.removeEventListener(name, listener);
    this.listeners.length = 0;
  }
}
