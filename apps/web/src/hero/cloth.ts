/**
 * Position-based (Verlet) cloth for one garment. The garment's flat pattern (a polygon in metres, y up) is
 * filled with a square grid; the front and back panels share the outline (the seams) and are pushed apart
 * inside, so the garment hangs as a sewn piece with volume, not a sheet. Pinned nodes (the part that rests on
 * the hanger) are moved by the caller every frame. No three.js here, so it can be tested in Node.
 */

export type Pt = readonly [number, number];

export interface PatternSpec {
  /** Closed outline, metres, origin at the centre of the hanger bar, y up. */
  outline: readonly Pt[];
  /** Segments the cloth rests on (hanger bar or clip bar); nodes on them are pinned. */
  pins: readonly (readonly [Pt, Pt])[];
  /** Largest distance between the panels' surfaces and the outline plane (puff), metres. */
  thickness: number;
  /** Grid spacing, metres. */
  spacing: number;
  /** Vertical folds of the hanging fabric, baked into the rest shape: depth (m) and folds per metre. */
  folds?: { depth: number; perMetre: number };
}

/** Mirrors a left half (from the top centre round to the bottom centre) into a full outline. */
export function mirror(half: readonly Pt[]): Pt[] {
  const right = half
    .slice(1, -1)
    .reverse()
    .map(([x, y]) => [-x, y] as Pt);
  return [...half, ...right];
}

export function insidePolygon(x: number, y: number, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function closestOnSegment(x: number, y: number, a: Pt, b: Pt): [number, number, number] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
  const px = a[0] + t * dx;
  const py = a[1] + t * dy;
  return [px, py, Math.hypot(x - px, y - py)];
}

function closestOnOutline(x: number, y: number, poly: readonly Pt[]): [number, number, number] {
  let best: [number, number, number] = [x, y, Infinity];
  for (let i = 0; i < poly.length; i++) {
    const c = closestOnSegment(x, y, poly[i]!, poly[(i + 1) % poly.length]!);
    if (c[2] < best[2]) best = c;
  }
  return best;
}

export class Cloth {
  /** Vertex count (front panel + back-panel interior). */
  readonly n: number;
  readonly pos: Float32Array;
  readonly prev: Float32Array;
  /** Rest positions in the garment's own frame (x, y on the pattern, z = puff). */
  readonly rest: Float32Array;
  /** Pattern coordinates (x, y) of each vertex, metres. */
  readonly flat: Float32Array;
  /** 1 = free, 0 = pinned. */
  readonly inv: Float32Array;
  readonly pinned: Uint32Array;
  /** Triangles, counter-clockwise seen from outside. */
  readonly index: Uint32Array;
  readonly bbox: { minX: number; maxX: number; minY: number; maxY: number };
  /** Front vertex -> 1, back vertex -> -1, seam -> 0. */
  readonly side: Int8Array;
  private readonly cons: Uint32Array;
  private readonly restLen: Float32Array;
  private readonly stiff: Float32Array;

  constructor(spec: PatternSpec) {
    const { outline, spacing: h } = spec;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of outline) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    this.bbox = { minX, maxX, minY, maxY };
    const nx = Math.ceil((maxX - minX) / h) + 1;
    const ny = Math.ceil((maxY - minY) / h) + 1;
    const gx = (i: number) => minX + i * h;
    const gy = (j: number) => minY + j * h;

    // Cells whose centre is inside the outline, and how many of them touch each node.
    const cell = new Uint8Array(nx * ny);
    const touch = new Uint8Array((nx + 1) * (ny + 1));
    const node = (i: number, j: number) => j * (nx + 1) + i;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        if (insidePolygon(gx(i) + h / 2, gy(j) + h / 2, outline)) {
          cell[j * nx + i] = 1;
          for (const [di, dj] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) touch[node(i + di, j + dj)]!++;
        }

    // Front vertices for every used node; back vertices only for interior nodes (the outline is shared).
    const front = new Int32Array(touch.length).fill(-1);
    const back = new Int32Array(touch.length).fill(-1);
    const xs: number[] = [], ys: number[] = [], sides: number[] = [];
    for (let j = 0; j <= ny; j++)
      for (let i = 0; i <= nx; i++) {
        const k = node(i, j);
        if (!touch[k]) continue;
        let x = gx(i), y = gy(j);
        const seam = touch[k]! < 4;
        if (seam) {
          // Seams sit exactly on the outline, so the silhouette follows the pattern, not the grid.
          const c = closestOnOutline(x, y, outline);
          if (c[2] < h) [x, y] = [c[0], c[1]];
        }
        front[k] = xs.length; xs.push(x); ys.push(y); sides.push(seam ? 0 : 1);
      }
    for (let k = 0; k < touch.length; k++)
      if (touch[k] === 4) {
        const f = front[k]!;
        back[k] = xs.length; xs.push(xs[f]!); ys.push(ys[f]!); sides.push(-1);
      }
    const n = (this.n = xs.length);
    this.flat = new Float32Array(n * 2);
    this.rest = new Float32Array(n * 3);
    this.side = Int8Array.from(sides);
    const puff = 0.07;
    const fold = spec.folds ?? { depth: 0, perMetre: 0 };
    for (let v = 0; v < n; v++) {
      const x = xs[v]!, y = ys[v]!;
      this.flat[v * 2] = x; this.flat[v * 2 + 1] = y;
      const d = this.side[v] ? closestOnOutline(x, y, outline)[2] : 0;
      const t = Math.min(1, d / puff);
      // Folds deepen away from the hanger and wander a little, like fabric that hangs.
      const below = Math.min(1, Math.max(0, (maxY - 0.08 - y) / 0.45));
      const k = Math.PI * 2 * fold.perMetre;
      const wave = Math.sin(x * k + Math.sin(y * 7.3) * 0.9) * 0.7 + Math.sin(x * k * 2.3 + 1.7) * 0.3;
      this.rest[v * 3] = x; this.rest[v * 3 + 1] = y;
      this.rest[v * 3 + 2] = this.side[v]! * spec.thickness * t * t * (3 - 2 * t) + fold.depth * below * wave;
    }
    this.pos = Float32Array.from(this.rest);
    this.prev = Float32Array.from(this.rest);

    // Constraints: structure, shear and bending in each panel, plus front-back ties that keep the volume.
    const seen = new Set<number>();
    const cons: number[] = [], stiff: number[] = [];
    const add = (a: number, b: number, s: number) => {
      if (a < 0 || b < 0 || a === b) return;
      const key = a < b ? a * n + b : b * n + a;
      if (seen.has(key)) return;
      seen.add(key); cons.push(a, b); stiff.push(s);
    };
    const tris: number[] = [];
    for (const panel of [front, back]) {
      const at = (i: number, j: number) => {
        if (i < 0 || j < 0 || i > nx || j > ny) return -1;
        const k = node(i, j);
        return panel[k]! >= 0 ? panel[k]! : front[k]!;
      };
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          if (!cell[j * nx + i]) continue;
          const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
          add(a, b, 1); add(b, c, 1); add(c, d, 1); add(d, a, 1);
          add(a, c, 0.8); add(b, d, 0.8);
          if (panel === front) tris.push(a, b, c, a, c, d);
          else tris.push(a, c, b, a, d, c);
        }
      for (let j = 0; j <= ny; j++)
        for (let i = 0; i <= nx; i++) {
          const a = at(i, j);
          if (a < 0) continue;
          if (at(i + 1, j) >= 0) add(a, at(i + 2, j), 0.18);
          if (at(i, j + 1) >= 0) add(a, at(i, j + 2), 0.18);
        }
    }
    for (let k = 0; k < touch.length; k++) if (back[k]! >= 0) add(front[k]!, back[k]!, 0.35);
    this.cons = Uint32Array.from(cons);
    this.stiff = Float32Array.from(stiff);
    this.restLen = new Float32Array(stiff.length);
    for (let c = 0; c < stiff.length; c++) {
      const a = this.cons[c * 2]! * 3, b = this.cons[c * 2 + 1]! * 3;
      this.restLen[c] = Math.hypot(this.rest[b]! - this.rest[a]!, this.rest[b + 1]! - this.rest[a + 1]!, this.rest[b + 2]! - this.rest[a + 2]!);
    }
    this.index = Uint32Array.from(tris);

    // Pins: seam nodes on the hanger segments.
    this.inv = new Float32Array(n).fill(1);
    const pins: number[] = [];
    for (let v = 0; v < n; v++) {
      if (this.side[v] !== 0) continue;
      const x = this.flat[v * 2]!, y = this.flat[v * 2 + 1]!;
      if (spec.pins.some(([a, b]) => closestOnSegment(x, y, a, b)[2] < h * 0.75)) {
        pins.push(v); this.inv[v] = 0;
      }
    }
    this.pinned = Uint32Array.from(pins);
  }

  /**
   * One Verlet step. `accel(x, y, z, out)` adds per-vertex acceleration (wind) on top of gravity. Pinned
   * vertices must already be at their targets.
   */
  step(dt: number, iterations: number, damping: number, accel?: (v: number, out: Float32Array) => void): void {
    const { pos, prev, inv, n } = this;
    const a = new Float32Array(3);
    const dt2 = dt * dt;
    for (let v = 0; v < n; v++) {
      if (!inv[v]) continue;
      const i = v * 3;
      a[0] = 0; a[1] = -9.81; a[2] = 0;
      accel?.(v, a);
      for (let c = 0; c < 3; c++) {
        const p = pos[i + c]!;
        pos[i + c] = p + (p - prev[i + c]!) * damping + a[c]! * dt2;
        prev[i + c] = p;
      }
    }
    const { cons, restLen, stiff } = this;
    const m = restLen.length;
    for (let it = 0; it < iterations; it++)
      for (let c = 0; c < m; c++) {
        const p = cons[c * 2]!, q = cons[c * 2 + 1]!;
        const wp = inv[p]!, wq = inv[q]!;
        const w = wp + wq;
        if (!w) continue;
        const i = p * 3, j = q * 3;
        const dx = pos[j]! - pos[i]!, dy = pos[j + 1]! - pos[i + 1]!, dz = pos[j + 2]! - pos[i + 2]!;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < 1e-9) continue;
        const k = ((d - restLen[c]!) / (d * w)) * stiff[c]!;
        pos[i] = pos[i]! + dx * k * wp; pos[i + 1] = pos[i + 1]! + dy * k * wp; pos[i + 2] = pos[i + 2]! + dz * k * wp;
        pos[j] = pos[j]! - dx * k * wq; pos[j + 1] = pos[j + 1]! - dy * k * wq; pos[j + 2] = pos[j + 2]! - dz * k * wq;
      }
  }

  /** Largest overstretch of any structural edge, metres. Used by the tests. */
  maxOverstretch(): number {
    let worst = 0;
    for (let c = 0; c < this.restLen.length; c++) {
      if (this.stiff[c]! < 1) continue;
      const a = this.cons[c * 2]! * 3, b = this.cons[c * 2 + 1]! * 3;
      const d = Math.hypot(this.pos[b]! - this.pos[a]!, this.pos[b + 1]! - this.pos[a + 1]!, this.pos[b + 2]! - this.pos[a + 2]!);
      worst = Math.max(worst, d - this.restLen[c]!);
    }
    return worst;
  }
}
