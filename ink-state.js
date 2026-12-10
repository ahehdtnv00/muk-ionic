/**
 * Bulk material balance for the inkstone. Water and soot are retained separately;
 * the fluid grid uses these same normalized masses for its local transport.
 * These are visual-simulation units, not calibrated millilitres or newtons.
 */
export const WATER_DROP = 0.045;
export const MAX_PIGMENT = 0.9;
export const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));

const OPTICAL_DENSITY_SCALE = 0.32;
// A short session is time-compressed for a screen, while the same travelled
// contact and material balance are retained. A handful of slow passes should
// prepare ink; rapidly waving over a dry stone should not.
const ABRASION_YIELD = 0.000082;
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
    ready: water >= 0.0002 && pigment >= 0.00005 && concentration >= 0.025,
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

export function loadBrushFromInk(state, { duration = 0.25, maxWater = Infinity, contact = 1 } = {}) {
  const current = inkMetrics(state);
  if (!current.ready) return { state: { ...state }, ink: null };
  // The reservoir supplies a measured amount, never a reset-to-full flag.
  // Dense ink moves more slowly into the hair bundle, but its pigment remains
  // in the same proportion as the liquid taken. maxWater is the brush's room.
  const seconds = clamp(duration, 0, 5);
  const room = maxWater === Infinity ? Infinity : nonnegative(maxWater);
  const uptakeRate = 0.016 / Math.sqrt(1 + current.solidsFraction * 2.4);
  const transferWater = Math.min(current.water, room, uptakeRate * seconds * clamp(contact));
  if (!(transferWater > 0.00000001)) return { state: { ...state }, ink: null };
  const remainingRatio = (current.water - transferWater) / current.water;
  return {
    state: { ...state, water: current.water - transferWater, pigment: current.pigment * remainingRatio },
    ink: {
      concentration: current.concentration,
      wetness: clamp(0.97 - current.concentration * 0.37, 0.55, 0.97),
      transferredWater: transferWater,
      transferredPigment: current.pigment * (1 - remainingRatio),
      duration: seconds,
    },
  };
}
