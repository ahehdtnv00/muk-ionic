// The inkstick is a carried object. Pointer travel does abrasive work only
// after its end has lowered onto the stone; visual easing never makes ink.
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
const mix = (a, b, t) => a + (b - a) * t;
const ease = value => { const t = clamp(value); return t * t * (3 - 2 * t); };

export class GrindRitual {
  constructor({ stone, button, onActiveChange, onHint } = {}) {
    this.stone = stone;
    this.button = button;
    this.options = { onActiveChange, onHint };
    this.session = null;
    this.frame = 0;
    this.destroyed = false;
    this.image = button?.querySelector('.inkstick-object') || null;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'inkstick-in-hand';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.overlay.hidden = true;
    this.ratio = Math.min(2, window.devicePixelRatio || 1);
    this.overlay.width = 384 * this.ratio;
    this.overlay.height = 320 * this.ratio;
    this.ctx = this.overlay.getContext('2d');
    document.body.append(this.overlay);
    this._tick = now => this.tick(now);
    this.handlers = {
      down: event => this.down(event),
      move: event => this.move(event),
      up: event => this.up(event),
      cancel: event => { if (this.session?.pointerId === event.pointerId) this.cancel(); },
      press: event => this.press(event),
      click: event => this.click(event),
      key: event => this.key(event),
      blur: () => this.cancel(),
      visibility: () => { if (document.hidden) this.cancel(); },
      lost: event => { if (this.session?.pointerId === event.pointerId) this.cancel(); },
    };
    button?.addEventListener('pointerdown', this.handlers.down);
    button?.addEventListener('click', this.handlers.click);
    button?.addEventListener('blur', this.handlers.blur);
    button?.addEventListener('lostpointercapture', this.handlers.lost);
    window.addEventListener('pointerdown', this.handlers.press, { capture: true });
    window.addEventListener('pointermove', this.handlers.move, { capture: true, passive: false });
    window.addEventListener('pointerup', this.handlers.up, { capture: true });
    window.addEventListener('pointercancel', this.handlers.cancel, { capture: true });
    window.addEventListener('keydown', this.handlers.key, { capture: true });
    window.addEventListener('blur', this.handlers.blur);
    document.addEventListener('visibilitychange', this.handlers.visibility);
    this.button.dataset.grinding = 'idle';
  }

  get active() { return Boolean(this.session && this.session.phase !== 'return'); }

  dock() {
    const rect = (this.image || this.button).getBoundingClientRect();
    const width = this.image?.clientWidth || this.button.clientWidth || rect.width;
    const height = this.image?.clientHeight || rect.height;
    const style = this.image ? getComputedStyle(this.image) : null;
    const matrix = style?.transform?.match(/^matrix\(([^)]+)\)$/)?.[1]?.split(',').map(Number);
    const angle = matrix?.length === 6 ? Math.atan2(matrix[1], matrix[0]) : -.122;
    const sourceWidth = this.image?.naturalWidth || 2172;
    const sourceHeight = this.image?.naturalHeight || 724;
    const fit = Math.min(width / sourceWidth, height / sourceHeight);
    return {
      x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
      angle, length: sourceWidth * 2128 / 2172 * fit,
      width: sourceHeight * 379 / 724 * fit,
    };
  }

  down(event) {
    if (event.button !== undefined && event.button !== 0 || event.isPrimary === false) return;
    event.preventDefault();
    if (this.active) { this.putDown(); return; }
    this.cancel();
    const now = performance.now();
    const dock = this.dock();
    const along = (event.clientX - dock.x) * Math.cos(dock.angle) + (event.clientY - dock.y) * Math.sin(dock.angle);
    this.session = {
      phase: 'held', pointerId: event.pointerId, pointerType: event.pointerType || 'mouse',
      pressed: true, latched: false, contact: false, everContact: false,
      start: { x: event.clientX, y: event.clientY }, point: { x: event.clientX, y: event.clientY },
      last: now, started: now, travel: 0, dock,
      grip: clamp(.5 + along / Math.max(1, dock.length), .1, .9),
      pressure: event.pointerType === 'pen' ? clamp(event.pressure) : .7,
      pose: 0, poseFrom: 0, poseTarget: 0, poseAt: now,
      lean: 0, desiredLean: 0,
    };
    this.button.focus({ preventScroll: true });
    this.button.classList.add('inkstick-picked-up');
    this.button.dataset.grinding = 'held';
    document.body.classList.add('grinding-by-hand');
    this.overlay.hidden = false;
    if (this.stone.getState().mode !== 'grind') this.stone.setMode('grind');
    this.options.onActiveChange?.(true);
    this.button.setPointerCapture?.(event.pointerId);
    this.place(now);
    this.invalidate();
  }

  // A tap can pick up the stick too. Hover then carries it above the stone;
  // another press lowers it. Merely moving an unpressed tool does no work.
  press(event) {
    const s = this.session;
    if (!this.active || !s.latched || s.pressed || this.button.contains(event.target)) return;
    if (event.button !== undefined && event.button !== 0 || event.isPrimary === false) return;
    const point = this.stone.position(event);
    if (!this.stone.inside(point)) { this.cancel(); return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    s.pointerId = event.pointerId;
    s.pointerType = event.pointerType || 'mouse';
    s.pressed = true;
    s.latched = false;
    s.point = { x: event.clientX, y: event.clientY };
    s.pressure = event.pointerType === 'pen' ? clamp(event.pressure) : .7;
    s.last = performance.now();
    this.button.setPointerCapture?.(event.pointerId);
    this.place(s.last);
    this.invalidate();
  }

  move(event) {
    const s = this.session;
    if (!this.active || event.isPrimary === false || (s.pointerId !== null && event.pointerId !== s.pointerId)) return;
    if (s.pressed) event.preventDefault();
    const samples = event.getCoalescedEvents?.();
    const path = samples?.length ? samples : [event];
    const now = performance.now();
    const elapsed = Math.max(4, now - s.last);
    for (const sample of path) {
      const point = { x: sample.clientX, y: sample.clientY };
      const dx = point.x - s.point.x, dy = point.y - s.point.y;
      s.travel += Math.hypot(dx, dy);
      s.point = point;
      s.pressure = event.pointerType === 'pen' ? clamp(sample.pressure ?? event.pressure) : .7;
      s.desiredLean = clamp(dx / Math.max(6, elapsed) * .017, -.045, .045) + clamp(dy / Math.max(6, elapsed) * .009, -.025, .025);
      this.place(now, elapsed / path.length);
    }
    s.last = now;
    this.invalidate();
  }

  place(now, elapsed = 16) {
    const s = this.session;
    if (!s || s.phase !== 'held') return;
    const point = this.stone.position({ clientX: s.point.x, clientY: s.point.y });
    const over = this.stone.inside(point);
    this.pose(now);
    const target = over ? 1 : 0;
    if (target !== s.poseTarget) { s.poseFrom = s.pose; s.poseTarget = target; s.poseAt = now; }
    // The short lowering is real separation: contact is false until the end
    // reaches the surface, and is removed immediately on lifting or leaving.
    const touching = over && s.pressed && s.pose > .94;
    if (touching && !s.contact) {
      s.contact = this.stone.beginGrinding(point, { pressure: s.pressure, external: true }) !== false;
      s.everContact ||= s.contact;
    } else if (touching && s.contact) {
      this.stone.moveGrinding(point, s.pressure, elapsed);
    } else if (s.contact) {
      this.stone.endGrinding();
      s.contact = false;
    }
    this.button.dataset.grinding = s.contact ? 'contact' : 'held';
    this.stone.canvas.dataset.grindingContact = String(s.contact);
    if (s.contact) {
      this.button.dataset.contactX = this.stone.point.x.toFixed(2);
      this.button.dataset.contactY = this.stone.point.y.toFixed(2);
    }
  }

  pose(now) {
    const s = this.session;
    if (!s) return;
    s.pose = mix(s.poseFrom, s.poseTarget, ease((now - s.poseAt) / (this.reducedMotion ? 1 : 145)));
  }

  up(event) {
    const s = this.session;
    if (!this.active || s.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (s.travel < 5 && !s.everContact && performance.now() - s.started < 430) {
      const pointerId = s.pointerId;
      s.pointerId = null;
      s.pressed = false;
      s.latched = true;
      if (this.button.hasPointerCapture?.(pointerId)) this.button.releasePointerCapture(pointerId);
      this.options.onHint?.('먹봉을 젖은 벼루로 옮긴 뒤, 누른 채 천천히 문질러 보세요.');
      this.place(performance.now());
      return;
    }
    this.putDown();
  }

  putDown() {
    const s = this.session;
    if (!s || s.phase === 'return') return;
    if (s.contact) this.stone.endGrinding();
    s.contact = false;
    s.pressed = false;
    const pointer = s.pointerId;
    s.pointerId = null;
    if (pointer !== null && this.button.hasPointerCapture?.(pointer)) this.button.releasePointerCapture(pointer);
    s.phase = 'return';
    s.returnAt = performance.now();
    s.returnFrom = { ...s.point };
    s.returnPose = s.pose;
    s.returnDock = this.dock();
    this.button.dataset.grinding = 'returning';
    this.stone.canvas.dataset.grindingContact = 'false';
    document.body.classList.remove('grinding-by-hand');
    this.options.onActiveChange?.(false);
    this.invalidate();
  }

  click(event) {
    event.preventDefault();
    // Pointer clicks are already handled above; assistive technology and
    // keyboard activation use the existing accessible inkstone controls.
    if (event.detail === 0 && !this.active) this.focusStone();
  }

  focusStone() {
    this.cancel();
    this.stone.setMode('grind');
    this.stone.canvas.focus({ preventScroll: true });
    this.options.onHint?.('벼루에서 방향키나 스페이스를 누르면 먹을 갑니다. 키를 놓으면 먹봉을 듭니다.');
  }

  key(event) {
    if (event.key === 'Escape' && this.active) { event.preventDefault(); this.cancel(); return; }
    if (event.key === 'Tab') { this.cancel(); return; }
    if (event.target === this.button && [' ', 'Enter'].includes(event.key)) {
      event.preventDefault();
      if (!event.repeat) this.focusStone();
    }
  }

  invalidate() { if (!this.frame && this.session && !this.destroyed) this.frame = requestAnimationFrame(this._tick); }

  tick(now) {
    this.frame = 0;
    const s = this.session;
    if (!s) return;
    if (s.phase === 'return') {
      const progress = ease((now - s.returnAt) / (this.reducedMotion ? 1 : 235));
      const gripOffset = (s.grip - .5) * s.returnDock.length;
      s.point = {
        x: mix(s.returnFrom.x, s.returnDock.x + Math.cos(s.returnDock.angle) * gripOffset, progress),
        y: mix(s.returnFrom.y, s.returnDock.y + Math.sin(s.returnDock.angle) * gripOffset, progress) - Math.sin(progress * Math.PI) * 8,
      };
      s.pose = s.returnPose * (1 - progress);
      s.dock = s.returnDock;
      if (progress >= 1) { this.finish(); return; }
    } else {
      this.place(now);
      s.lean += (s.desiredLean - s.lean) * .16;
    }
    this.draw();
    if (s.phase === 'return' || Math.abs(s.pose - s.poseTarget) > .001 || Math.abs(s.lean - s.desiredLean) > .0005) this.invalidate();
  }

  draw() {
    const s = this.session;
    if (!s) return;
    const ctx = this.ctx;
    const scale = clamp(this.stone.canvas.getBoundingClientRect().width / 480, .45, 1.5);
    const standing = s.pose;
    const length = mix(s.dock.length, 88 * scale, standing);
    const width = mix(s.dock.width, 25.5 * scale, standing);
    const angle = mix(s.dock.angle, -Math.PI / 2 - .12 + s.lean, standing);
    const along = -s.grip * length * (1 - standing);
    const air = s.contact ? 0 : 5 + standing * 5;
    this.overlay.style.transform = `translate3d(${s.point.x - 192}px,${s.point.y - 220}px,0)`;
    this.overlay.dataset.contact = String(s.contact);
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.clearRect(0, 0, 384, 320);
    ctx.save();
    ctx.translate(192, 220);
    if (standing > .05) {
      ctx.save();
      ctx.globalAlpha = standing;
      ctx.fillStyle = s.contact ? 'rgba(0,0,0,.53)' : 'rgba(0,0,0,.22)';
      ctx.shadowColor = 'rgba(0,0,0,.32)';
      ctx.shadowBlur = s.contact ? 3 : 9;
      ctx.beginPath();
      ctx.ellipse(1.4, 1.8, width * .53 + air * .25, (s.contact ? 2.2 : 4.3) * scale, -.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha *= .55;
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.moveTo(-width * .4, 2); ctx.lineTo(width * .5, 3);
      ctx.lineTo(width * .5 + 24 * scale, -length * .43); ctx.lineTo(-width * .3 + 18 * scale, -length * .48);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.translate(0, -air * (1 - standing * .35));
    ctx.rotate(angle);
    ctx.translate(along, 0);
    if (this.image?.complete && this.image.naturalWidth) {
      const iw = this.image.naturalWidth, ih = this.image.naturalHeight;
      const sx = iw * 32 / 2172, sy = ih * 181 / 724, sw = iw * 2128 / 2172, sh = ih * 379 / 724;
      // Only the exposed cut and side faces are added; the worn grain and
      // gilding remain the same material as the object resting on the desk.
      if (standing > .05) {
        ctx.save(); ctx.globalAlpha = standing;
        ctx.beginPath();
        ctx.moveTo(0, width / 2 - 1); ctx.lineTo(length, width / 2 - 1);
        ctx.lineTo(length + 2.4 * scale, width / 2 + 2.7 * scale); ctx.lineTo(2 * scale, width / 2 + 3 * scale);
        ctx.closePath(); ctx.clip();
        ctx.drawImage(this.image, sx, sy + sh * .68, sw, sh * .26, 0, width / 2 - 2, length + 3 * scale, 6 * scale);
        ctx.fillStyle = 'rgba(0,0,0,.46)'; ctx.fillRect(-1, width / 2 - 2, length + 6, 8 * scale);
        ctx.restore();
        ctx.save(); ctx.globalAlpha = standing;
        ctx.beginPath();
        ctx.moveTo(length - 1, -width / 2); ctx.lineTo(length + 2.7 * scale, -width / 2 + 2 * scale);
        ctx.lineTo(length + 2.4 * scale, width / 2 + 2.7 * scale); ctx.lineTo(length - 1, width / 2); ctx.closePath(); ctx.clip();
        ctx.drawImage(this.image, sx, sy + sh * .08, sw * .06, sh * .83, length - 1, -width / 2, 5 * scale, width + 3 * scale);
        ctx.fillStyle = 'rgba(10,10,8,.2)'; ctx.fillRect(length - 1, -width / 2, 6 * scale, width + 3 * scale);
        ctx.restore();
      }
      ctx.save();
      if (standing < .3) { ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 7; ctx.shadowOffsetX = 3; }
      ctx.drawImage(this.image, sx, sy, sw, sh, 0, -width / 2, length, width);
      ctx.restore();
      const wetness = this.stone.contactWetness || 0;
      if (standing > .4 && wetness > .015) {
        const wet = ctx.createLinearGradient(0, 0, length * .14, 0);
        wet.addColorStop(0, `rgba(0,0,0,${.45 * wetness})`); wet.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = wet; ctx.fillRect(0, -width * .47, length * .15, width * .94);
        if (s.contact) {
          ctx.strokeStyle = `rgba(140,144,128,${.12 * wetness})`; ctx.lineWidth = .45;
          ctx.beginPath(); ctx.moveTo(.6, -width * .4); ctx.lineTo(.4, width * .4); ctx.stroke();
        }
      }
    } else {
      ctx.fillStyle = '#20211d'; ctx.fillRect(0, -width / 2, length, width);
    }
    ctx.restore();
  }

  finish() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.session = null;
    this.overlay.hidden = true;
    this.button.classList.remove('inkstick-picked-up');
    this.button.dataset.grinding = 'idle';
    this.stone.canvas.dataset.grindingContact = 'false';
    document.body.classList.remove('grinding-by-hand');
  }

  cancel() {
    const s = this.session;
    if (!s) return;
    const wasActive = this.active;
    if (s.contact) this.stone.endGrinding();
    const pointer = s.pointerId;
    s.pointerId = null;
    if (pointer !== null && this.button.hasPointerCapture?.(pointer)) this.button.releasePointerCapture(pointer);
    this.finish();
    if (wasActive) this.options.onActiveChange?.(false);
  }

  destroy() {
    this.cancel();
    this.destroyed = true;
    this.button?.removeEventListener('pointerdown', this.handlers.down);
    this.button?.removeEventListener('click', this.handlers.click);
    this.button?.removeEventListener('blur', this.handlers.blur);
    this.button?.removeEventListener('lostpointercapture', this.handlers.lost);
    window.removeEventListener('pointerdown', this.handlers.press, { capture: true });
    window.removeEventListener('pointermove', this.handlers.move, { capture: true });
    window.removeEventListener('pointerup', this.handlers.up, { capture: true });
    window.removeEventListener('pointercancel', this.handlers.cancel, { capture: true });
    window.removeEventListener('keydown', this.handlers.key, { capture: true });
    window.removeEventListener('blur', this.handlers.blur);
    document.removeEventListener('visibilitychange', this.handlers.visibility);
    this.overlay.remove();
  }
}
