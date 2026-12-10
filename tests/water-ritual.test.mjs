import test from 'node:test';
import assert from 'node:assert/strict';
import { WaterFlow, WaterRitual, waterPourRate, waterFlight } from '../water-ritual.js';

const close = (actual, expected, precision = 1e-10) => assert.ok(Math.abs(actual - expected) < precision, `${actual} != ${expected}`);

test('the meniscus stays closed upright, then opens from sparse drops to a fine pour', () => {
  for (const tilt of [-20, 0, 10, 18]) assert.equal(waterPourRate(tilt), 0);
  assert.ok(waterPourRate(24) > 0);
  assert.ok(waterPourRate(40) > waterPourRate(24));
  assert.ok(waterPourRate(68) > waterPourRate(40));
  close(waterPourRate(68), .095);
  close(waterPourRate(90), .095);
});

test('held flow and its remainder are conserved at fast, slow and suspended frame rates', () => {
  const results = [];
  for (const step of [1000 / 60, 250, 1000, 8000]) {
    const parcels = [];
    const flow = new WaterFlow(parcel => parcels.push(parcel));
    const rate = waterPourRate(49);
    flow.set(0, rate, { tag: 'held' });
    for (let now = step; now < 2337; now += step) flow.advance(now);
    flow.stop(2337);
    close(flow.total, rate * 2.337);
    close(parcels.reduce((sum, parcel) => sum + parcel.amount, 0), rate * 2.337);
    assert.equal(flow.remainder, 0);
    assert.ok(parcels.every(parcel => parcel.at > 0 && parcel.at <= 2337 + 1e-8));
    const before = flow.total;
    flow.advance(12000);
    flow.stop(13000);
    close(flow.total, before);
    results.push(parcels.map(parcel => ({ amount: parcel.amount, at: parcel.at })));
  }
  for (const parcels of results) {
    assert.equal(parcels.length, results[0].length);
    parcels.forEach((parcel, i) => {
      close(parcel.amount, results[0][i].amount);
      close(parcel.at, results[0][i].at, 1e-7);
    });
  }
});

test('tilt changes and closing are accounted at the input event, without waiting for a frame', () => {
  const parcels = [];
  const flow = new WaterFlow(parcel => parcels.push(parcel));
  const a = waterPourRate(28), b = waterPourRate(61);
  flow.set(0, 0, { tag: 'upright' });
  flow.set(500, a, { tag: 'slight' });
  flow.set(941, b, { tag: 'steep' });
  flow.set(1587, 0, { tag: 'closed' });
  const expected = .441 * a + .646 * b;
  close(flow.total, expected);
  flow.advance(20000);
  close(flow.total, expected);
  assert.ok(parcels.length > 2);
  assert.ok(parcels.every(parcel => parcel.context.tag !== 'closed' && parcel.context.tag !== 'upright'));
});

test('water follows gravity from its spout and reaches the recorded point exactly at its deadline', () => {
  const flight = waterFlight({ x: 112, y: 204 }, 43, .8, waterPourRate(49));
  const t = flight.seconds;
  close(flight.origin.x + flight.vx * t, flight.hit.x);
  close(flight.origin.y + flight.vy * t + .5 * flight.gravity * t * t, flight.hit.y);
  assert.ok(t > .1 && t < .4);
  assert.ok(flight.hit.y > flight.origin.y);
  assert.ok(flight.impact > 0 && flight.impact <= 1);
});

function landingRig() {
  const calls = [];
  const ritual = Object.create(WaterRitual.prototype);
  let water = 0;
  Object.assign(ritual, {
    stone: {
      getState: () => ({ water }),
      addWater(amount, point, options) {
        water += amount;
        calls.push({ amount, point, options });
        return { water };
      },
    },
    flights: [], impacts: [], delivered: 0, soundAmount: 0, soundImpact: 0,
    lastSound: -Infinity, flow: { rate: 0 }, destroyed: false,
  });
  const geometry = waterFlight({ x: 100, y: 200 }, 45, 1, .03);
  const parcel = { ...geometry, amount: .0024, at: 100, arrives: 100 + geometry.seconds * 1000, point: { x: 239, y: 180 }, inside: true, scale: 1 };
  return { ritual, parcel, calls, water: () => water };
}

test('a released or cancelled parcel lands once, and never before the real flight ends', () => {
  const { ritual, parcel, calls, water } = landingRig();
  ritual.flights.push(parcel);
  // The session has already ended; detached fluid is still physical material.
  ritual.session = null;
  ritual.settle(parcel.arrives - .01);
  assert.equal(water(), 0);
  assert.equal(ritual.flights.length, 1);
  ritual.settle(parcel.arrives);
  close(water(), parcel.amount);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.instant, true);
  assert.deepEqual(calls[0].point, parcel.point);
  ritual.settle(parcel.arrives + 1000);
  assert.equal(calls.length, 1);
  close(ritual.delivered, parcel.amount);
});

test('water that misses the stone cannot increase its water or pigment mass', () => {
  const { ritual, parcel, calls } = landingRig();
  ritual.flights.push({ ...parcel, inside: false });
  ritual.settle(parcel.arrives + 1);
  assert.equal(calls.length, 0);
  assert.equal(ritual.delivered, 0);
  assert.equal(ritual.flights.length, 0);
});

test('one long pointer segment still finds the stone entry before the final hand position', () => {
  const ritual = Object.create(WaterRitual.prototype);
  ritual.stone = {
    position: ({ clientX, clientY }) => ({ x: clientX, y: clientY }),
    inside: point => point.x >= 100 && point.x <= 200 && point.y >= 200 && point.y <= 400,
  };
  const found = ritual.entry({ x: 120, y: 50 }, { x: 160, y: 320 });
  assert.ok(found);
  assert.ok(found.y >= 200 && found.y < 205);
  assert.ok(320 - found.y > 110, 'the downward part after entry is retained for tilt');
});
