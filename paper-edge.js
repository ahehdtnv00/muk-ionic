// A sheet is described once, in paper coordinates. The same boundary is used
// for hit testing, the visible canvas and its PNG export.
const mix = (a, b, t) => a + (b - a) * t;

function random(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function noise(position, seed) {
  const i = Math.floor(position), f = position - i, t = f * f * (3 - 2 * f);
  const hash = n => {
    let x = Math.imul(n ^ seed, 0x45d9f3b);
    x = Math.imul(x ^ x >>> 16, 0x45d9f3b);
    return ((x ^ x >>> 16) >>> 0) / 4294967295 * 2 - 1;
  };
  return mix(hash(i), hash(i + 1), t);
}

/** Millimetre-scale deckling, not a repeating torn-paper pattern. */
export function createPaperEdge(width = 1600, height = 1000, kind = 'hanji', seed = 71391) {
  const scale = Math.min(width / 1600, height / 1000);
  const handmade = kind !== 'smooth';
  const rng = random(seed + (handmade ? 0 : 963));
  const inset = (handmade ? 11 : 6) * scale;
  const corner = (handmade ? 13 : 7) * scale;
  const points = [];
  const wear = Array.from({ length: 4 }, (_, side) => {
    const length = side % 2 ? height : width;
    return Array.from({ length: handmade ? 9 : 3 }, () => ({
      at: (.06 + rng() * .88) * length,
      width: (3 + rng() * 14) * scale,
      depth: (.45 + rng() ** 2 * 3.9) * scale,
    }));
  });
  const offset = (side, p) => {
    const s = seed + side * 901;
    const q = p / scale;
    let value = noise(q / 137, s) * 4.5 + noise(q / 27, s + 7) * 1.65
      + noise(q / 6.5, s + 31) * .9 + noise(q / 2.1, s + 121) * .35;
    value *= handmade ? scale : scale * .23;
    for (const n of wear[side]) {
      const d = (p - n.at) / n.width;
      if (Math.abs(d) < 2.5) value += n.depth * Math.exp(-d * d * 2) * (handmade ? 1 : .28);
    }
    return inset + value;
  };
  const edge = (side, start, end) => {
    const count = Math.ceil(Math.abs(end - start) / (2.4 * scale));
    for (let i = 0; i <= count; i++) {
      const p = mix(start, end, i / count), d = offset(side, p);
      points.push(side === 0 ? { x: p, y: d } : side === 1 ? { x: width - d, y: p }
        : side === 2 ? { x: p, y: height - d } : { x: d, y: p });
    }
  };
  const join = (end, control) => {
    const start = points.at(-1);
    for (let i = 1; i <= 6; i++) {
      const t = i / 7, u = 1 - t;
      points.push({ x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
        y: u * u * start.y + 2 * u * t * control.y + t * t * end.y });
    }
  };
  const first = { x: inset + corner, y: offset(0, inset + corner) };
  edge(0, inset + corner, width - inset - corner);
  join({ x: width - offset(1, inset + corner), y: inset + corner }, { x: width - inset + scale, y: inset - scale });
  edge(1, inset + corner, height - inset - corner * 1.2);
  join({ x: width - inset - corner * 1.2, y: height - offset(2, width - inset - corner * 1.2) }, { x: width - inset - scale, y: height - inset + scale });
  edge(2, width - inset - corner * 1.2, inset + corner * .8);
  join({ x: offset(3, height - inset - corner * .8), y: height - inset - corner * .8 }, { x: inset - scale, y: height - inset - scale });
  edge(3, height - inset - corner * .8, inset + corner);
  join(first, { x: inset + scale, y: inset - scale });

  const fibers = [];
  const step = handmade ? 3 : 12;
  for (let i = 1; i < points.length - 1; i += step) {
    if (rng() < (handmade ? .28 : .45)) continue;
    const a = points[i - 1], p = points[i], b = points[i + 1];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const tx = (b.x - a.x) / length, ty = (b.y - a.y) / length;
    const nx = ty, ny = -tx;
    const reach = (handmade ? .55 + rng() ** 2 * 3.6 : .35 + rng() * .7) * scale;
    const inner = (.7 + rng() * 2.5) * scale, lean = (rng() - .5) * 3.5 * scale;
    fibers.push({ x: p.x - nx * inner, y: p.y - ny * inner,
      cx: p.x + nx * reach * .2 + tx * lean, cy: p.y + ny * reach * .2 + ty * lean,
      ex: p.x + nx * reach + tx * lean * .65, ey: p.y + ny * reach + ty * lean * .65,
      width: (.25 + rng() * .7) * scale, alpha: .28 + rng() * .55 });
  }
  return { width, height, kind: handmade ? 'hanji' : 'smooth', scale, points, fibers, safeInset: 32 * scale };
}

export function tracePaperEdge(ctx, edge) {
  ctx.beginPath();
  edge.points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath();
}

export function paperContains(edge, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || x <= 0 || y <= 0 || x >= edge.width || y >= edge.height) return false;
  const safe = edge.safeInset;
  if (x >= safe && y >= safe && x <= edge.width - safe && y <= edge.height - safe) return true;
  let inside = false;
  for (let i = 0, j = edge.points.length - 1; i < edge.points.length; j = i++) {
    const a = edge.points[i], b = edge.points[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function drawPaperMask(ctx, edge) {
  ctx.clearRect(0, 0, edge.width, edge.height);
  ctx.save();
  ctx.fillStyle = '#fff'; tracePaperEdge(ctx, edge); ctx.fill();
  ctx.lineCap = 'round';
  for (const f of edge.fibers) {
    ctx.strokeStyle = `rgba(255,255,255,${f.alpha})`; ctx.lineWidth = f.width;
    ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.quadraticCurveTo(f.cx, f.cy, f.ex, f.ey); ctx.stroke();
  }
  ctx.restore();
}

/** Unevenly worn sizing near the rim; the centre stays clear for artwork. */
export function shadePaperEdge(ctx, edge) {
  const rng = random(52731), handmade = edge.kind === 'hanji';
  ctx.save(); tracePaperEdge(ctx, edge); ctx.clip();
  const n = edge.points.length;
  for (let i = 0; i < n; i += 3 + Math.floor(rng() * 10)) {
    const a = edge.points[i], b = edge.points[(i + 2) % n];
    const t = edge.points[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (b.y - a.y) / len, ny = -(b.x - a.x) / len;
    const width = (2 + rng() * (handmade ? 9 : 3)) * edge.scale;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(137,108,65,${(handmade ? .021 : .01) + rng() * .027})`;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    if (rng() > .65) {
      ctx.lineWidth = (.4 + rng() * .6) * edge.scale;
      ctx.strokeStyle = `rgba(255,250,226,${.12 + rng() * .18})`;
      ctx.beginPath(); ctx.moveTo(t.x - nx * 1.1 * edge.scale, t.y - ny * 1.1 * edge.scale);
      ctx.lineTo(b.x - nx * edge.scale, b.y - ny * edge.scale); ctx.stroke();
    }
  }
  ctx.restore();
}
