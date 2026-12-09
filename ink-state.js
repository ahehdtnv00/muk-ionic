/** A small material model for water and ground soot in an inkstone. */
export const WATER_DROP = 0.18;
export const MAX_PIGMENT = 0.9;
export const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));

export function createInkState() {
  return { water: 0, pigment: 0, grindDistance: 0, mode: 'grind' };
}

export function inkMetrics(state) {
  const water = clamp(state.water);
  const pigment = clamp(state.pigment, 0, MAX_PIGMENT);
  const concentration = water > 0.00001 ? clamp(pigment / (water * 0.74)) : 0;
  return {
    water,
    pigment,
    concentration,
    ready: water >= 0.008 && pigment >= 0.006 && concentration >= 0.045,
    mode: state.mode === 'brush' ? 'brush' : 'grind',
    grindProgress: concentration,
    grindDistance: Math.max(0, Number.isFinite(state.grindDistance) ? state.grindDistance : 0),
  };
}

export function addWaterToInk(state, amount = WATER_DROP) {
  const current = inkMetrics(state);
  return { ...state, water: clamp(current.water + clamp(amount)), pigment: current.pigment };
}

export function grindInk(state, { distance = 0, speed = 150, pressure = 0.7 } = {}) {
  const current = inkMetrics(state);
  if (current.water < 0.008) return { ...state, water: current.water, pigment: current.pigment };
  // A distant pointer warp is not equivalent to repeatedly rubbing the stick.
  const travel = clamp(distance, 0, 180);
  const force = 0.62 + Math.sqrt(clamp(pressure)) * 0.44;
  const speedEfficiency = 1 - clamp(speed, 0, 2500) / 2500 * 0.18;
  const addedPigment = travel * 0.000108 * force * speedEfficiency;
  return {
    ...state,
    water: current.water,
    pigment: Math.min(MAX_PIGMENT, current.pigment + addedPigment),
    grindDistance: current.grindDistance + travel,
  };
}

export function loadBrushFromInk(state) {
  const current = inkMetrics(state);
  if (!current.ready) return { state: { ...state }, ink: null };
  const transferWater = Math.min(current.water * 0.08, 0.0045);
  const remainingRatio = (current.water - transferWater) / current.water;
  return {
    state: { ...state, water: current.water - transferWater, pigment: current.pigment * remainingRatio },
    ink: { concentration: current.concentration, wetness: clamp(0.97 - current.concentration * 0.37, 0.55, 0.97) },
  };
}
