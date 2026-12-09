import test from 'node:test';
import assert from 'node:assert/strict';
import { createPaperEdge, paperContains } from '../paper-edge.js';

test('both papers preserve the writing and seal area while their outer margin stays transparent', () => {
  for (const kind of ['hanji', 'smooth']) {
    const edge = createPaperEdge(1600, 1000, kind);
    for (const [x, y] of [[32, 32], [800, 500], [1568, 968], [1450, 845], [1558, 953]]) {
      assert.equal(paperContains(edge, x, y), true, `${kind}: writing area at ${x},${y}`);
    }
    for (const [x, y] of [[0, 500], [800, 0], [1600, 500], [800, 1000], [2, 2], [1598, 998], [-1, 500]]) {
      assert.equal(paperContains(edge, x, y), false, `${kind}: transparent border at ${x},${y}`);
    }
    assert.equal(paperContains(edge, NaN, 500), false);
    assert.equal(paperContains(edge, 500, Infinity), false);
  }
});

test('deckled geometry and its projecting fibres fit the same PNG at different resolutions', () => {
  for (const [width, height] of [[1600, 1000], [800, 500], [320, 200]]) {
    for (const kind of ['hanji', 'smooth']) {
      const edge = createPaperEdge(width, height, kind);
      const coords = edge.points.concat(edge.fibers.flatMap(f => [{ x: f.x, y: f.y }, { x: f.cx, y: f.cy }, { x: f.ex, y: f.ey }]));
      assert.ok(coords.every(p => Number.isFinite(p.x) && Number.isFinite(p.y) && p.x > 0 && p.y > 0 && p.x < width && p.y < height));
      let twiceArea = 0;
      edge.points.forEach((p, i) => { const q = edge.points[(i + 1) % edge.points.length]; twiceArea += p.x * q.y - q.x * p.y; });
      assert.ok(twiceArea / 2 > width * height * .96, 'edge wear must not take away usable paper');
    }
  }
});
