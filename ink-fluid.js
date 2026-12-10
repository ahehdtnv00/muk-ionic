/*
 * A small conservative shallow-water solver for the photographed inkstone.
 * h is water depth, p is transported soot mass. Face velocities are accelerated
 * by free-surface slopes and damped by the local ink viscosity. Upwind fluxes
 * move water and pigment together; dry walls never act as water sources.
 * Units are deliberately scaled to the desk, not calibrated SI measurements.
 */
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, Number.isFinite(v) ? v : a));
const EPS = 1e-8;

export class InkFluid {
  constructor({ columns = 80, rows = 120, capacity = null } = {}) {
    this.columns = Math.max(20, Math.min(80, columns | 0));
    this.rows = Math.max(28, Math.min(120, rows | 0));
    this.capacity = Number.isFinite(capacity) && capacity > 0 ? capacity : 650 * this.columns * this.rows / (68 * 104);
    this.bounds = { x: 123, y: 24, width: 228, height: 355 };
    this.length = this.columns * this.rows;
    for (const key of ['h', 'p', 'bed', 'u', 'v', 'qx', 'qy', 'out', 'dh', 'dp']) this[key] = new Float64Array(this.length);
    this.mask = new Uint8Array(this.length);
    this.wet = new Float32Array(this.length);
    this.carriedWater = 0;
    this.carriedPigment = 0;
    this.activity = 0;
    this.time = 0;
    this._buildBed();
  }

  _buildBed() {
    const { columns: nx, rows: ny } = this;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const n = j * nx + i;
      const { x, y } = this.world(i, j);
      const wellR = ((x - 238) / 103) ** 2 + ((y - 85) / 61) ** 2;
      const edge = y >= 95 ? Math.min(x - 126, 348 - x, 376 - y) : (1 - wellR) * 34;
      this.mask[n] = edge > 0 && y > 27 ? 1 : 0;
      const bowl = ((x - 238) / 96) ** 2 + ((y - 81) / 43) ** 2;
      const rough = Math.sin(i * 1.313 + j * .617) * Math.cos(j * .923 - i * .413) * .002;
      // A hollow reservoir at the top; a gently inclined grinding bed below.
      this.bed[n] = y < 129 ? Math.min(.39, .015 + bowl * .27) + rough
        : .38 + (y - 129) * .00018 + ((x - 238) / 110) ** 2 * .033 + rough;
      if (!this.mask[n]) this.bed[n] = 10;
    }
  }

  world(i, j) { return { x: this.bounds.x + (i + .5) * this.bounds.width / this.columns, y: this.bounds.y + (j + .5) * this.bounds.height / this.rows }; }
  grid(x, y) { return { x: (x - this.bounds.x) / this.bounds.width * this.columns - .5, y: (y - this.bounds.y) / this.bounds.height * this.rows - .5 }; }

  _kernel(x, y, radius, callback) {
    const g = this.grid(x, y);
    const sx = this.columns / this.bounds.width, sy = this.rows / this.bounds.height;
    const rx = Math.max(1.2, radius * sx), ry = Math.max(1.2, radius * sy);
    const left = Math.max(0, Math.floor(g.x - rx * 2)), right = Math.min(this.columns - 1, Math.ceil(g.x + rx * 2));
    const top = Math.max(0, Math.floor(g.y - ry * 2)), bottom = Math.min(this.rows - 1, Math.ceil(g.y + ry * 2));
    let sum = 0;
    for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) {
      const n = j * this.columns + i;
      if (!this.mask[n]) continue;
      const d = ((i - g.x) / rx) ** 2 + ((j - g.y) / ry) ** 2;
      if (d < 4) sum += Math.exp(-d * 1.8);
    }
    if (!sum) return;
    for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) {
      const n = j * this.columns + i;
      if (!this.mask[n]) continue;
      const dx = (i - g.x) / rx, dy = (j - g.y) / ry, d = dx * dx + dy * dy;
      if (d < 4) callback(n, Math.exp(-d * 1.8) / sum, dx, dy);
    }
  }

  addWater(amount, x = 239, y = 81) {
    amount = clamp(amount, 0, 1);
    if (!amount) return;
    const mass = amount * this.capacity;
    this._kernel(x, y, 17 + Math.sqrt(amount) * 21, (n, weight, dx, dy) => {
      this.h[n] += mass * weight;
      this.u[n] += dx * Math.min(2.2, Math.sqrt(amount) * 7);
      this.v[n] += dy * Math.min(2.2, Math.sqrt(amount) * 7);
    });
    this.activity = 1;
  }

  addPigment(amount, x, y, radius = 9) {
    const mass = clamp(amount, 0, 1) * this.capacity;
    if (!mass) return;
    this._kernel(x, y, radius, (n, weight) => { this.p[n] += mass * weight; });
    this.activity = Math.max(.1, this.activity);
  }

  sample(x, y) {
    const g = this.grid(x, y);
    const i = clamp(Math.round(g.x), 0, this.columns - 1), j = clamp(Math.round(g.y), 0, this.rows - 1);
    const n = j * this.columns + i;
    const h = this.h[n], p = this.p[n];
    return { depth: h, pigment: p, concentration: p / Math.max(EPS, p + .32 * h), wetness: clamp(h / .025), vx: this.u[n], vy: this.v[n], bed: this.bed[n] };
  }

  wettestPoint(preferred = { x: 239, y: 81 }) {
    // Find a finite area of liquid, not a wet-looking stain. A little preference
    // for the original point prevents the brush destination jittering between
    // individual cells as a ripple crosses the reservoir.
    let score = 0, chosen = { ...preferred };
    for (let j = 1; j < this.rows - 1; j++) for (let i = 1; i < this.columns - 1; i++) {
      const n = j * this.columns + i;
      if (!this.mask[n] || this.h[n] < .001) continue;
      const point = this.world(i, j);
      const depth = (this.h[n] * 4 + this.h[n - 1] + this.h[n + 1] + this.h[n - this.columns] + this.h[n + this.columns]) / 8;
      const value = depth / (1 + Math.hypot(point.x - preferred.x, point.y - preferred.y) * .0015);
      if (value > score) { score = value; chosen = point; }
    }
    return chosen;
  }

  // The wetted end carries a small real quantity across dry parts of the bed.
  // It is included in totals; taking or releasing a film never creates water.
  pickUp(x, y) {
    const room = Math.max(0, this.capacity * .006 - this.carriedWater);
    if (room < EPS) return;
    let available = 0;
    this._kernel(x, y, 12, (n, w) => { available += this.h[n] * w; });
    if (available < .0001) return;
    const wanted = Math.min(room, available * 20);
    this._kernel(x, y, 12, (n, w) => {
      const take = Math.min(this.h[n] * .32, wanted * w);
      const soot = this.h[n] > EPS ? this.p[n] * take / this.h[n] : 0;
      this.h[n] -= take; this.p[n] -= soot;
      this.carriedWater += take; this.carriedPigment += soot;
    });
  }

  wetContact(x, y, distance) {
    this.pickUp(x, y);
    const amount = Math.min(this.carriedWater, Math.max(0, distance) * .009);
    if (amount < EPS) return;
    const soot = this.carriedPigment * amount / this.carriedWater;
    this.carriedWater -= amount; this.carriedPigment -= soot;
    this._kernel(x, y, 8, (n, w) => { this.h[n] += amount * w; this.p[n] += soot * w; });
  }

  releaseTool(x, y) {
    this._kernel(x, y, 11, (n, w) => { this.h[n] += this.carriedWater * w; this.p[n] += this.carriedPigment * w; });
    this.carriedWater = 0; this.carriedPigment = 0;
  }

  stir(x, y, vx, vy, pressure, dt) {
    const strength = clamp(pressure) * clamp(dt, 0, .05);
    const sx = clamp(vx, -1800, 1800) * .025, sy = clamp(vy, -1800, 1800) * .025;
    this._kernel(x, y, 16, (n, w, dx, dy) => {
      if (this.h[n] < .00001) return;
      // No-slip entrainment at the tip, with water displaced around its sides.
      const normal = dx * sx + dy * sy;
      const wake = Math.max(0, 1 - (dx * dx + dy * dy) / 4);
      this.u[n] += (sx * wake + dx * normal * .34) * strength * 18;
      this.v[n] += (sy * wake + dy * normal * .34) * strength * 18;
    });
    this.activity = Math.max(this.activity, Math.min(1, Math.hypot(sx, sy) * .05));
  }

  impulse(x, y, strength = 1) {
    this._kernel(x, y, 15, (n, w, dx, dy) => {
      if (this.h[n] < .00001) return;
      this.u[n] += dx * strength * 4;
      this.v[n] += dy * strength * 4;
    });
    this.activity = 1;
  }

  removeFraction(ratio) {
    ratio = clamp(ratio);
    for (let n = 0; n < this.length; n++) { this.h[n] *= ratio; this.p[n] *= ratio; }
    this.carriedWater *= ratio; this.carriedPigment *= ratio;
  }

  step(seconds) {
    seconds = clamp(seconds, 0, .08);
    const steps = Math.max(1, Math.ceil(seconds / .016));
    for (let s = 0; s < steps; s++) this._step(seconds / steps);
    this.time += seconds;
  }

  _step(dt) {
    if (dt <= 0) return;
    const { columns: nx, rows: ny, h, p, bed, mask, u, v, qx, qy, out, dh, dp } = this;
    out.fill(0); dh.fill(0); dp.fill(0); qx.fill(0); qy.fill(0);
    const gravity = 82;
    let kinetic = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = j * nx + i;
      if (!mask[a]) { u[a] = 0; v[a] = 0; continue; }
      for (let axis = 0; axis < 2; axis++) {
        const b = a + (axis ? nx : 1), velocity = axis ? v : u, flux = axis ? qy : qx;
        if ((axis ? j === ny - 1 : i === nx - 1) || !mask[b] || h[a] + h[b] < .000003) { velocity[a] = 0; continue; }
        const surfaceA = h[a] + bed[a], surfaceB = h[b] + bed[b];
        const mixture = (p[a] + p[b]) / Math.max(EPS, h[a] + h[b]);
        const resistance = 3.5 + 11 * mixture / (mixture + .35);
        let speed = (velocity[a] - gravity * (surfaceB - surfaceA) * dt) * Math.exp(-resistance * dt);
        speed = clamp(speed, -16, 16);
        const donor = speed >= 0 ? a : b, receiver = speed >= 0 ? b : a;
        // Reconstruct the wet depth at the higher face bed; uphill dry cells
        // cannot pull water through a solid step.
        const faceDepth = Math.max(0, h[donor] + bed[donor] - Math.max(bed[donor], bed[receiver]));
        if (faceDepth < .000001) speed = 0;
        let q = speed * faceDepth * dt;
        if (Math.abs(q) < 1e-10) q = 0;
        velocity[a] = speed; flux[a] = q;
        out[donor] += Math.abs(q);
        kinetic += Math.abs(q) / Math.max(.001, dt);
      }
    }
    // Every donor shares one limiter across its outgoing faces. Positivity and
    // conservation hold even under a sudden large pointer movement.
    for (let n = 0; n < this.length; n++) out[n] = out[n] > EPS ? Math.min(1, h[n] * .82 / out[n]) : 1;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = j * nx + i;
      if (!mask[a]) continue;
      for (let axis = 0; axis < 2; axis++) {
        const b = a + (axis ? nx : 1);
        if ((axis ? j === ny - 1 : i === nx - 1) || !mask[b]) continue;
        const q = (axis ? qy[a] : qx[a]);
        if (!q) continue;
        const donor = q > 0 ? a : b;
        const water = q * out[donor];
        const soot = water * p[donor] / Math.max(EPS, h[donor]);
        dh[a] -= water; dh[b] += water;
        dp[a] -= soot; dp[b] += soot;
      }
    }
    for (let n = 0; n < this.length; n++) {
      h[n] = Math.max(0, h[n] + dh[n]); p[n] = Math.max(0, p[n] + dp[n]);
      this.wet[n] = Math.max(this.wet[n] * Math.exp(-dt * .012), clamp(h[n] / .018));
    }
    // Small symmetric diffusion mixes soot at rest. The limit leaves each cell
    // positive and conserves the sum; it does not add a uniform black overlay.
    dp.fill(0);
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      if (!mask[a] || h[a] < .00002) continue;
      for (let axis = 0; axis < 2; axis++) {
        const b = a + (axis ? nx : 1);
        if (!mask[b] || h[b] < .00002) continue;
        let exchange = (p[a] / h[a] - p[b] / h[b]) * Math.min(h[a], h[b]) * dt * .18;
        exchange = Math.max(-p[b] * .12, Math.min(p[a] * .12, exchange));
        dp[a] -= exchange; dp[b] += exchange;
      }
    }
    for (let n = 0; n < this.length; n++) p[n] = Math.max(0, p[n] + dp[n]);
    this.activity = Math.min(1, kinetic / 100);
  }

  totals() {
    let water = this.carriedWater, pigment = this.carriedPigment, wetCells = 0;
    for (let n = 0; n < this.length; n++) { water += this.h[n]; pigment += this.p[n]; if (this.h[n] > .002) wetCells++; }
    return { water: water / this.capacity, pigment: pigment / this.capacity, wetCells, energy: this.activity };
  }

  reset() {
    for (const name of ['h', 'p', 'u', 'v', 'qx', 'qy', 'out', 'dh', 'dp', 'wet']) this[name].fill(0);
    this.carriedWater = 0; this.carriedPigment = 0; this.activity = 0; this.time = 0;
  }
}
