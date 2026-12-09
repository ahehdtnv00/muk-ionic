import test from 'node:test';
import assert from 'node:assert/strict';
import { createInkState, inkMetrics, addWaterToInk, grindInk, loadBrushFromInk, MAX_PIGMENT } from '../ink-state.js';

test('a dry stone cannot create usable ink from rubbing alone', () => {
  let state = createInkState();
  for (let i = 0; i < 40; i++) state = grindInk(state, { distance: 90, speed: 200, pressure: 1 });
  assert.equal(state.pigment, 0);
  assert.equal(inkMetrics(state).ready, false);
  assert.equal(loadBrushFromInk(state).ink, null);
});

test('water dilutes an existing ink mixture without adding or removing soot', () => {
  let state = addWaterToInk(createInkState());
  for (let i = 0; i < 12; i++) state = grindInk(state, { distance: 45, speed: 200, pressure: 0.7 });
  const before = inkMetrics(state);
  const afterState = addWaterToInk(state);
  const after = inkMetrics(afterState);
  assert.ok(before.concentration > 0.3);
  assert.equal(after.pigment, before.pigment);
  assert.ok(after.concentration < before.concentration);
  assert.equal(state.water, 0.18, 'input was not mutated');
});

test('normal deliberate rubbing becomes usable promptly and can reach dark ink', () => {
  let state = addWaterToInk(createInkState());
  // Roughly one second of deliberate pointer movement.
  for (let i = 0; i < 12; i++) state = grindInk(state, { distance: 20, speed: 240 });
  assert.equal(inkMetrics(state).ready, true);
  assert.ok(inkMetrics(state).concentration > 0.15);
  // A further five seconds builds pigment instead of relying on elapsed idle time.
  for (let i = 0; i < 60; i++) state = grindInk(state, { distance: 20, speed: 240 });
  assert.ok(inkMetrics(state).concentration > 0.95);
  const still = grindInk(state, { distance: 0, speed: 0 });
  assert.equal(still.pigment, state.pigment);
});

test('dipping transfers material proportionally and keeps the prepared concentration', () => {
  let state = addWaterToInk(createInkState());
  for (let i = 0; i < 15; i++) state = grindInk(state, { distance: 40 });
  const before = inkMetrics(state);
  const result = loadBrushFromInk(state);
  assert.ok(result.ink);
  assert.ok(result.state.water < state.water);
  assert.ok(result.state.pigment < state.pigment);
  assert.ok(Math.abs(inkMetrics(result.state).concentration - before.concentration) < 1e-12);
  assert.equal(result.ink.concentration, before.concentration);
  assert.ok(result.ink.wetness >= 0.55 && result.ink.wetness <= 0.97);
});

test('invalid inputs and extreme repeated mixing remain finite and bounded', () => {
  let state = createInkState();
  const bad = [NaN, Infinity, -Infinity, -500, 0, 1, 500000];
  for (let n = 0; n < 400; n++) {
    state = addWaterToInk(state, bad[n % bad.length]);
    state = grindInk(state, { distance: bad[(n + 1) % bad.length], speed: bad[(n + 2) % bad.length], pressure: bad[(n + 3) % bad.length] });
    const m = inkMetrics(state);
    for (const key of ['water', 'pigment', 'concentration', 'grindProgress', 'grindDistance']) assert.ok(Number.isFinite(m[key]), key);
    assert.ok(m.water >= 0 && m.water <= 1);
    assert.ok(m.pigment >= 0 && m.pigment <= MAX_PIGMENT);
    assert.ok(m.concentration >= 0 && m.concentration <= 1);
  }
});
