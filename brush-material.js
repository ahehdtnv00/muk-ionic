/**
 * A brush holds a finite suspension between its hairs. The belly is its store;
 * the much smaller tip is fed by capillarity while it touches the paper.
 * Amounts share the inkstone's visual-simulation units, not calibrated mL.
 */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, Number.isFinite(x) ? x : a));
const positive = n => Number.isFinite(n) ? Math.max(0, n) : 0;
const PIGMENT_VOLUME = .35;
const OPTICAL_SCALE = .32;
const EPS = 1e-10;

export function brushCapacity(kind = 'round', size = 45) {
  const shape = kind === 'fine' ? .43 : kind === 'flat' ? 1.28 : 1;
  return .028 * shape * (clamp(size, 8, 70) / 45) ** 1.45;
}

export function createBrushMaterial({ kind = 'round', size = 45 } = {}) {
  const capacity = brushCapacity(kind, size);
  return { capacity, tipCapacity: capacity * .18, bellyWater: 0, bellyPigment: 0,
    tipWater: 0, tipPigment: 0, depositedWater: 0, depositedPigment: 0, evaporatedWater: 0 };
}

const volume = (water, pigment) => positive(water) + positive(pigment) * PIGMENT_VOLUME;
const optical = (water, pigment) => water > EPS ? clamp(pigment / (pigment + water * OPTICAL_SCALE)) : pigment > EPS ? 1 : 0;

export function brushMaterialMetrics(s) {
  const water = positive(s.bellyWater) + positive(s.tipWater);
  const pigment = positive(s.bellyPigment) + positive(s.tipPigment);
  const capacity = Math.max(EPS, positive(s.capacity));
  const tipCapacity = Math.max(EPS, positive(s.tipCapacity));
  const liquidVolume = volume(water, pigment);
  const tipVolume = volume(s.tipWater, s.tipPigment);
  const fill = clamp(liquidVolume / capacity);
  const concentration = optical(water, pigment);
  const tipConcentration = optical(s.tipWater, s.tipPigment);
  // A dense suspension needs less water to wet the same volume of hairs. Keep
  // physical water loss separate from colour; a pale full brush is still wet.
  const tipWetness = clamp(positive(s.tipWater) / (tipCapacity * .62));
  const wetness = clamp(water / (capacity * .62));
  const tipSaturation = clamp(tipVolume / tipCapacity);
  const bellySaturation = clamp(volume(s.bellyWater, s.bellyPigment) / (capacity - tipCapacity));
  const waterFilm = clamp((tipWetness - .003) / .35);
  const flow = waterFilm * waterFilm * (3 - 2 * waterFilm);
  const isDry = water <= capacity * .0015 || (s.tipWater <= tipCapacity * .001 && s.bellyWater <= capacity * .002);
  return { water, pigment, capacity, liquidVolume, fill, saturation: fill,
    tipVolume, tipSaturation, bellySaturation, wetness, tipWetness,
    concentration, tipConcentration, flow: isDry ? 0 : flow,
    load: isDry ? 0 : fill, isDry,
    pigmentLoad: clamp(pigment / (capacity * .32)),
    viscosity: 1 + 2.8 * concentration ** 2 };
}

export function remainingBrushWater(s, concentration = 0) {
  const m = brushMaterialMetrics(s);
  const c = clamp(concentration, 0, .995);
  const pigmentPerWater = OPTICAL_SCALE * c / Math.max(.005, 1 - c);
  return Math.max(0, m.capacity - m.liquidVolume) / (1 + pigmentPerWater * PIGMENT_VOLUME);
}

function addMixture(target, area, water, pigment) {
  target[`${area}Water`] += water;
  target[`${area}Pigment`] += pigment;
}

export function loadBrushMaterial(s, ink = {}) {
  const next = { ...s };
  // Never turn a colour-only payload into an unlimited fresh brush. Only the
  // material actually removed from the stone is allowed into the reservoirs.
  const offeredWater = positive(ink.transferredWater);
  const offeredPigment = positive(ink.transferredPigment);
  const offeredVolume = volume(offeredWater, offeredPigment);
  const room = Math.max(0, s.capacity - brushMaterialMetrics(s).liquidVolume);
  const fraction = offeredVolume > EPS ? Math.min(1, room / offeredVolume) : 0;
  const acceptedWater = offeredWater * fraction;
  const acceptedPigment = offeredPigment * fraction;
  const acceptedVolume = offeredVolume * fraction;
  const oldTip = volume(s.tipWater, s.tipPigment);
  // First wet the working tip. Further immersion fills the belly instead of
  // resetting it, so a longer soak or several dips buys a longer stroke range.
  const preferredTip = Math.min(Math.max(0, s.tipCapacity * .96 - oldTip), acceptedVolume * .74);
  const bellyRoom = Math.max(0, s.capacity - s.tipCapacity - volume(s.bellyWater, s.bellyPigment));
  const tipVolume = Math.min(Math.max(0, s.tipCapacity - oldTip), Math.max(preferredTip, acceptedVolume - bellyRoom));
  const tipFraction = acceptedVolume > EPS ? tipVolume / acceptedVolume : 0;
  addMixture(next, 'tip', acceptedWater * tipFraction, acceptedPigment * tipFraction);
  addMixture(next, 'belly', acceptedWater * (1 - tipFraction), acceptedPigment * (1 - tipFraction));
  return { material: next, acceptedWater, acceptedPigment,
    rejectedWater: offeredWater - acceptedWater, rejectedPigment: offeredPigment - acceptedPigment };
}

function transferToTip(s, seconds, contact, pressure) {
  const m = brushMaterialMetrics(s);
  const bellyVolume = volume(s.bellyWater, s.bellyPigment);
  if (bellyVolume <= EPS || m.water <= EPS) return;
  const target = s.tipCapacity * (.38 + .58 * clamp(m.fill / .4));
  const deficit = Math.max(0, target - m.tipVolume);
  // Refilling is finite. Viscous ink feeds more slowly, and pressing the belly
  // helps the suspended liquid reach the working hairs.
  const rate = (.0065 + (contact ? .0055 * pressure : 0)) / m.viscosity;
  const moved = Math.min(deficit, bellyVolume, rate * seconds);
  const f = moved / bellyVolume;
  const w = s.bellyWater * f, p = s.bellyPigment * f;
  s.bellyWater -= w; s.bellyPigment -= p;
  s.tipWater += w; s.tipPigment += p;
}

export function advanceBrushMaterial(s, seconds, { contact = false, pressure = .5, evaporate = true, capillary = true } = {}) {
  const next = { ...s };
  let remaining = clamp(seconds, 0, 3600);
  // One-second subdivisions keep an idle, backgrounded brush positive without
  // a universal countdown that makes all concentrations fail together.
  while (remaining > EPS) {
    const dt = Math.min(1, remaining);
    if (capillary) transferToTip(next, dt, contact, clamp(pressure));
    if (evaporate) {
      const m = brushMaterialMetrics(next);
      const exposedTip = next.tipCapacity / 620 * Math.sqrt(m.tipSaturation) * (1 - .2 * m.tipConcentration);
      const shelteredBelly = (next.capacity - next.tipCapacity) / 2700 * Math.sqrt(m.bellySaturation) * (1 - .2 * m.concentration);
      const tipLoss = Math.min(next.tipWater, exposedTip * dt);
      const bellyLoss = Math.min(next.bellyWater, shelteredBelly * dt);
      next.tipWater -= tipLoss; next.bellyWater -= bellyLoss;
      next.evaporatedWater += tipLoss + bellyLoss;
    }
    remaining -= dt;
  }
  return next;
}

export function depositBrushMaterial(s, { distance = 0, width = 0, pressure = .5, seconds = 0, speed = 0, absorption = 1 } = {}) {
  const next = advanceBrushMaterial(s, seconds, { contact: true, pressure, evaporate: false });
  const before = brushMaterialMetrics(next);
  const area = clamp(distance, 0, 100000) * clamp(width, 0, 120);
  // Paper draw scales with real covered area, loading and viscosity. It does
  // not spend one arbitrary load unit per event or reset between strokes.
  const film = (.7 + .5 * clamp(pressure)) * clamp(absorption, .2, 2)
    * (1.08 - .15 * before.concentration) / (1 + .42 * before.concentration ** 2)
    * (1 - .06 * clamp(speed, 0, 8) / 8);
  const requestedVolume = area * 5.8e-8 * film;
  const availableVolume = volume(next.tipWater, next.tipPigment);
  const depositedVolume = Math.min(availableVolume, requestedVolume * before.flow);
  const fraction = availableVolume > EPS ? depositedVolume / availableVolume : 0;
  const depositedWater = next.tipWater * fraction;
  const depositedPigment = next.tipPigment * fraction;
  next.tipWater -= depositedWater; next.tipPigment -= depositedPigment;
  next.depositedWater += depositedWater; next.depositedPigment += depositedPigment;
  return { material: next, depositedWater, depositedPigment, depositedVolume,
    served: requestedVolume > EPS ? clamp(depositedVolume / requestedVolume) : before.flow };
}

export function resizeBrushMaterial(s, kind, size) {
  const next = { ...s, capacity: brushCapacity(kind, size) };
  next.tipCapacity = next.capacity * .18;
  const tipVolume = volume(next.tipWater, next.tipPigment);
  if (tipVolume > next.tipCapacity) {
    const f = (tipVolume - next.tipCapacity) / tipVolume;
    const w = next.tipWater * f, p = next.tipPigment * f;
    next.tipWater -= w; next.tipPigment -= p;
    next.bellyWater += w; next.bellyPigment += p;
  }
  return next;
}
