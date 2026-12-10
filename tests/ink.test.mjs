import test from 'node:test';
import assert from 'node:assert/strict';
import { brushResponse, consumeInk, mousePressure, angleToward, resampleSegment, randomFromSeed, evaporateBrush, mapCanvasPoint } from '../ink-math.js';

test('pressure opens bristles and fast movement narrows them', () => {
  const low = brushResponse({ pressure: .1, speed: .2 });
  const high = brushResponse({ pressure: .9, speed: .2 });
  const fast = brushResponse({ pressure: .9, speed: 4 });
  assert.ok(high.width > low.width * 2);
  assert.ok(fast.width < high.width);
  assert.ok(mousePressure(4) < mousePressure(.1));
});

test('ink is depleted by painted distance and width without becoming negative', () => {
  const thin = consumeInk(1, 1000, 12, .6, .5);
  const wide = consumeInk(1, 1000, 60, .6, .5);
  assert.ok(wide < thin);
  let stepped = 1;
  for (let i = 0; i < 100; i++) stepped = consumeInk(stepped, 10, 32, .6, .5);
  assert.ok(Math.abs(stepped - consumeInk(1, 1000, 32, .6, .5)) < 1e-12);
  assert.equal(consumeInk(.1, 100000, 70), 0);
});

test('dilution and a depleted brush produce lighter, more broken marks', () => {
  const full = brushResponse({ load: 1, concentration: .9, wetness: .7 });
  const diluted = brushResponse({ load: 1, concentration: .2, wetness: .7 });
  const dry = brushResponse({ load: .1, concentration: .9, wetness: .2 });
  assert.ok(full.opacity > diluted.opacity);
  assert.ok(full.opacity > dry.opacity);
  assert.ok(dry.dryness > full.dryness);
  assert.equal(brushResponse({ load: 0 }).opacity, 0);
});

test('stylus direction turns through the shortest arc rather than flipping', () => {
  const result = angleToward(Math.PI - .03, -Math.PI + .03, .1);
  assert.ok(Math.abs(result - (Math.PI + .03)) < 1e-10);
  assert.ok(Math.abs(angleToward(0, Math.PI, .2)) <= .2);
});

test('resampling retains endpoints and bounds work for large pointer jumps', () => {
  const from = { x: 0, y: 0 }, to = { x: 1000, y: 1000 };
  const samples = resampleSegment(from, to, 2, 70);
  assert.equal(samples.length, 70);
  assert.deepEqual(samples.at(-1), { x: 1000, y: 1000, t: 1 });
  assert.equal(resampleSegment(from, { x: NaN, y: 2 }).length, 0);
});

test('material randomness is deterministic and malformed pressure stays finite', () => {
  const a = randomFromSeed(42), b = randomFromSeed(42);
  for (let i = 0; i < 50; i++) assert.equal(a(), b());
  for (const value of Object.values(brushResponse({ pressure: NaN, size: Infinity, speed: -20 }))) assert.ok(Number.isFinite(value));
});

test('fast mouse input keeps a cohesive brush instead of collapsing into a thin rail', () => {
  const slow = brushResponse({ size: 45, pressure: mousePressure(.2), speed: .2 });
  const fast = brushResponse({ size: 45, pressure: mousePressure(6), speed: 6 });
  assert.ok(fast.width > slow.width * .7);
  assert.ok(fast.width > 25);
});

test('a fully aged brush retains pigment but cannot deposit ink without water', () => {
  const wet = brushResponse({ load: 1, wetness: .7, concentration: .9 });
  const nearlyDry = brushResponse({ load: 1, wetness: .05, concentration: .9 });
  const dry = brushResponse({ load: 1, wetness: evaporateBrush(.7, 3600), concentration: .9 });
  assert.ok(evaporateBrush(.7, 30) > .65, 'a short pause must not empty the brush');
  assert.ok(nearlyDry.opacity < wet.opacity * .4);
  assert.ok(nearlyDry.dryness > wet.dryness);
  assert.equal(dry.load, 1);
  assert.equal(dry.wetness, 0);
  assert.equal(dry.opacity, 0);
  assert.equal(dry.flow, 0);
});

test('inverse rotation maps a tilted CSS canvas to the correct drawing point', () => {
  const rotation = -.6, a = rotation * Math.PI / 180;
  const width = 900, height = 562.5, center = { x: 700, y: 420 };
  const bw = width * Math.cos(a) + height * Math.abs(Math.sin(a));
  const bh = height * Math.cos(a) + width * Math.abs(Math.sin(a));
  const localX = width * (.2 - .5), localY = height * (.7 - .5);
  const p = mapCanvasPoint({
    clientX: center.x + localX * Math.cos(a) - localY * Math.sin(a),
    clientY: center.y + localX * Math.sin(a) + localY * Math.cos(a),
    rect: { left: center.x - bw / 2, top: center.y - bh / 2, width: bw, height: bh }, width, height, rotation
  });
  assert.ok(Math.abs(p.x - 320) < 1e-8);
  assert.ok(Math.abs(p.y - 700) < 1e-8);
  assert.equal(p.inside, true);
});
