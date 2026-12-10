import test from 'node:test';
import assert from 'node:assert/strict';
import { Inkstone } from '../inkstone.js';
import { InkFluid } from '../ink-fluid.js';
import { createInkState } from '../ink-state.js';
import { GrindRitual } from '../grind-ritual.js';

function stoneRig() {
  const stone = Object.create(Inkstone.prototype);
  const feedback = [];
  Object.assign(stone, {
    state: createInkState(), fluid: new InkFluid(), drops: [],
    active: false, directGrinding: false, externalGrinding: false,
    point: { x: 239, y: 179 }, target: { x: 239, y: 179 }, velocity: { x: 0, y: 0 },
    pointerId: null, brushPointer: null, brushContact: null, keyboardBrush: false,
    keyboardPhase: 0, pressure: .7, angle: -.12, lastEmit: 0, lastInput: 0,
    contactWetness: 0, lastGrindingSpeed: 0,
    stoneImage: {}, reducedMotion: false,
    canvas: { dataset: {}, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 400 }), focus() {} },
    options: { onGrinding: movement => feedback.push(movement) },
  });
  stone.invalidate = () => {};
  stone.hint = () => {};
  stone.emit = () => {};
  return { stone, feedback };
}

function ritualRig(stone) {
  const ritual = Object.create(GrindRitual.prototype);
  const activations = [];
  Object.assign(ritual, {
    stone, button: { dataset: {}, classList: { remove() {} }, hasPointerCapture: () => false },
    overlay: { hidden: false }, frame: 0,
    options: { onActiveChange: active => activations.push(active) },
    session: {
      phase: 'held', pointerId: 1, pointerType: 'mouse', pressed: true,
      latched: false, contact: false, everContact: false,
      point: { x: 239, y: 179 }, start: { x: 0, y: 0 }, travel: 30, started: 0,
      pose: 0, poseFrom: 0, poseTarget: 0, poseAt: 0,
      pressure: .7, grip: .5, dock: { x: 400, y: 380, angle: -.12, length: 160, width: 29 },
    },
    reducedMotion: false,
  });
  ritual.dock = () => ritual.session.dock;
  ritual.invalidate = () => {};
  return { ritual, activations };
}

function withDocument(callback) {
  const old = globalThis.document;
  globalThis.document = { body: { classList: { remove() {} } } };
  try { callback(); } finally { globalThis.document = old; }
}

test('an arriving external drop transfers material once without a second falling animation', () => {
  const { stone } = stoneRig();
  stone.addWater(.045, { x: 211, y: 205 }, { instant: true, impact: .6 });
  assert.equal(stone.drops.length, 0);
  assert.equal(stone.state.water, .045);
  assert.ok(Math.abs(stone.fluid.totals().water - .045) < 1e-12);
  assert.ok(stone.fluid.sample(211, 205).depth > .05);
  stone.flushDrops();
  assert.ok(Math.abs(stone.fluid.totals().water - .045) < 1e-12, 'flushing cannot deliver an already-landed drop again');
});

test('instant water respects available capacity and its impact affects fluid velocity', () => {
  const a = stoneRig().stone, b = stoneRig().stone;
  a.addWater(.045, { x: 239, y: 179 }, { instant: true, impact: 0 });
  b.addWater(.045, { x: 239, y: 179 }, { instant: true, impact: 1 });
  const kinetic = fluid => fluid.u.reduce((sum, u, i) => sum + u * u + fluid.v[i] ** 2, 0);
  assert.ok(kinetic(b.fluid) > kinetic(a.fluid));
  a.addWater(.95, { x: 239, y: 179 }, { instant: true });
  a.addWater(.05, { x: 239, y: 179 }, { instant: true });
  assert.equal(a.state.water, 1);
  assert.ok(Math.abs(a.fluid.totals().water - 1) < 1e-12);
});

test('legacy addWater still has one pending drop and delivers once', () => {
  const { stone } = stoneRig();
  stone.addWater(.045, { x: 239, y: 179 });
  assert.equal(stone.drops.length, 1);
  assert.equal(stone.fluid.totals().water, 0);
  stone.flushDrops();
  stone.flushDrops();
  assert.ok(Math.abs(stone.fluid.totals().water - .045) < 1e-12);
});

test('placing a stick on a dry bed never teleports to or borrows the distant wet reservoir', () => {
  const { stone } = stoneRig();
  stone.addWater(.045, { x: 239, y: 81 }, { instant: true });
  assert.equal(stone.beginGrinding({ x: 239, y: 310 }, { external: true }), true);
  assert.deepEqual(stone.point, { x: 239, y: 310 });
  for (let n = 0; n < 12; n++) stone.moveGrinding({ x: n % 2 ? 224 : 254, y: 310 }, .7, 100);
  assert.equal(stone.state.pigment, 0, 'global water quantity cannot wet a remote dry contact');
  assert.equal(stone.fluid.carriedWater, 0);
  assert.deepEqual(stone.point, { x: 224, y: 310 }, 'the physical end follows the hand even while dry');
});

test('sweeping through a real puddle picks up water, makes a local ink track and conserves mass', () => {
  const { stone } = stoneRig();
  stone.addWater(.045, { x: 239, y: 179 }, { instant: true });
  stone.beginGrinding({ x: 179, y: 179 }, { external: true });
  stone.moveGrinding({ x: 299, y: 179 }, .7, 400);
  assert.ok(stone.state.pigment > .001);
  assert.ok(stone.fluid.sample(245, 179).pigment > 0);
  assert.equal(stone.fluid.sample(239, 320).pigment, 0, 'a remote dry region does not receive a decorative stain');
  assert.ok(Math.abs(stone.fluid.totals().water - stone.state.water) < 1e-12);
  assert.ok(Math.abs(stone.fluid.totals().pigment - stone.state.pigment) < 1e-12);
  stone.endGrinding();
  assert.equal(stone.fluid.carriedWater, 0);
  assert.ok(Math.abs(stone.fluid.totals().water - .045) < 1e-12);
});

test('holding the stick still or lifting it cannot create more pigment between display frames', () => {
  const { stone, feedback } = stoneRig();
  stone.addWater(.045, { x: 239, y: 179 }, { instant: true });
  stone.beginGrinding({ x: 225, y: 179 }, { external: true });
  stone.moveGrinding({ x: 254, y: 179 }, .7, 140);
  const pigment = stone.state.pigment;
  for (let n = 1; n <= 40; n++) stone.advanceTool(.04, stone.lastInput + n * 100);
  assert.equal(stone.state.pigment, pigment);
  assert.equal(feedback.at(-1).speed, 0, 'still contact stops the friction sound');
  assert.equal(feedback.at(-1).active, true);
  assert.ok(feedback.some(event => event.speed > 0 && event.wetness > 0));
  stone.endGrinding();
  stone.moveGrinding({ x: 210, y: 179 }, .7, 100);
  assert.equal(stone.state.pigment, pigment);
  assert.equal(feedback.at(-1).active, false);
});

test('the carried tool does no work while lowering, hovering or moving outside the stone', () => {
  const { stone } = stoneRig();
  stone.addWater(.045, { x: 239, y: 179 }, { instant: true });
  const { ritual } = ritualRig(stone);
  ritual.place(0);
  ritual.place(85);
  assert.equal(stone.active, false, 'the visible air gap is also no material contact');
  ritual.place(160);
  assert.equal(stone.active, true);
  ritual.session.point.x = 254;
  ritual.place(210, 50);
  assert.ok(stone.state.pigment > 0);
  const pigment = stone.state.pigment;
  ritual.session.pressed = false;
  ritual.session.point.x = 215;
  ritual.place(260, 50);
  assert.equal(stone.active, false);
  assert.equal(stone.state.pigment, pigment, 'hovering across the puddle cannot grind');
  ritual.session.pressed = true;
  ritual.session.point = { x: 20, y: 200 };
  ritual.place(290);
  assert.equal(stone.active, false);
  assert.equal(ritual.button.dataset.grinding, 'held');
});

test('release and cancellation stop contact immediately, before the return animation', () => {
  withDocument(() => {
    const { stone } = stoneRig();
    stone.addWater(.045, { x: 239, y: 179 }, { instant: true });
    const { ritual, activations } = ritualRig(stone);
    ritual.place(0); ritual.place(160);
    assert.equal(stone.active, true);
    ritual.putDown();
    assert.equal(ritual.active, false);
    assert.equal(ritual.session.phase, 'return');
    assert.equal(stone.active, false);
    assert.deepEqual(activations, [false]);
    ritual.cancel();
    assert.equal(ritual.session, null);
    assert.equal(ritual.overlay.hidden, true);
    assert.deepEqual(activations, [false], 'return cancellation does not send duplicate owner changes');
  });
});

test('keyboard grinding remains available and key release stops contact', () => {
  const { stone } = stoneRig();
  stone.addWater(.045, { x: 239, y: 179 }, { instant: true });
  const event = { key: 'ArrowRight', repeat: false, preventDefault() {} };
  stone.key(event);
  assert.equal(stone.active, true);
  assert.equal(stone.directGrinding, false);
  for (let n = 0; n < 8; n++) stone.advanceTool(.016, 100 + n * 16);
  assert.ok(stone.state.pigment > 0);
  stone.keyUp(event);
  assert.equal(stone.active, false);
  assert.ok(Math.abs(stone.fluid.totals().water - stone.state.water) < 1e-12);
});
