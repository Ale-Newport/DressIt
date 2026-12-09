/**
 * The five garments on the rail: their flat patterns (metres, origin at the centre of the hanger bar) and the
 * printed side of their texture (colour, CC0 fabric detail, seams, buttons, rib). Each matches one of the
 * app's real cut-outs in the digital wardrobe that follows (tile).
 */
import { mirror, type PatternSpec, type Pt } from './cloth.ts';

export type Fabric = 'denim' | 'twill' | 'knit' | 'rib' | 'cotton';
export type HangerKind = 'wood' | 'clip';

export interface GarmentDef {
  id: string;
  spec: PatternSpec;
  color: string;
  thread: string;
  fabric: Fabric;
  /** Size of one repeat of the fabric texture, metres. */
  repeat: number;
  roughness: number;
  sheen: number;
  hanger: HangerKind;
  paint: (p: Painter) => void;
}

const H = 0.02;
const shoulders = (neck: Pt, tip: Pt): (readonly [Pt, Pt])[] => [
  [neck, tip],
  [[-neck[0], neck[1]], [-tip[0], tip[1]]],
];

/** Drawing helpers in pattern coordinates (metres, y up). */
export class Painter {
  constructor(
    readonly ctx: CanvasRenderingContext2D,
    readonly scale: number,
    readonly minX: number,
    readonly maxY: number,
  ) {}
  x(m: number) { return (m - this.minX) * this.scale; }
  y(m: number) { return (this.maxY - m) * this.scale; }
  px(m: number) { return m * this.scale; }
  path(pts: readonly Pt[], close = false) {
    const c = this.ctx;
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(this.x(x), this.y(y)) : c.moveTo(this.x(x), this.y(y))));
    if (close) c.closePath();
  }
  /** A topstitch: dashed thread line. */
  stitch(pts: readonly Pt[], color: string, width = 0.0016, dash = 0.006) {
    const c = this.ctx;
    c.save();
    c.setLineDash([this.px(dash), this.px(dash * 0.7)]);
    c.lineWidth = this.px(width);
    c.strokeStyle = color;
    c.lineCap = 'round';
    this.path(pts);
    c.stroke();
    c.restore();
  }
  /** A seam: a soft shadow line with a light edge, read as a fold of fabric. */
  seam(pts: readonly Pt[], strength = 0.22) {
    const c = this.ctx;
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = `rgba(0,0,0,${strength})`;
    c.lineWidth = this.px(0.004);
    this.path(pts);
    c.stroke();
    c.strokeStyle = `rgba(255,255,255,${strength * 0.5})`;
    c.lineWidth = this.px(0.0015);
    c.translate(this.px(0.002), this.px(-0.002));
    this.path(pts);
    c.stroke();
    c.restore();
  }
  fillPoly(pts: readonly Pt[], color: string) {
    this.ctx.fillStyle = color;
    this.path(pts, true);
    this.ctx.fill();
  }
  button(x: number, y: number, r: number, color: string) {
    const c = this.ctx;
    const g = c.createRadialGradient(this.x(x - r * 0.3), this.y(y + r * 0.3), 0, this.x(x), this.y(y), this.px(r));
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.35, color);
    g.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = 'rgba(0,0,0,0.25)';
    c.beginPath();
    c.arc(this.x(x + r * 0.15), this.y(y - r * 0.2), this.px(r * 1.05), 0, Math.PI * 2);
    c.fill();
    c.fillStyle = g;
    c.beginPath();
    c.arc(this.x(x), this.y(y), this.px(r), 0, Math.PI * 2);
    c.fill();
  }
  /** Vertical rib: alternating light and dark lines inside a band. */
  rib(x0: number, x1: number, y0: number, y1: number, pitch = 0.006, alpha = 0.16) {
    const c = this.ctx;
    for (let x = x0; x < x1; x += pitch) {
      c.fillStyle = `rgba(0,0,0,${alpha})`;
      c.fillRect(this.x(x), this.y(y1), this.px(pitch * 0.35), this.px(y1 - y0));
      c.fillStyle = `rgba(255,255,255,${alpha * 0.6})`;
      c.fillRect(this.x(x + pitch * 0.5), this.y(y1), this.px(pitch * 0.25), this.px(y1 - y0));
    }
  }
}

const tee: GarmentDef = {
  id: 'camiseta',
  color: '#ecebe6',
  thread: 'rgba(120,118,110,0.55)',
  fabric: 'cotton',
  repeat: 0.07,
  roughness: 0.92,
  sheen: 0.5,
  hanger: 'wood',
  spec: {
    outline: mirror([[0, -0.075], [-0.045, -0.063], [-0.074, -0.037], [-0.088, -0.018], [-0.205, -0.056], [-0.292, -0.138], [-0.252, -0.205], [-0.214, -0.168], [-0.218, -0.42], [-0.222, -0.655], [0, -0.664]]),
    pins: shoulders([-0.088, -0.018], [-0.205, -0.056]),
    thickness: 0.022,
    spacing: H,
    folds: { depth: 0.014, perMetre: 5 },
  },
  paint(p) {
    const neck: Pt[] = [[-0.09, -0.016], [-0.074, -0.04], [-0.045, -0.066], [0, -0.078], [0.045, -0.066], [0.074, -0.04], [0.09, -0.016]];
    p.ctx.save();
    p.ctx.lineWidth = p.px(0.016);
    p.ctx.strokeStyle = 'rgba(0,0,0,0.07)';
    p.path(neck);
    p.ctx.stroke();
    p.ctx.restore();
    p.stitch(neck.map(([x, y]) => [x, y - 0.012] as Pt), this.thread);
    p.seam([[-0.088, -0.018], [-0.205, -0.056]], 0.12);
    p.seam([[0.088, -0.018], [0.205, -0.056]], 0.12);
    for (const s of [-1, 1]) {
      p.seam([[0.2 * s, -0.06], [0.214 * s, -0.168]], 0.1);
      p.stitch([[0.28 * s, -0.145], [0.243 * s, -0.198]], this.thread);
    }
    p.stitch([[-0.22, -0.635], [0.22, -0.645]], this.thread);
    p.stitch([[-0.22, -0.643], [0.22, -0.653]], this.thread);
  },
};

const cardigan: GarmentDef = {
  id: 'cardigan',
  color: '#b39578',
  thread: 'rgba(70,52,38,0.5)',
  fabric: 'knit',
  repeat: 0.06,
  roughness: 0.95,
  sheen: 0.55,
  hanger: 'wood',
  spec: {
    outline: mirror([[0, -0.05], [-0.05, -0.044], [-0.08, -0.026], [-0.092, -0.016], [-0.212, -0.058], [-0.272, -0.15], [-0.33, -0.555], [-0.266, -0.572], [-0.236, -0.205], [-0.226, -0.24], [-0.232, -0.575], [0, -0.585]]),
    pins: shoulders([-0.092, -0.016], [-0.212, -0.058]),
    thickness: 0.034,
    spacing: H,
    folds: { depth: 0.012, perMetre: 4 },
  },
  paint(p) {
    const c = p.ctx;
    // Cable columns either side of the button band.
    for (const cx of [-0.075, 0.075, -0.16, 0.16]) {
      for (let y = -0.07; y > -0.52; y -= 0.04) {
        for (const dir of [-1, 1]) {
          c.save();
          c.lineCap = 'round';
          c.strokeStyle = 'rgba(0,0,0,0.22)';
          c.lineWidth = p.px(0.013);
          p.path([[cx - 0.014 * dir, y], [cx + 0.014 * dir, y - 0.04]]);
          c.stroke();
          c.strokeStyle = 'rgba(255,240,220,0.22)';
          c.lineWidth = p.px(0.007);
          p.path([[cx - 0.014 * dir - 0.002, y + 0.002], [cx + 0.014 * dir - 0.002, y - 0.038]]);
          c.stroke();
          c.restore();
        }
      }
    }
    p.rib(-0.24, 0.24, -0.585, -0.53, 0.007, 0.18);
    p.seam([[-0.02, -0.03], [-0.02, -0.585]], 0.18);
    p.seam([[0.02, -0.03], [0.02, -0.585]], 0.12);
    for (let i = 0; i < 5; i++) p.button(0, -0.08 - i * 0.1, 0.012, '#2b2522');
    for (const s of [-1, 1]) p.seam([[0.212 * s, -0.058], [0.236 * s, -0.205]], 0.12);
  },
};

const jacket: GarmentDef = {
  id: 'cazadora',
  color: '#e8ae16',
  thread: 'rgba(150,92,10,0.85)',
  fabric: 'twill',
  repeat: 0.1,
  roughness: 0.82,
  sheen: 0.35,
  hanger: 'wood',
  spec: {
    outline: mirror([[0, -0.068], [-0.05, -0.058], [-0.085, -0.022], [-0.095, -0.012], [-0.226, -0.06], [-0.292, -0.16], [-0.342, -0.6], [-0.276, -0.615], [-0.246, -0.215], [-0.24, -0.25], [-0.24, -0.6], [0, -0.606]]),
    pins: shoulders([-0.095, -0.012], [-0.226, -0.06]),
    thickness: 0.04,
    spacing: H,
    folds: { depth: 0.012, perMetre: 3.2 },
  },
  paint(p) {
    const t = this.thread;
    for (const s of [-1, 1]) {
      // Collar
      p.fillPoly([[0.095 * s, -0.012], [0.11 * s, -0.06], [0.03 * s, -0.12], [0.005 * s, -0.07], [0.05 * s, -0.058]], 'rgba(0,0,0,0.08)');
      p.seam([[0.11 * s, -0.06], [0.03 * s, -0.12]], 0.2);
      p.stitch([[0.1 * s, -0.064], [0.034 * s, -0.112]], t);
      // Yoke, pocket flaps, front panels
      p.seam([[0.02 * s, -0.14], [0.235 * s, -0.11]], 0.18);
      p.stitch([[0.02 * s, -0.148], [0.235 * s, -0.118]], t);
      p.fillPoly([[0.06 * s, -0.17], [0.17 * s, -0.17], [0.17 * s, -0.215], [0.115 * s, -0.232], [0.06 * s, -0.215]], 'rgba(0,0,0,0.07)');
      p.seam([[0.06 * s, -0.215], [0.115 * s, -0.232], [0.17 * s, -0.215]], 0.2);
      p.stitch([[0.065 * s, -0.208], [0.115 * s, -0.224], [0.165 * s, -0.208]], t);
      p.button(0.115 * s, -0.205, 0.006, '#8a8172');
      p.seam([[0.115 * s, -0.232], [0.11 * s, -0.53]], 0.14);
      p.stitch([[0.123 * s, -0.24], [0.118 * s, -0.53]], t);
      p.seam([[0.226 * s, -0.06], [0.246 * s, -0.215]], 0.12);
      // Cuff
      p.seam([[0.333 * s, -0.55], [0.27 * s, -0.565]], 0.2);
      p.button(0.3 * s, -0.585, 0.005, '#8a8172');
    }
    p.seam([[-0.24, -0.535], [0.24, -0.535]], 0.2);
    p.stitch([[-0.24, -0.545], [0.24, -0.545]], t);
    p.seam([[0.012, -0.07], [0.012, -0.606]], 0.24);
    p.stitch([[0.024, -0.075], [0.024, -0.6]], t);
    for (let i = 0; i < 6; i++) p.button(-0.006, -0.1 - i * 0.085, 0.007, '#8a8172');
  },
};

const jersey: GarmentDef = {
  id: 'jersey',
  color: '#1f2d4d',
  thread: 'rgba(0,0,0,0.3)',
  fabric: 'knit',
  repeat: 0.05,
  roughness: 0.96,
  sheen: 1,
  hanger: 'wood',
  spec: {
    outline: mirror([[0, -0.07], [-0.05, -0.058], [-0.078, -0.031], [-0.09, -0.018], [-0.21, -0.058], [-0.268, -0.15], [-0.322, -0.6], [-0.26, -0.615], [-0.232, -0.21], [-0.222, -0.24], [-0.226, -0.62], [0, -0.63]]),
    pins: shoulders([-0.09, -0.018], [-0.21, -0.058]),
    thickness: 0.03,
    spacing: H,
    folds: { depth: 0.012, perMetre: 4.2 },
  },
  paint(p) {
    const c = p.ctx;
    const cream = '#e7e1d3';
    const red = '#8c2433';
    // Cream yoke with a dotted band, like the jersey in the app's wardrobe.
    p.fillPoly([[-0.4, 0.05], [0.4, 0.05], [0.4, -0.16], [-0.4, -0.16]], cream);
    for (let x = -0.3; x < 0.31; x += 0.024) p.fillPoly([[x, -0.12], [x + 0.008, -0.12], [x + 0.008, -0.13], [x, -0.13]], '#1f2d4d');
    // Zigzag bands at the hem and the cuffs.
    const band = (y0: number) => {
      p.fillPoly([[-0.4, y0], [0.4, y0], [0.4, y0 - 0.08], [-0.4, y0 - 0.08]], cream);
      c.fillStyle = red;
      c.beginPath();
      for (let x = -0.4; x < 0.4; x += 0.03) {
        c.moveTo(p.x(x), p.y(y0 - 0.012));
        c.lineTo(p.x(x + 0.015), p.y(y0 - 0.05));
        c.lineTo(p.x(x + 0.03), p.y(y0 - 0.012));
      }
      c.fill();
      p.fillPoly([[-0.4, y0 - 0.06], [0.4, y0 - 0.06], [0.4, y0 - 0.068], [-0.4, y0 - 0.068]], '#1f2d4d');
    };
    band(-0.47);
    p.fillPoly([[-0.4, -0.55], [0.4, -0.55], [0.4, -0.65], [-0.4, -0.65]], '#1f2d4d');
    p.rib(-0.24, 0.24, -0.63, -0.58, 0.006, 0.2);
    p.ctx.save();
    p.ctx.lineWidth = p.px(0.014);
    p.ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    p.path([[-0.09, -0.016], [-0.06, -0.055], [0, -0.075], [0.06, -0.055], [0.09, -0.016]]);
    p.ctx.stroke();
    p.ctx.restore();
    for (const s of [-1, 1]) p.seam([[0.21 * s, -0.058], [0.232 * s, -0.21]], 0.14);
  },
};

const jeans: GarmentDef = {
  id: 'vaquero',
  color: '#9fb4cc',
  thread: 'rgba(196,128,44,0.9)',
  fabric: 'denim',
  repeat: 0.14,
  roughness: 0.86,
  sheen: 0.3,
  hanger: 'clip',
  spec: {
    outline: mirror([[0, -0.02], [-0.19, -0.02], [-0.204, -0.12], [-0.214, -0.26], [-0.2, -0.95], [-0.048, -0.95], [-0.022, -0.34], [0, -0.31]]),
    pins: [[[-0.19, -0.02], [0.19, -0.02]]],
    thickness: 0.024,
    spacing: H,
    folds: { depth: 0.01, perMetre: 6 },
  },
  paint(p) {
    const t = this.thread;
    p.seam([[-0.2, -0.068], [0.2, -0.068]], 0.22);
    p.stitch([[-0.2, -0.03], [0.2, -0.03]], t);
    p.stitch([[-0.2, -0.06], [0.2, -0.06]], t);
    for (const x of [-0.17, -0.07, 0.07, 0.17]) p.fillPoly([[x - 0.006, -0.018], [x + 0.006, -0.018], [x + 0.006, -0.08], [x - 0.006, -0.08]], 'rgba(0,0,0,0.12)');
    p.seam([[0.0, -0.068], [0.0, -0.3]], 0.24);
    p.stitch([[0.03, -0.07], [0.03, -0.22], [0.02, -0.26], [0.002, -0.28]], t);
    p.button(0, -0.045, 0.008, '#b8b2a5');
    for (const s of [-1, 1]) {
      p.seam([[0.17 * s, -0.068], [0.175 * s, -0.1], [0.195 * s, -0.135]], 0.25);
      p.stitch([[0.16 * s, -0.07], [0.168 * s, -0.105], [0.198 * s, -0.142]], t);
      p.button(0.168 * s, -0.08, 0.004, '#b07436');
      p.seam([[0.208 * s, -0.14], [0.2 * s, -0.95]], 0.12);
      p.stitch([[0.19 * s, -0.16], [0.182 * s, -0.94]], t);
      p.stitch([[0.2 * s, -0.928], [0.05 * s, -0.928]], t);
      // Knee and thigh wear, lighter like washed denim.
      const g = p.ctx.createRadialGradient(p.x(0.12 * s), p.y(-0.42), 0, p.x(0.12 * s), p.y(-0.42), p.px(0.12));
      g.addColorStop(0, 'rgba(255,255,255,0.18)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      p.ctx.fillStyle = g;
      p.ctx.fillRect(p.x(0), p.y(-0.2), p.px(0.3 * s), p.px(0.5));
    }
  },
};

/** Left to right on the rail. */
export const GARMENTS: readonly GarmentDef[] = [jacket, tee, jeans, cardigan, jersey];

