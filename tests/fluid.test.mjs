import test from 'node:test';
import assert from 'node:assert/strict';
import { InkFluid } from '../ink-fluid.js';

const settle = (fluid, frames = 240) => { for (let n = 0; n < frames; n++) fluid.step(1 / 60); };
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} should equal ${b}`);

test('pressure-driven flow and stirring conserve both water and soot', () => {
  const fluid = new InkFluid();
  fluid.addWater(.18);
  fluid.addPigment(.024, 235, 82);
  for (let n = 0; n < 300; n++) {
    fluid.stir(239 + Math.cos(n * .06) * 35, 81 + Math.sin(n * .06) * 20, Math.sin(n * .06) * 350, Math.cos(n * .06) * 200, .8, 1 / 60);
    fluid.step(1 / 60);
  }
  close(fluid.totals().water, .18);
  close(fluid.totals().pigment, .024);
  fluid.removeFraction(.8);
  close(fluid.totals().water, .144);
  close(fluid.totals().pigment, .0192);
});

test('a larger amount occupies more of the physical reservoir without creating pigment', () => {
  const fluid = new InkFluid();
  fluid.addWater(.045);
  settle(fluid, 300);
  const small = fluid.totals();
  fluid.addWater(.18);
  settle(fluid, 300);
  const large = fluid.totals();
  assert.ok(large.wetCells > small.wetCells * 1.5);
  close(large.water, .225);
  assert.equal(large.pigment, 0);
});

test('the ink cloud is transported by the tool wake instead of changing the whole basin at once', () => {
  const fluid = new InkFluid();
  fluid.addWater(.24);
  settle(fluid, 300);
  fluid.addPigment(.005, 220, 81);
  const center = () => {
    let sum = 0, x = 0;
    for (let j = 0; j < fluid.rows; j++) for (let i = 0; i < fluid.columns; i++) {
      const soot = fluid.p[j * fluid.columns + i];
      sum += soot; x += i * soot;
    }
    return x / sum;
  };
  const before = center();
  assert.ok(fluid.sample(220, 81).concentration > fluid.sample(280, 81).concentration);
  for (let n = 0; n < 120; n++) { fluid.stir(226, 81, 200, 0, .9, 1 / 60); fluid.step(1 / 60); }
  assert.ok(center() > before + 4);
  close(fluid.totals().pigment, .005);
});

test('a wet inkstick transfers finite liquid onto the dry bed and returns what it still carries', () => {
  const fluid = new InkFluid();
  fluid.addWater(.1);
  settle(fluid, 180);
  fluid.addPigment(.01, 239, 81);
  assert.equal(fluid.sample(239, 206).depth, 0);
  fluid.pickUp(239, 81);
  assert.ok(fluid.carriedWater > 0);
  for (let n = 0; n < 30; n++) fluid.wetContact(239, 90 + n * 4, 4);
  fluid.releaseTool(239, 206);
  assert.ok(fluid.sample(239, 206).depth > 0);
  assert.equal(fluid.carriedWater, 0);
  assert.equal(fluid.carriedPigment, 0);
  close(fluid.totals().water, .1);
  close(fluid.totals().pigment, .01);
});

test('strong impulses remain finite, nonnegative and inside the stone', () => {
  const fluid = new InkFluid({ columns: 40, rows: 56 });
  fluid.addWater(.8);
  fluid.addPigment(.3, 239, 81);
  for (let n = 0; n < 200; n++) {
    fluid.stir(140 + n % 190, 40 + n % 300, 1e8, -1e8, 1, .3);
    fluid.step(n % 2 ? 1 : 1 / 60);
  }
  for (let n = 0; n < fluid.length; n++) {
    for (const field of ['h', 'p', 'u', 'v']) assert.ok(Number.isFinite(fluid[field][n]), field);
    assert.ok(fluid.h[n] >= 0 && fluid.p[n] >= 0);
    if (!fluid.mask[n]) { assert.equal(fluid.h[n], 0); assert.equal(fluid.p[n], 0); }
  }
  close(fluid.totals().water, .8);
  close(fluid.totals().pigment, .3);
  fluid.reset();
  assert.deepEqual(fluid.totals(), { water: 0, pigment: 0, wetCells: 0, energy: 0 });
});

test('a dose on the grinding land can be found for dipping without mistaking dry stone for water', () => {
  const fluid = new InkFluid();
  const emptyPoint = fluid.wettestPoint();
  assert.equal(fluid.sample(emptyPoint.x, emptyPoint.y).depth, 0);
  fluid.addWater(.045, 239, 179);
  settle(fluid, 180);
  const point = fluid.wettestPoint();
  assert.ok(point.y > 120, 'the first water is on the land, not an unrelated fixed well coordinate');
  assert.ok(fluid.sample(point.x, point.y).depth > .012);
  close(fluid.totals().water, .045);
});
