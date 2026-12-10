/**
 * Quiet, gesture-unlocked sounds for ink, stone and paper.
 * Call unlock() from a pointer/key gesture. Starts muted; setMuted(false) enables
 * sound. grind() and brush() reuse filtered noise voices, while drop()/dip()
 * make short one-shots. No recordings, music, network, or microphone access.
 */
export class TactileAudio {
  constructor() {
    this.muted = true;
    this.context = null;
    this.master = null;
    this.destroyed = false;
    this.unlocked = false;
    this._grinding = false;
    this._brushing = false;
    this._voices = [];
    this._shots = new Set();
    this._timers = new Map();
    this._lastDropAt = -Infinity;
    this._dropIndex = 0;
    this._grindDistance = 0;
    this._lastGrindAt = null;
    this._document = typeof document === 'object' ? document : null;
    this._window = typeof window === 'object' ? window : null;
    this._onVisibility = () => {
      if (this._document?.hidden) this._silence(true);
    };
    this._onPageHide = () => this._silence(true);
    this._document?.addEventListener('visibilitychange', this._onVisibility);
    this._window?.addEventListener('pagehide', this._onPageHide);
  }

  async unlock() {
    if (this.destroyed || this._document?.hidden) return false;
    try {
      if (!this.context) {
        const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AudioContext) return false;
        this.context = new AudioContext({ latencyHint: 'interactive' });
        this._build();
      }
      if (this.context.state === 'closed') return false;
      if (this.context.state !== 'running') await this.context.resume();
      this.unlocked = this.context.state === 'running';
      this._smooth(this.master.gain, this.muted ? 0 : 0.025, 0.025);
      this._idle();
      return this.unlocked;
    } catch {
      // Disabled Web Audio, an interrupted gesture, or device failure must not
      // interrupt the painting experience.
      return false;
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.context || this.destroyed) return;
    if (this.muted) {
      this._silence(false);
      this._smooth(this.master.gain, 0, 0.018);
      this._later('mute', 100, () => this._suspend());
    } else {
      this._cancel('mute');
      this._smooth(this.master.gain, 0.025, 0.025);
    }
  }

  grind({ speed = 0, pressure = 0.5, resistance = 0.45, wetness = 0.55, active = false } = {}) {
    // Inkstone reports surface travel in pixels/second, including tiny values
    // near a stop. Do not reinterpret a slow value as normalized full speed.
    const motion = this._unit(Number.isFinite(speed) ? speed / 850 : 0);
    const force = this._unit(pressure, 0.5);
    // Holding the stick against the stone is silent. Friction only exists
    // while it travels, including when contact remains active between strokes.
    if (!active || motion < 0.003 || force < 0.005) {
      this._releaseGrind();
      return;
    }
    if (!this._ready()) return;
    const water = this._unit(wetness, 0.55);
    const drag = this._unit(resistance, 0.45);
    const dry = 1 - water;
    this._grinding = true;
    this._wake();
    const now = this.context.currentTime;
    const elapsed = this._lastGrindAt === null ? 1 / 60 : Math.max(0, Math.min(0.05, now - this._lastGrindAt));
    this._lastGrindAt = now;
    this._grindDistance += motion * elapsed * 23;
    // Irregular contact follows distance travelled, rather than an ambient
    // ticking loop. The low body conveys pressure; the finer grain conveys
    // dry resistance. Both stay below a soft low-pass to avoid a sharp hiss.
    const grain = 0.87 + Math.sin(this._grindDistance * 17.3) * 0.08 + Math.sin(this._grindDistance * 7.7 + 0.8) * 0.05;
    const work = Math.pow(motion, 0.66) * (0.24 + force * 0.76);
    this._smooth(this.grindVoice.filter.frequency, 270 + motion * 470 + dry * 170 + drag * 130, 0.025);
    this._smooth(this.grindVoice.filter.Q, 0.52 + drag * 0.34, 0.025);
    this._smooth(this.grindVoice.soften.frequency, 1000 + dry * 500 + motion * 180, 0.025);
    this._smooth(this.grindVoice.source.playbackRate, 0.48 + motion * 0.8 + dry * 0.15, 0.025);
    this._smooth(this.grindVoice.gain.gain, work * (0.18 + drag * 0.20 + dry * 0.14) * grain, 0.012);
    this._smooth(this.grindBodyVoice.filter.frequency, 135 + motion * 150 + drag * 80, 0.025);
    this._smooth(this.grindBodyVoice.source.playbackRate, 0.4 + motion * 0.65, 0.025);
    this._smooth(this.grindBodyVoice.gain.gain, work * (0.11 + water * 0.17) * (0.94 + grain * 0.06), 0.012);
    // A lost pointer event must not leave a stone-rubbing loop playing.
    this._later('grind', 85, () => this._releaseGrind());
  }

  brush({ speed = 0, pressure = 0.5, wetness = 0.5 } = {}) {
    if (!this._ready()) return;
    const motion = this._speed(speed);
    const force = this._unit(pressure, 0.5);
    const water = this._unit(wetness, 0.5);
    this._brushing = true;
    this._wake();
    // A dry brush is a little brighter; a wet brush remains soft and low.
    this._smooth(this.brushVoice.filter.frequency, 940 + (1 - water) * 920 + motion * 280, 0.018);
    this._smooth(this.brushVoice.gain.gain, (0.055 + motion * 0.18) * (0.36 + force * 0.64), 0.012);
    this._later('brush', 90, () => {
      this._brushing = false;
      this._smooth(this.brushVoice.gain.gain, 0, 0.02);
      this._idle();
    });
  }

  drop({ amount = 0.006, impact = 0.45 } = {}) {
    if (!this._ready()) return;
    const quantity = this._unit(amount, 0.006);
    if (quantity <= 0) return;
    const now = this.context.currentTime;
    // A tilted spout can deliver many tiny parcels in one animation frame.
    // Bound voices without delaying the impact sound away from its contact.
    if (now - this._lastDropAt < 0.045 || this._shots.size >= 10) return;
    this._lastDropAt = now;
    this._wake();
    const size = Math.sqrt(Math.min(1, quantity / 0.008));
    const strength = this._unit(impact, 0.45);
    const source = this.context.createBufferSource();
    source.buffer = this.waterBuffers[this._dropIndex++ % this.waterBuffers.length];
    source.playbackRate.value = 1.22 - size * 0.31 + strength * 0.06;
    const gain = this.context.createGain();
    gain.gain.value = (0.07 + size * 0.15) * (0.45 + strength * 0.55);
    source.connect(gain);
    gain.connect(this.master);
    this._trackShot(source, [source, gain]);
    source.start(now);
    source.stop(now + 0.24 / source.playbackRate.value + 0.01);
  }

  dip() {
    if (!this._ready()) return;
    this._wake();
    this._burst(0.17, 0.18, 720, 0.65);
    this._tone(270, 155, 0.15, 0.09, 'sine', 0.012);
  }

  getState() {
    return {
      muted: this.muted,
      unlocked: this.unlocked,
      available: Boolean(this.context),
      contextState: this.context?.state || 'uninitialized',
      grinding: this._grinding,
      brushing: this._brushing,
      activeOneShots: this._shots.size,
      destroyed: this.destroyed,
    };
  }

  destroy() {
    if (this.destroyed) return;
    this._silence(false);
    this.destroyed = true;
    for (const voice of this._voices) {
      try { voice.source.stop(); } catch {}
      for (const node of voice.nodes) {
        try { node.disconnect(); } catch {}
      }
    }
    this._voices.length = 0;
    try { this.master?.disconnect(); } catch {}
    if (this.context?.state !== 'closed') {
      try { this.context?.close()?.catch(() => {}); } catch {}
    }
    this._document?.removeEventListener('visibilitychange', this._onVisibility);
    this._window?.removeEventListener('pagehide', this._onPageHide);
  }

  _build() {
    const ctx = this.context;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.025;
    this.master.connect(ctx.destination);
    const length = Math.max(1, Math.round(ctx.sampleRate * 2));
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const samples = this.noise.getChannelData(0);
    let seed = 204628;
    let soft = 0;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const white = seed / 2147483648 - 1;
      soft = soft * 0.86 + white * 0.14;
      samples[i] = soft * 1.5 + white * 0.18;
    }
    this.grindVoice = this._noiseVoice(620, 0.7, 1500, 0);
    this.grindBodyVoice = this._noiseVoice(220, 0.55, 750, 0.37);
    this.brushVoice = this._noiseVoice(1500, 0.55, 3600, 0.71);
    // Short, irregular liquid impacts are generated once and reused. A muted
    // noise contact leads into a heavily damped, low liquid resonance; there
    // is no long oscillator sweep or identical electronic note on every drop.
    this.waterBuffers = Array.from({ length: 5 }, (_, index) => this._waterBuffer(index));
  }

  _waterBuffer(index) {
    const ctx = this.context;
    const duration = 0.24;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    const lowDecay = Math.exp(-2 * Math.PI * 330 / ctx.sampleRate);
    const softDecay = Math.exp(-2 * Math.PI * 1950 / ctx.sampleRate);
    const fundamental = 290 + index * 29;
    let seed = (64037 + index * 9319) >>> 0;
    let low = 0;
    let soft = 0;
    let phase = 0;
    for (let i = 0; i < samples.length; i++) {
      const time = i / ctx.sampleRate;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const white = seed / 2147483648 - 1;
      low = low * lowDecay + white * (1 - lowDecay);
      soft = soft * softDecay + white * (1 - softDecay);
      phase += 2 * Math.PI * fundamental * (1 + time * 0.32) / ctx.sampleRate;
      const contact = (soft - low) * Math.exp(-time * 65) * 0.54;
      const body = low * Math.exp(-time * 27) * 1.3;
      const bubble = Math.sin(phase) * Math.exp(-time * 58) * 0.21
        + Math.sin(phase * 1.73 + index * 0.7) * Math.exp(-time * 83) * 0.065;
      const envelope = (1 - Math.exp(-time * 1200)) * Math.min(1, (duration - time) / 0.025);
      samples[i] = (contact + body + bubble) * envelope;
    }
    return buffer;
  }

  _noiseVoice(frequency, q, lowpass, offset) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const soften = ctx.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.value = lowpass;
    soften.Q.value = 0.5;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter);
    filter.connect(soften);
    soften.connect(gain);
    gain.connect(this.master);
    source.start(0, offset);
    const voice = { source, filter, soften, gain, nodes: [source, filter, soften, gain] };
    this._voices.push(voice);
    return voice;
  }

  _tone(from, to, duration, volume, type = 'sine', delay = 0) {
    const ctx = this.context;
    const start = ctx.currentTime + delay;
    const source = ctx.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, start);
    source.frequency.exponentialRampToValueAtTime(to, start + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(gain);
    gain.connect(this.master);
    this._trackShot(source, [source, gain]);
    source.start(start);
    source.stop(start + duration + 0.025);
  }

  _burst(duration, volume, frequency, q) {
    const ctx = this.context;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    this._trackShot(source, [source, filter, gain]);
    source.start(now, 0.35);
    source.stop(now + duration + 0.025);
  }

  _trackShot(source, nodes) {
    const shot = { source, nodes };
    this._shots.add(shot);
    source.onended = () => {
      for (const node of nodes) {
        try { node.disconnect(); } catch {}
      }
      this._shots.delete(shot);
      if (!this.destroyed) this._idle();
    };
  }

  _ready() {
    return !this.destroyed && !this.muted && this.unlocked && Boolean(this.context)
      && this.context.state !== 'closed' && !this._document?.hidden;
  }

  _wake() {
    this._cancel('idle');
    if (this.context?.state === 'suspended') {
      try { this.context.resume().catch(() => {}); } catch {}
    }
  }

  _releaseGrind() {
    this._cancel('grind');
    this._grinding = false;
    this._lastGrindAt = null;
    if (this.grindVoice) this._smooth(this.grindVoice.gain.gain, 0, 0.012);
    if (this.grindBodyVoice) this._smooth(this.grindBodyVoice.gain.gain, 0, 0.012);
    this._idle();
  }

  _silence(suspend) {
    for (const timer of this._timers.values()) clearTimeout(timer);
    this._timers.clear();
    this._grinding = false;
    this._brushing = false;
    this._lastGrindAt = null;
    this._lastDropAt = -Infinity;
    if (this.grindVoice) this._smooth(this.grindVoice.gain.gain, 0, 0.015);
    if (this.grindBodyVoice) this._smooth(this.grindBodyVoice.gain.gain, 0, 0.015);
    if (this.brushVoice) this._smooth(this.brushVoice.gain.gain, 0, 0.015);
    for (const shot of this._shots) {
      shot.source.onended = null;
      try { shot.source.stop(); } catch {}
      for (const node of shot.nodes) {
        try { node.disconnect(); } catch {}
      }
    }
    this._shots.clear();
    if (suspend) this._suspend();
  }

  _suspend() {
    if (this.context?.state === 'running') {
      try { this.context.suspend().catch(() => {}); } catch {}
    }
  }

  _idle() {
    if (this.destroyed || !this.context) return;
    this._later('idle', 650, () => {
      if (!this._grinding && !this._brushing && this._shots.size === 0) this._suspend();
    });
  }

  _smooth(param, value, timeConstant) {
    if (!param || !this.context || this.context.state === 'closed') return;
    const now = this.context.currentTime;
    try {
      param.cancelScheduledValues(now);
      param.setTargetAtTime(value, now, timeConstant);
    } catch {}
  }

  _later(name, ms, fn) {
    this._cancel(name);
    const id = setTimeout(() => {
      this._timers.delete(name);
      if (!this.destroyed) fn();
    }, ms);
    id.unref?.();
    this._timers.set(name, id);
  }

  _cancel(name) {
    const id = this._timers.get(name);
    if (id !== undefined) clearTimeout(id);
    this._timers.delete(name);
  }

  _unit(value, fallback = 0) {
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
  }

  _speed(value) {
    // Accept normalized movement or the renderer's paper-pixels per second.
    if (!Number.isFinite(value)) return 0;
    return this._unit(value > 4 ? value / 850 : value);
  }
}
