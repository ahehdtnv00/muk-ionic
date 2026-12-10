import test from 'node:test';
import assert from 'node:assert/strict';
import { TactileAudio } from '../tactile-audio.js';

class Param {
  value = 0;
  targets = [];
  setValueAtTime(v) { this.value = v; this.targets.push(v); }
  exponentialRampToValueAtTime(v) { this.targets.push(v); }
  setTargetAtTime(v) { this.targets.push(v); }
  cancelScheduledValues() {}
}
class Node {
  gain = new Param();
  frequency = new Param();
  Q = new Param();
  playbackRate = new Param();
  stopped = false;
  connect() {}
  disconnect() { this.disconnected = true; }
  start() { this.started = true; }
  stop() { this.stopped = true; }
}
class Context {
  static count = 0;
  state = 'suspended';
  currentTime = 1;
  sampleRate = 8000;
  destination = {};
  sources = [];
  constructor() { Context.count++; }
  async resume() { this.state = 'running'; }
  async suspend() { this.state = 'suspended'; }
  async close() { this.state = 'closed'; }
  createGain() { return new Node(); }
  createBiquadFilter() { return new Node(); }
  createBufferSource() { const n = new Node(); this.sources.push(n); return n; }
  createOscillator() { const n = new Node(); this.sources.push(n); return n; }
  createBuffer(channels, length) { const data = new Float32Array(length); return { getChannelData: () => data }; }
}

test('audio is gesture-unlocked, muted by default, and movement reuses voices', async () => {
  const saved = globalThis.AudioContext;
  globalThis.AudioContext = Context;
  const audio = new TactileAudio();
  try {
    audio.drop();
    audio.grind({ speed: 100, active: true });
    assert.equal(audio.context, null, 'drawing must not create audio before unlock');
    await audio.unlock();
    assert.equal(audio.getState().muted, true);
    assert.equal(audio.master.gain.value, 0);
    audio.setMuted(false);
    const sources = audio.context.sources.length;
    for (let i = 0; i < 80; i++) {
      audio.grind({ speed: i * 15, active: true });
      audio.brush({ speed: i * 15, pressure: 0.6, wetness: 0.5 });
    }
    assert.equal(audio.context.sources.length, sources, 'movement must not allocate new audio sources');
    assert.equal(audio.getState().brushing, true);
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.equal(audio.getState().brushing, false, 'brush must stop shortly after the last movement');
    assert.equal(audio.brushVoice.gain.gain.targets.at(-1), 0);
    assert.ok(audio.grindVoice.filter.frequency.targets.every(Number.isFinite));
    audio.grind({ speed: NaN, active: true });
    audio.brush({ speed: Infinity, pressure: NaN, wetness: -99 });
    assert.ok(audio.brushVoice.filter.frequency.targets.every(Number.isFinite));
  } finally {
    audio.destroy();
    globalThis.AudioContext = saved;
  }
});

test('mute stops one-shots and backgrounding suspends all sound', async () => {
  const saved = globalThis.AudioContext;
  globalThis.AudioContext = Context;
  const audio = new TactileAudio();
  try {
    await audio.unlock();
    audio.setMuted(false);
    audio.drop();
    audio.dip();
    assert.equal(audio.getState().activeOneShots, 3);
    const shots = [...audio._shots];
    audio.setMuted(true);
    assert.equal(audio.getState().activeOneShots, 0);
    assert.ok(shots.every(s => s.source.stopped && s.nodes.every(n => n.disconnected)));
    audio.setMuted(false);
    audio.grind({ speed: 600, active: true });
    audio._onPageHide();
    assert.equal(audio.getState().grinding, false);
    assert.equal(audio.context.state, 'suspended');
    audio.destroy();
    assert.equal(audio.context.state, 'closed');
    assert.ok(audio.context.sources.every(s => s.stopped));
  } finally {
    audio.destroy();
    globalThis.AudioContext = saved;
  }
});

test('stone friction follows movement, pressure, and wet contact without allocating per stroke', async () => {
  const saved = globalThis.AudioContext;
  globalThis.AudioContext = Context;
  const audio = new TactileAudio();
  try {
    await audio.unlock();
    audio.setMuted(false);
    const voices = audio.context.sources.length;
    audio.grind({ speed: 0, pressure: 1, active: true });
    assert.equal(audio.getState().grinding, false, 'stationary contact must not produce friction');
    audio.grind({ speed: 3, active: true });
    const slow = audio.grindVoice.gain.gain.targets.at(-1);
    audio.grind({ speed: 6, active: true });
    assert.ok(audio.grindVoice.gain.gain.targets.at(-1) > slow, 'very slow pointer movement must not be mistaken for full speed');

    audio.grind({ speed: 380, pressure: 0.2, resistance: 0.6, wetness: 0.5, active: true });
    const light = audio.grindVoice.gain.gain.targets.at(-1);
    audio.grind({ speed: 380, pressure: 0.9, resistance: 0.6, wetness: 0.5, active: true });
    assert.ok(audio.grindVoice.gain.gain.targets.at(-1) > light, 'pressing harder must increase friction');

    audio.grind({ speed: 380, pressure: 0.6, resistance: 0.6, wetness: 0.95, active: true });
    const wetFrequency = audio.grindVoice.filter.frequency.targets.at(-1);
    const wetBody = audio.grindBodyVoice.gain.gain.targets.at(-1);
    audio.grind({ speed: 380, pressure: 0.6, resistance: 0.6, wetness: 0.05, active: true });
    assert.ok(audio.grindVoice.filter.frequency.targets.at(-1) > wetFrequency, 'drier rubbing has more fine grain');
    assert.ok(audio.grindBodyVoice.gain.gain.targets.at(-1) < wetBody, 'wet contact has a softer, lower body');

    audio.grind({ speed: 600, pressure: NaN, resistance: Infinity, wetness: NaN, active: true });
    assert.ok(audio.grindVoice.gain.gain.targets.every(Number.isFinite));
    assert.ok(audio.grindVoice.soften.frequency.targets.every(frequency => frequency <= 1680));
    assert.equal(audio.context.sources.length, voices, 'both friction layers must be reused');

    audio.grind({ speed: 0, active: true });
    assert.equal(audio.getState().grinding, false);
    assert.equal(audio.grindVoice.gain.gain.targets.at(-1), 0);
    assert.equal(audio.grindBodyVoice.gain.gain.targets.at(-1), 0);
    audio.grind({ speed: 600, pressure: 0, active: true });
    assert.equal(audio.getState().grinding, false, 'lifting pressure must release the sound');
    audio.grind({ speed: 600, active: true });
    await new Promise(resolve => setTimeout(resolve, 110));
    assert.equal(audio.getState().grinding, false, 'a missed stop event must still release friction promptly');
  } finally {
    audio.destroy();
    globalThis.AudioContext = saved;
  }
});

test('water impacts vary with delivered water and remain bounded during a stream', async () => {
  const saved = globalThis.AudioContext;
  globalThis.AudioContext = Context;
  const audio = new TactileAudio();
  try {
    await audio.unlock();
    audio.setMuted(false);
    audio.drop({ amount: 0, impact: 1 });
    assert.equal(audio.getState().activeOneShots, 0, 'an empty dropper must be silent');
    audio.drop({ amount: 0.002, impact: 0.2 });
    const first = [...audio._shots][0];
    assert.equal(audio.getState().activeOneShots, 1, 'one water impact should use one short reusable buffer');
    audio.drop({ amount: 0.006, impact: 0.9 });
    assert.equal(audio.getState().activeOneShots, 1, 'same-frame parcels must not pile up audio voices');
    audio.context.currentTime += 0.1;
    audio.drop({ amount: 0.006, impact: 0.9 });
    const second = [...audio._shots][1];
    assert.ok(second.nodes[1].gain.value > first.nodes[1].gain.value, 'more water and a stronger impact must be audible');
    assert.notEqual(first.source.buffer, second.source.buffer, 'successive drops should not repeat one identical timbre');
    for (const buffer of audio.waterBuffers) {
      const samples = buffer.getChannelData(0);
      assert.ok(samples.every(value => Number.isFinite(value) && Math.abs(value) <= 1));
      assert.equal(Math.abs(samples[0]), 0, 'the water impact must start without a waveform discontinuity');
      assert.ok(Math.abs(samples.at(-1)) < 0.001, 'the damped impact must finish without a click');
      assert.ok(samples.some(value => Math.abs(value) > 0.05), 'the generated impact must contain a waveform');
    }
    for (let i = 0; i < 100; i++) {
      audio.context.currentTime += 0.1;
      audio.drop({ amount: 0.004, impact: 0.5 });
    }
    assert.ok(audio.getState().activeOneShots <= 10, 'continuous pouring must have a hard voice limit');
    const sources = [...audio._shots];
    for (const shot of sources) shot.source.onended();
    assert.equal(audio.getState().activeOneShots, 0);
    assert.ok(sources.every(shot => shot.nodes.every(node => node.disconnected)));
    audio.context.currentTime += 0.1;
    audio.drop();
    assert.equal(audio.getState().activeOneShots, 1, 'legacy drop() calls must still work');
  } finally {
    audio.destroy();
    globalThis.AudioContext = saved;
  }
});

test('absence of Web Audio leaves the app usable', async () => {
  const standard = globalThis.AudioContext;
  const legacy = globalThis.webkitAudioContext;
  globalThis.AudioContext = undefined;
  globalThis.webkitAudioContext = undefined;
  const audio = new TactileAudio();
  try {
    assert.equal(await audio.unlock(), false);
    audio.setMuted(false);
    assert.doesNotThrow(() => {
      audio.grind({ active: true, speed: 0.5 });
      audio.brush({ pressure: 0.5 });
      audio.drop();
      audio.dip();
      audio.destroy();
    });
  } finally {
    globalThis.AudioContext = standard;
    globalThis.webkitAudioContext = legacy;
    audio.destroy();
  }
});
