import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrushDynamics, advanceBrushDynamics, brushCentre } from '../brush-cursor.js';

test('working tip stays anchored through bending, compression and direction reversal', () => {
  for (const length of [43, 60, 76]) for (const bendX of [-24, 0, 24]) for (const bendY of [-8, 8]) {
    const tip = brushCentre(1, length, bendX, bendY);
    assert.ok(Math.abs(tip.x) < 1e-10 && Math.abs(tip.y) < 1e-10);
    const root = brushCentre(0, length, bendX, bendY);
    assert.equal(root.x, bendX); assert.equal(root.y, -length + bendY);
  }
});
test('elastic bundles settle without autonomous motion and wet tips cohere', () => {
  const wet = createBrushDynamics(), dry = createBrushDynamics();
  for (let i = 0; i < 600; i++) {
    advanceBrushDynamics(wet, { bendX: 14, bendY: 2, pressure: .6, wetness: 1, contact: false }, 1 / 60);
    advanceBrushDynamics(dry, { bendX: 14, bendY: 2, pressure: .6, wetness: 0, contact: false }, 1 / 60);
  }
  const span = state => Math.max(...state.tufts.map(t => t.x)) - Math.min(...state.tufts.map(t => t.x));
  assert.ok(span(dry) > span(wet) + 5);
  assert.ok(Math.abs(wet.x - 14) < .001 && Math.abs(wet.vx) < .001);
  for (let i = 0; i < 600; i++) advanceBrushDynamics(wet, { bendX: 0, bendY: 0, pressure: 0, wetness: 1, contact: false }, 1 / 60);
  assert.ok(Math.abs(wet.x) < .001 && Math.abs(wet.y) < .001);
  assert.ok(wet.tufts.every(t => Math.abs(t.x) < .001 && Math.abs(t.vx) < .001));
});
test('rapid direction changes and a suspended frame cannot destabilise the tuft', () => {
  const model = createBrushDynamics();
  for (let i = 0; i < 500; i++) {
    const sign = i % 2 ? 1 : -1;
    advanceBrushDynamics(model, { bendX: sign * 1e5, bendY: sign * 1e5, pressure: 50, wetness: i % 3, contact: true }, i % 7 ? 1 / 60 : 10);
    assert.ok(Number.isFinite(model.x) && Math.abs(model.x) <= 27);
    assert.ok(Number.isFinite(model.y) && Math.abs(model.y) <= 10);
    assert.ok(model.tufts.every(t => [t.x, t.y, t.vx, t.vy].every(Number.isFinite)));
  }
});
