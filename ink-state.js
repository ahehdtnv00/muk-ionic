/**
 * Bulk material balance for the inkstone. Water and soot are retained separately;
 * the fluid grid uses these same normalized masses for its local transport.
 * These are visual-simulation units, not calibrated millilitres or newtons.
 */
export const WATER_DROP = 0.045;
export const MAX_PIGMENT = 0.9;
export const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));

const OPTICAL_DENSITY_SCALE = 0.32;
const ABRASION_YIELD = 0.000035;
const nonnegative = value => Number.isFinite(value) ? Math.max(0, value) : 0;

export function createInkState() {
  return { water: 0, pigment: 0, grindDistance: 0, grindWork: 0, mode: 'grind' };
}

export function inkMetrics(state = {}) {
  const water = clamp(state.water);
  const pigment = clamp(state.pigment, 0, MAX_PIGMENT);
  // A bounded optical response without a hard black plateau. Adding clean water
  // therefore continues to dilute very dark ink, while preserving all its soot.
  const ratio = water > 0.00001 ? pigment / water : 0;
  const concentration = water > 0.00001 ? pigment / (pigment + water * OPTICAL_DENSITY_SCALE) : 0;
  const solidsFraction = pigment / Math.max(0.00001, pigment + water);
  const viscosity = 1 + 3 * solidsFraction + 8 * solidsFraction ** 3;
  const resistance = clamp(0.16 + solidsFraction * 0.59 + (1 - clamp(water / 0.055)) * 0.15);
  return {
    water,
    pigment,
    concentration,
    ratio,
    solidsFraction,
    viscosity,
    resistance,
    ready: water >= 0.008 && pigment >= 0.004 && concentration >= 0.045,
    mode: state.mode === 'brush' ? 'brush' : 'grind',
    grindProgress: concentration,
    grindDistance: nonnegative(state.grindDistance),
    grindWork: nonnegative(state.grindWork),
  };
}

export function addWaterToInk(state, amount = WATER_DROP) {
  const current = inkMetrics(state);
  return { ...state, water: clamp(current.water + clamp(amount)), pigment: current.pigment };
}

export function grindInk(state, {
  distance = 0,
  speed = 150,
  pressure = 0.7,
  contact = 1,
  contactWetness,
  localWetness,
  friction = 1,
} = {}) {
  const current = inkMetrics(state);
  if (current.water < 0.008) return { ...state, water: current.water, pigment: current.pigment };
  // A distant pointer warp is not equivalent to repeatedly rubbing the stick.
  const travel = clamp(distance, 0, 180);
  const wetness = clamp(contactWetness ?? localWetness ?? current.water / (current.water + 0.012));
  const wetContact = clamp(wetness / 0.12);
  const suspension = wetContact * wetContact * (3 - 2 * wetContact) * (0.68 + 0.32 * Math.sqrt(wetness));
  const force = Math.pow(clamp(pressure), 0.72) * clamp(contact);
  // At high sliding speed the thin water film reduces abrasive contact.
  const speedEfficiency = 1 / (1 + 0.4 * Math.pow(clamp(speed, 0, 2500) / 900, 1.4));
  const coatingEfficiency = 1 / (1 + current.ratio * 0.12);
  const work = travel * force * clamp(friction, 0, 2) * suspension * speedEfficiency;
  const addedPigment = Math.min(MAX_PIGMENT - current.pigment, work * ABRASION_YIELD * coatingEfficiency);
  return {
    ...state,
    water: current.water,
    pigment: Math.min(MAX_PIGMENT, current.pigment + addedPigment),
    grindDistance: current.grindDistance + travel,
    grindWork: current.grindWork + work,
  };
}

export function loadBrushFromInk(state) {
  const current = inkMetrics(state);
  if (!current.ready) return { state: { ...state }, ink: null };
  const transferWater = Math.min(current.water * 0.08, 0.0045);
  const remainingRatio = (current.water - transferWater) / current.water;
  return {
    state: { ...state, water: current.water - transferWater, pigment: current.pigment * remainingRatio },
    ink: {
      concentration: current.concentration,
      wetness: clamp(0.97 - current.concentration * 0.37, 0.55, 0.97),
      transferredWater: transferWater,
      transferredPigment: current.pigment * (1 - remainingRatio),
    },
  };
}
