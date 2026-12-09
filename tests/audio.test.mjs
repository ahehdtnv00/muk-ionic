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
    assert.equal(audio.getState().activeOneShots, 5);
    const shots = [...audio._shots];
    audio.setMuted(true);
    assert.equal(audio.getState().activeOneShots, 0);
    assert.ok(shots.every(s => s.source.stopped && s.nodes.every(n => n.disconnected)));
    audio.setMuted(false);
    audio.grind({ speed: 0.7, active: true });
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
