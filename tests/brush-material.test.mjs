import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrushMaterial, brushMaterialMetrics, loadBrushMaterial, remainingBrushWater,
  advanceBrushMaterial, depositBrushMaterial } from '../brush-material.js';
import { brushResponse } from '../ink-math.js';

const ratio = c => .32 * c / (1 - c);
const dip = (s, water = .006, c = .5) => loadBrushMaterial(s,
  { transferredWater: water, transferredPigment: water * ratio(c) });
const mass = s => ({ water: s.bellyWater + s.tipWater, pigment: s.bellyPigment + s.tipPigment });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`);

function loadTimes(times, c = .5) {
  let s = createBrushMaterial();
  for (let i = 0; i < times; i++) s = dip(s, .006, c).material;
  return s;
}

function usableDistance(s) {
  let distance = 0;
  for (; distance < 30000; distance += 10) {
    s = depositBrushMaterial(s, { distance: 10, width: 40, pressure: .7, seconds: .025, speed: .4 }).material;
    if (brushMaterialMetrics(s).flow < .2) break;
  }
  return distance;
}

test('successive dips fill a finite belly and extend usable stroke distance', () => {
  const once = loadTimes(1), three = loadTimes(3), full = loadTimes(8);
  assert.ok(brushMaterialMetrics(three).fill > brushMaterialMetrics(once).fill * 2.8);
  assert.equal(brushMaterialMetrics(full).fill, 1);
  assert.ok(usableDistance(once) > 1800, 'one normal dip should survive several visible strokes');
  assert.ok(usableDistance(three) > usableDistance(once) * 2.5);
  assert.ok(usableDistance(full) > 9000);
  const rejected = dip(full);
  close(rejected.acceptedWater, 0); close(rejected.acceptedPigment, 0);
  close(mass(rejected.material).water, mass(full).water);
});

test('dilute refills mix stored masses and never erase the older ink', () => {
  const original = loadTimes(1, .7), before = mass(original);
  const result = dip(original, .006, .12), after = mass(result.material);
  close(after.water, before.water + result.acceptedWater);
  close(after.pigment, before.pigment + result.acceptedPigment);
  const oldTone = brushMaterialMetrics(original).concentration;
  const newTone = brushMaterialMetrics(result.material).concentration;
  assert.ok(newTone < oldTone && newTone > .12);
  const noMass = loadBrushMaterial(result.material, { concentration: .9, wetness: 1 });
  assert.deepEqual(noMass.material, result.material, 'colour metadata cannot refill material');
});

test('pale and dense full brushes are wet while their opacity and flow duration differ', () => {
  const light = loadTimes(8, .15), dark = loadTimes(8, .8);
  const lm = brushMaterialMetrics(light), dm = brushMaterialMetrics(dark);
  const a = brushResponse({ load: lm.load, wetness: lm.wetness, tipWetness: lm.tipWetness, concentration: lm.tipConcentration });
  const b = brushResponse({ load: dm.load, wetness: dm.wetness, tipWetness: dm.tipWetness, concentration: dm.tipConcentration });
  assert.ok(a.flow > .95 && b.flow > .95);
  assert.ok(b.opacity > a.opacity + .3);
  assert.ok(a.dryness < .02 && b.dryness < .02, 'fresh tips stay cohesive regardless of tone');
  assert.ok(Math.abs(usableDistance(light) - usableDistance(dark)) > 1000, 'viscosity must change the supply/consumption response');
});

test('short idle pauses preserve loading, long evaporation preserves pigment', () => {
  const initial = loadTimes(8, .6), before = mass(initial);
  const brief = advanceBrushMaterial(initial, 30), bm = brushMaterialMetrics(brief);
  assert.ok(bm.fill > .96 && bm.flow > .95);
  const aged = advanceBrushMaterial(initial, 3600), after = mass(aged);
  close(before.pigment, after.pigment);
  close(before.water, after.water + aged.evaporatedWater);
  assert.ok(after.water < before.water * .25);
});

test('paper deposition and capillary transfer conserve both materials', () => {
  let s = loadTimes(5, .55); const initial = mass(s);
  for (let i = 0; i < 650; i++) {
    s = depositBrushMaterial(s, { distance: 10, width: 18 + i % 40, pressure: .2 + (i % 8) / 10,
      seconds: .014, speed: .7 }).material;
    if (i % 40 === 0) s = advanceBrushMaterial(s, .8);
  }
  const final = mass(s);
  close(initial.water, final.water + s.depositedWater + s.evaporatedWater);
  close(initial.pigment, final.pigment + s.depositedPigment);
  for (const value of Object.values(s)) assert.ok(Number.isFinite(value) && value >= -1e-12);
});

test('the inkstone can request exactly the remaining water capacity at a new concentration', () => {
  let s = loadTimes(2, .3);
  const requested = remainingBrushWater(s, .75);
  const result = dip(s, requested, .75);
  close(result.acceptedWater, requested);
  close(result.rejectedWater, 0);
  close(brushMaterialMetrics(result.material).fill, 1);
});
