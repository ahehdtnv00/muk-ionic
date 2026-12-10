import test from 'node:test';
import assert from 'node:assert/strict';
import { createInkState, inkMetrics, addWaterToInk, grindInk, loadBrushFromInk, MAX_PIGMENT, WATER_DROP } from '../ink-state.js';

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
  assert.equal(state.water, WATER_DROP, 'input was not mutated');
});

test('water amount changes dilution continuously even when the mixture is very dark', () => {
  const dense = { ...createInkState(), water: 0.045, pigment: 0.6 };
  const initial = inkMetrics(dense);
  const smallPour = inkMetrics(addWaterToInk(dense, 0.045));
  const largePour = inkMetrics(addWaterToInk(dense, 0.36));
  assert.ok(initial.concentration > 0.97 && initial.concentration < 1);
  assert.ok(smallPour.concentration < initial.concentration - 0.01);
  assert.ok(largePour.concentration < smallPour.concentration - 0.1);
  assert.equal(smallPour.ratio, initial.ratio / 2);
  assert.equal(largePour.pigment, dense.pigment);
  assert.ok(largePour.viscosity < smallPour.viscosity);
  assert.ok(largePour.resistance < smallPour.resistance);
});

test('pouring accepts a measured quantity and a full basin retains its existing soot', () => {
  const original = { ...createInkState(), water: 0.94, pigment: 0.2 };
  const smallPour = addWaterToInk(original, 0.01);
  assert.ok(Math.abs(smallPour.water - 0.95) < 1e-12);
  assert.equal(smallPour.pigment, original.pigment);
  const full = addWaterToInk(original, 0.4);
  assert.equal(full.water, 1);
  assert.equal(full.pigment, original.pigment);
  assert.equal(addWaterToInk(full, 0.05).water, 1);
  assert.equal(original.water, 0.94);
});

test('normal deliberate rubbing becomes usable promptly and can reach dark ink', () => {
  let state = addWaterToInk(createInkState());
  // Roughly one second of deliberate pointer movement.
  for (let i = 0; i < 12; i++) state = grindInk(state, { distance: 20, speed: 240 });
  assert.equal(inkMetrics(state).ready, true);
  assert.ok(inkMetrics(state).concentration > 0.15);
  // A further five seconds darkens the mixture without a hard black plateau.
  for (let i = 0; i < 60; i++) state = grindInk(state, { distance: 20, speed: 240 });
  const sixSeconds = inkMetrics(state).concentration;
  assert.ok(sixSeconds > 0.65 && sixSeconds < 0.85);
  for (let i = 0; i < 108; i++) state = grindInk(state, { distance: 20, speed: 240 });
  assert.ok(inkMetrics(state).concentration > sixSeconds + 0.04);
  assert.ok(inkMetrics(state).concentration < .98);
  const still = grindInk(state, { distance: 0, speed: 0 });
  assert.equal(still.pigment, state.pigment);
});

test('abrasion needs movement, pressure and wet contact, and responds to applied work', () => {
  const state = addWaterToInk(createInkState());
  const common = { distance: 90, speed: 180, pressure: 0.7, contactWetness: 1 };
  for (const inactive of [{ distance: 0 }, { pressure: 0 }, { contact: 0 }, { contactWetness: 0 }, { friction: 0 }]) {
    assert.equal(grindInk(state, { ...common, ...inactive }).pigment, 0);
  }
  const light = grindInk(state, { ...common, pressure: 0.15 });
  const firm = grindInk(state, { ...common, pressure: 0.9 });
  const skimming = grindInk(state, { ...common, speed: 2500 });
  const normal = grindInk(state, common);
  const almostDry = grindInk(state, { ...common, contactWetness: 0.01 });
  assert.ok(firm.pigment > light.pigment * 2);
  assert.ok(normal.pigment > skimming.pigment);
  assert.ok(almostDry.pigment < normal.pigment * 0.05);
  assert.ok(firm.grindWork > light.grindWork);
  assert.equal(firm.water, state.water, 'rubbing does not invent or consume water');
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
  assert.ok(Math.abs(result.state.water + result.ink.transferredWater - state.water) < 1e-12);
  assert.ok(Math.abs(result.state.pigment + result.ink.transferredPigment - state.pigment) < 1e-12);
});

test('soaking accumulates a measured amount over contact time and respects the remaining brush capacity', () => {
  const state = { ...createInkState(), water: .2, pigment: .05 };
  const short = loadBrushFromInk(state, { duration: .2, maxWater: .028 });
  const long = loadBrushFromInk(state, { duration: .8, maxWater: .028 });
  assert.ok(Math.abs(long.ink.transferredWater - short.ink.transferredWater * 4) < 1e-12);
  let rolling = state, water = 0, pigment = 0;
  for (let i = 0; i < 8; i++) {
    const next = loadBrushFromInk(rolling, { duration: .1, maxWater: .028 - water });
    rolling = next.state;
    water += next.ink?.transferredWater || 0;
    pigment += next.ink?.transferredPigment || 0;
  }
  assert.ok(Math.abs(water - long.ink.transferredWater) < 1e-12, 'frame-sized pulses preserve the same uptake');
  assert.ok(Math.abs(rolling.water + water - state.water) < 1e-12);
  assert.ok(Math.abs(rolling.pigment + pigment - state.pigment) < 1e-12);
  const nearlyFull = loadBrushFromInk(state, { duration: 2, maxWater: .0003 });
  assert.equal(nearlyFull.ink.transferredWater, .0003);
  for (const options of [{ duration: 0 }, { maxWater: 0 }, { contact: 0 }, { maxWater: -1 }, { duration: NaN }]) {
    const none = loadBrushFromInk(state, options);
    assert.equal(none.ink, null);
    assert.equal(none.state.water, state.water);
    assert.equal(none.state.pigment, state.pigment);
  }
});

test('thicker ink enters the brush more slowly but transfers more pigment per unit water', () => {
  const dilute = { ...createInkState(), water: .2, pigment: .01 };
  const dense = { ...dilute, pigment: .2 };
  const a = loadBrushFromInk(dilute, { duration: .6 });
  const b = loadBrushFromInk(dense, { duration: .6 });
  assert.ok(a.ink.transferredWater > b.ink.transferredWater);
  assert.ok(b.ink.transferredPigment > a.ink.transferredPigment * 8);
  assert.ok(Math.abs(b.ink.transferredPigment / b.ink.transferredWater - dense.pigment / dense.water) < 1e-12);
});

test('invalid inputs and extreme repeated mixing remain finite and bounded', () => {
  let state = createInkState();
  const bad = [NaN, Infinity, -Infinity, -500, 0, 1, 500000];
  for (let n = 0; n < 400; n++) {
    state = addWaterToInk(state, bad[n % bad.length]);
    state = grindInk(state, { distance: bad[(n + 1) % bad.length], speed: bad[(n + 2) % bad.length], pressure: bad[(n + 3) % bad.length] });
    const m = inkMetrics(state);
    for (const key of ['water', 'pigment', 'concentration', 'ratio', 'solidsFraction', 'viscosity', 'resistance', 'grindProgress', 'grindDistance', 'grindWork']) assert.ok(Number.isFinite(m[key]), key);
    assert.ok(m.water >= 0 && m.water <= 1);
    assert.ok(m.pigment >= 0 && m.pigment <= MAX_PIGMENT);
    assert.ok(m.concentration >= 0 && m.concentration <= 1);
  }
});
