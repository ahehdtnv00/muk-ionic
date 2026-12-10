export const clamp = (n, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

export function randomFromSeed(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function smoothNoise1D(position, seed = 1) {
  const index = Math.floor(position), f = position - index;
  const blend = f * f * (3 - 2 * f);
  const hash = n => {
    let h = Math.imul(n ^ seed, 374761393);
    h = Math.imul(h ^ h >>> 13, 1274126177);
    return ((h ^ h >>> 16) >>> 0) / 4294967295 * 2 - 1;
  };
  const a = hash(index), b = hash(index + 1);
  return a + (b - a) * blend;
}

export function mousePressure(speed = 0) {
  const velocity = clamp(speed, 0, 8);
  // A mouse has no pressure channel. Keep a believable, stable brush belly;
  // velocity should modulate its contact, not collapse it into a ballpoint pen.
  return .74 - .15 * velocity / (velocity + 1.6);
}

export const inkFlow = wetness => {
  const film = clamp((clamp(wetness) - .003) / .35);
  return film * film * (3 - 2 * film);
};
export function evaporateBrush(wetness, seconds) {
  // Compatibility for a single film. The painter uses separate belly/tip
  // masses; even this fallback loses moisture over minutes rather than seconds.
  const remaining = Math.max(0, Math.sqrt(clamp(wetness)) - clamp(seconds, 0, 7200) / 2400);
  return remaining ** 2 <= .003 ? 0 : remaining ** 2;
}

// Optical density is applied once per complete stroke, after the bristles have
// built their contact mask. Otherwise repeated hair samples turn pale ink black.
export const inkOpacity = concentration => clamp(-Math.expm1(-4.1 * clamp(concentration)), 0, .985);

export function brushResponse({ size = 30, kind = 'round', pressure = .5, speed = 0, load = 1, wetness = .6, tipWetness = wetness, concentration = .8 } = {}) {
  pressure = clamp(pressure, .025, 1);
  speed = clamp(speed, 0, 8);
  load = clamp(load);
  wetness = clamp(wetness);
  tipWetness = clamp(tipWetness);
  concentration = clamp(concentration);
  size = clamp(size, 8, 70);
  const shape = kind === 'fine' ? .4 : kind === 'flat' ? 1.15 : 1;
  const width = Math.max(.7, size * shape * (.14 + .86 * pressure ** .72) / (1 + speed * .022));
  const flow = inkFlow(tipWetness);
  // Saturation decides how long the brush lasts. Tip supply decides when hairs
  // separate. Neither should uniformly gray a fresh, partly filled brush.
  const dryness = clamp((1 - flow) ** 1.18 * .86 + Math.max(0, .3 - tipWetness) * .36);
  const opacity = load > .0001 ? inkOpacity(concentration) * flow ** .4 : 0;
  return { width, opacity, dryness, pressure, wetness, tipWetness, load, flow };
}

export function consumeInk(load, distance, width, wetness = .6, pressure = .5) {
  const amount = clamp(distance, 0, 100000) * clamp(width, 0, 100) * (.72 + clamp(pressure) * .4);
  return clamp(clamp(load) - amount / (52000 + clamp(wetness) * 70000));
}

export function mapCanvasPoint({ clientX, clientY, rect, width, height, rotation = 0, logicalWidth = 1600, logicalHeight = 1000 }) {
  const angle = clamp(rotation, -45, 45) * Math.PI / 180;
  width = Math.max(1, width || rect.width); height = Math.max(1, height || rect.height);
  const dx = clientX - (rect.left + rect.width / 2), dy = clientY - (rect.top + rect.height / 2);
  const x = (dx * Math.cos(angle) + dy * Math.sin(angle) + width / 2) / width * logicalWidth;
  const y = (-dx * Math.sin(angle) + dy * Math.cos(angle) + height / 2) / height * logicalHeight;
  return { x, y, inside: x >= 0 && x <= logicalWidth && y >= 0 && y <= logicalHeight, scale: width / logicalWidth };
}

export function angleToward(current, target, maximum = .28) {
  let d = (target - current + Math.PI * 3) % (Math.PI * 2) - Math.PI;
  return current + clamp(d, -maximum, maximum);
}

export function resampleSegment(from, to, spacing = 2.4, maxSteps = 80) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  if (!Number.isFinite(distance)) return [];
  const steps = Math.min(maxSteps, Math.max(1, Math.ceil(distance / Math.max(.5, spacing))));
  const result = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    result.push({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, t });
  }
  return result;
}
