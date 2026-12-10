import test from 'node:test';
import assert from 'node:assert/strict';
import { BrushRitual } from '../brush-ritual.js';

function rig({ held = false, capacity = .1 } = {}) {
  const loads = [];
  let water = 0;
  const ritual = Object.create(BrushRitual.prototype);
  ritual.session = {
    phase: 'approach', held, direct: false, point: { x: 239, y: 179 },
    from: { x: 1200, y: 400 }, dock: { x: 1200, y: 400, scale: 1, angle: 7 },
    lastPosition: { x: 1200, y: 400 }, started: 0, last: 0,
    contactStarted: 0, minimumUntil: 710, pulse: 0, movedWater: 0,
  };
  ritual.screenPoint = () => ({ x: 1100, y: 410 });
  ritual.cursor = { update() {} };
  ritual.painter = {
    getLoadCapacity: () => Math.max(0, capacity - water),
    getState: () => ({ saturation: water / capacity, load: water / capacity, tipWetness: water ? 1 : 0 }),
  };
  ritual.stone = {
    getState: () => ({ concentration: .5, ready: true }),
    setBrushContact() {},
    dip({ duration, maxWater }) {
      const amount = Math.min(maxWater, duration * .01);
      water += amount;
      loads.push({ duration, amount });
      return { transferredWater: amount };
    },
  };
  ritual.finish = () => { ritual.session = null; };
  ritual._tick = () => {};
  return { ritual, loads, water: () => water };
}

test('a short dip still transfers ink when animation frames arrive slowly', () => {
  const previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  try {
    for (const frames of [[0, 250, 500, 750, 1000, 1250, 1500], [0, 800, 1000, 1200, 1400, 1800]]) {
      const { ritual, loads, water } = rig();
      for (const now of frames) ritual.tick(now);
      assert.ok(loads.length > 0, 'visible dipping must actually transfer material');
      assert.ok(water() >= .0028, 'minimum soaking starts at contact, after approach');
      assert.equal(ritual.session, null, 'the brush eventually returns to its rest');
    }
  } finally { globalThis.requestAnimationFrame = previous; }
});

test('a held soak uses elapsed contact time independently of display frame rate', () => {
  const previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  try {
    const amounts = [];
    for (const step of [20, 250, 1000]) {
      const { ritual, water } = rig({ held: true });
      ritual.tick(310);
      for (let t = step; t < 2000; t += step) ritual.tick(310 + t);
      ritual.session.held = false;
      ritual.tick(2310);
      amounts.push(water());
      assert.ok(Math.abs(water() - .02) < 1e-9, 'two seconds in the ink supplies two seconds of material');
    }
    assert.ok(Math.max(...amounts) - Math.min(...amounts) < 1e-9);
  } finally { globalThis.requestAnimationFrame = previous; }
});
