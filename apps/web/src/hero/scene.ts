/**
 * The hero: a rail with five garments simulated as cloth (cloth.ts), lit like a studio. Garments sway, answer
 * the pointer (push on hover, drag to pull) and the scroll; scrolling through the hero lifts them off their
 * hangers and lays them flat on the app's wardrobe grid (the HTML tiles in .hero__grid), where the real
 * cut-outs take over. Paused off-screen and in hidden tabs; everything is disposed on pagehide.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Group,
  HemisphereLight,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  RepeatWrapping,
  Scene,
  SpotLight,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  BoxGeometry,
  DirectionalLight,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Cloth } from './cloth.ts';
import { GARMENTS, Painter, type GarmentDef } from './garments.ts';
import { introHidden } from './intro.ts';

export interface HeroElements {
  section: HTMLElement;
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  /** Grid cells with data-garment, where each garment lands. */
  cells: HTMLElement[];
  /** Still frame for capture (poster/OG): no text, fixed framing. */
  still?: boolean;
}

const WALL = '#f6f2ec';
const RAIL_Y = 1.32;
const HOOK = 0.155;
const SPACING = 0.62;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Item {
  def: GarmentDef;
  cloth: Cloth;
  mesh: Mesh<BufferGeometry, MeshPhysicalMaterial>;
  display: Float32Array;
  pivot: Group;
  x: number;
  angle: number;
  omega: number;
  tilt: number;
  tiltOmega: number;
  cell: HTMLElement | undefined;
  phase: number;
}

function hangerGroup(kind: 'wood' | 'clip', wood: Material, metal: Material, clip: Material): Group {
  const g = new Group();
  // Hook: up from the bar, over the rail and down its back.
  const hook: Vector3[] = [new Vector3(0, -HOOK + 0.012, 0), new Vector3(0, -0.03, 0)];
  for (let a = -90; a <= 215; a += 15) {
    const r = (a * Math.PI) / 180;
    hook.push(new Vector3(0, Math.sin(r) * 0.0165, Math.cos(r) * 0.0165));
  }
  g.add(new Mesh(new TubeGeometry(new CatmullRomCurve3(hook), 48, 0.0026, 8), metal));
  if (kind === 'wood') {
    const bar = [-0.218, -0.12, 0, 0.12, 0.218].map((x) => new Vector3(x, -HOOK - 0.06 * Math.pow(Math.abs(x) / 0.218, 1.15), 0));
    g.add(new Mesh(new TubeGeometry(new CatmullRomCurve3(bar), 40, 0.0085, 12), wood));
  } else {
    const bar = new Mesh(new CylinderGeometry(0.005, 0.005, 0.42, 12), metal);
    bar.rotation.z = Math.PI / 2;
    bar.position.y = -HOOK;
    g.add(bar);
    for (const s of [-1, 1]) {
      const c = new Mesh(new BoxGeometry(0.034, 0.05, 0.016), clip);
      c.position.set(0.15 * s, -HOOK - 0.022, 0);
      g.add(c);
    }
  }
  for (const m of g.children) m.castShadow = true;
  return g;
}

async function fabricMaps(loader: TextureLoader) {
  const names = ['denim', 'twill', 'knit', 'rib', 'cotton'] as const;
  const load = (u: string) => loader.loadAsync(u);
  const pairs = await Promise.all(names.map(async (n) => [n, await load(`${import.meta.env.BASE_URL}textures/${n}-albedo.webp`), await load(`${import.meta.env.BASE_URL}textures/${n}-normal.webp`)] as const));
  return Object.fromEntries(pairs.map(([n, albedo, normal]) => [n, { albedo, normal }])) as Record<(typeof names)[number], { albedo: Texture; normal: Texture }>;
}

/** The printed side: colour, fabric detail at its real scale, seams and trims, an edge shade for volume. */
function paintTexture(def: GarmentDef, cloth: Cloth, albedo: Texture): CanvasTexture {
  const { minX, maxX, minY, maxY } = cloth.bbox;
  const scale = 1024 / Math.max(maxX - minX, maxY - minY);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((maxX - minX) * scale);
  canvas.height = Math.ceil((maxY - minY) * scale);
  const ctx = canvas.getContext('2d')!;
  const p = new Painter(ctx, scale, minX, maxY);
  ctx.fillStyle = def.color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  def.paint(p);
  const img = albedo.image as CanvasImageSource & { width: number };
  const pattern = ctx.createPattern(img, 'repeat')!;
  pattern.setTransform(new DOMMatrix().scale((def.repeat * scale) / img.width));
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'source-over';
  p.path(def.spec.outline, true);
  ctx.lineWidth = p.px(0.028);
  ctx.strokeStyle = 'rgba(0,0,0,0.13)';
  ctx.stroke();
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export async function startHero(el: HeroElements): Promise<{ dispose: () => void }> {
  // The intro's link and call to action: inert while the intro is faded out (introHidden).
  const actions = el.section.querySelector<HTMLElement>('.hero__actions');
  const renderer = new WebGLRenderer({ canvas: el.canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!el.still });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, el.still ? 2 : 1.75));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  scene.background = new Color(WALL);
  const pmrem = new PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.38;

  const camera = new PerspectiveCamera(28, 1, 0.1, 40);

  const key = new SpotLight('#fff4e6', 60, 0, 0.75, 1, 1.15);
  key.position.set(-3.2, 2.9, 2.6);
  key.target.position.set(1.1, 0.55, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 4;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 9;
  scene.add(key, key.target);
  scene.add(new HemisphereLight('#ffffff', '#bdb2a4', 0.42));
  const rim = new DirectionalLight('#eaf0ff', 0.6);
  rim.position.set(3, 2, -1);
  scene.add(rim);

  const wallMat = new MeshStandardMaterial({ color: '#efe9e1', roughness: 1, emissive: WALL, emissiveIntensity: 0.32 });
  const wall = new Mesh(new PlaneGeometry(16, 8), wallMat);
  wall.position.set(1, 0.8, -0.44);
  wall.receiveShadow = true;
  scene.add(wall);

  const metal = new MeshStandardMaterial({ color: '#cfccc6', metalness: 1, roughness: 0.26, transparent: true });
  const wood = new MeshStandardMaterial({ color: '#c4a17c', roughness: 0.45, transparent: true });
  const clipMat = new MeshStandardMaterial({ color: '#2a2a28', roughness: 0.6, transparent: true });
  const railGroup = new Group();
  const rail = new Mesh(new CylinderGeometry(0.0125, 0.0125, 6, 24), metal);
  rail.rotation.z = Math.PI / 2;
  rail.position.set(2.3, RAIL_Y, 0);
  rail.castShadow = true;
  railGroup.add(rail);
  const bracket = new Mesh(new CylinderGeometry(0.009, 0.009, 0.44, 12), metal);
  bracket.rotation.x = Math.PI / 2;
  bracket.position.set(-0.62, RAIL_Y, -0.22);
  bracket.castShadow = true;
  const plate = new Mesh(new CylinderGeometry(0.03, 0.03, 0.01, 24), metal);
  plate.rotation.x = Math.PI / 2;
  plate.position.set(-0.62, RAIL_Y, -0.435);
  railGroup.add(bracket, plate);
  scene.add(railGroup);

  const maps = await fabricMaps(new TextureLoader());
  const items: Item[] = GARMENTS.map((def, i) => {
    const cloth = new Cloth(def.spec);
    const x = i * SPACING;
    const pivot = hangerGroup(def.hanger, wood, metal, clipMat);
    pivot.position.set(x, RAIL_Y, 0);
    scene.add(pivot);
    // Place the cloth under its hanger.
    for (let v = 0; v < cloth.n; v++) {
      cloth.pos[v * 3] = cloth.prev[v * 3] = cloth.rest[v * 3]! + x;
      cloth.pos[v * 3 + 1] = cloth.prev[v * 3 + 1] = cloth.rest[v * 3 + 1]! + RAIL_Y - HOOK;
    }
    const display = Float32Array.from(cloth.pos);
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(display, 3));
    const { minX, maxX, minY, maxY } = cloth.bbox;
    const uv = new Float32Array(cloth.n * 2);
    const uv1 = new Float32Array(cloth.n * 2);
    for (let v = 0; v < cloth.n; v++) {
      const fx = cloth.flat[v * 2]!, fy = cloth.flat[v * 2 + 1]!;
      uv[v * 2] = (fx - minX) / (maxX - minX);
      uv[v * 2 + 1] = (fy - minY) / (maxY - minY);
      uv1[v * 2] = fx / def.repeat;
      uv1[v * 2 + 1] = fy / def.repeat;
    }
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    geo.setAttribute('uv1', new BufferAttribute(uv1, 2));
    geo.setIndex(new BufferAttribute(cloth.index, 1));
    geo.computeVertexNormals();
    const normal = maps[def.fabric].normal.clone();
    normal.wrapS = normal.wrapT = RepeatWrapping;
    normal.channel = 1;
    normal.needsUpdate = true;
    const base = new Color(def.color);
    const mat = new MeshPhysicalMaterial({
      map: paintTexture(def, cloth, maps[def.fabric].albedo),
      normalMap: normal,
      normalScale: new Vector2(0.9, 0.9),
      roughness: def.roughness,
      sheen: def.sheen,
      sheenRoughness: 0.55,
      sheenColor: base.clone().lerp(new Color('#ffffff'), 0.35),
      transparent: true,
    });
    const mesh = new Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { def, cloth, mesh, display, pivot, x, angle: Math.sin(i * 2.4) * 0.04, omega: 0, tilt: 0, tiltOmega: 0, cell: el.cells.find((c) => c.dataset.garment === def.id), phase: i * 1.7 };
  });

  // ---- framing -------------------------------------------------------------------------------------------
  let width = 1, height = 1;
  const frame = () => {
    const r = el.canvas.getBoundingClientRect();
    width = Math.max(1, r.width);
    height = Math.max(1, r.height);
    renderer.setSize(width, height, false);
    const aspect = width / height;
    camera.aspect = aspect;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    // Wide: the rail starts after the headline and runs off the right edge. Narrow: under the text.
    const wide = aspect > 1.15 && !el.still;
    const left = -0.42, right = wide ? 1.98 : el.still ? 2.2 : 1.55;
    const startAt = wide ? 0.44 : 0.04;
    const visW = (right - left) / (1 - startAt);
    const dist = visW / aspect / 2 / tan;
    const visH = visW / aspect;
    const cx = left - startAt * visW + visW / 2;
    const cy = wide || el.still ? 0.74 : 0.74 + visH * 0.18;
    camera.position.set(cx, cy + 0.12, dist);
    camera.lookAt(cx, cy, 0);
    camera.updateProjectionMatrix();
    key.shadow.camera.updateProjectionMatrix();
  };
  frame();
  const ro = new ResizeObserver(frame);
  ro.observe(el.canvas);

  // ---- pointer -------------------------------------------------------------------------------------------
  const ray = new Raycaster();
  const ndc = new Vector2();
  const tmp = new Vector3();
  let pointer: { x: number; y: number } | null = null;
  let lastHit: Vector3 | null = null;
  let hoverVel = new Vector3();
  let drag: { item: Item; v: number; z: number; target: Vector3 } | null = null;
  let progress = 0;

  const toNdc = (e: PointerEvent) => {
    const r = el.canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  const hit = () => {
    ray.setFromCamera(ndc, camera);
    for (const it of items) it.mesh.geometry.computeBoundingSphere();
    const hits = ray.intersectObjects(items.map((i) => i.mesh), false);
    return hits[0];
  };
  const onMove = (e: PointerEvent) => {
    pointer = { x: e.clientX, y: e.clientY };
    if (progress > 0.06) return;
    toNdc(e);
    if (drag) {
      ray.setFromCamera(ndc, camera);
      const t = (drag.z - ray.ray.origin.z) / ray.ray.direction.z;
      drag.target.copy(ray.ray.origin).addScaledVector(ray.ray.direction, t);
      return;
    }
    const h = hit();
    el.canvas.style.cursor = h ? 'grab' : '';
    if (h) {
      if (lastHit) hoverVel.subVectors(h.point, lastHit).multiplyScalar(60).clampLength(0, 2.5);
      lastHit = h.point.clone();
    } else lastHit = null;
  };
  const onDown = (e: PointerEvent) => {
    if (progress > 0.06 || e.button !== 0) return;
    toNdc(e);
    const h = hit();
    if (!h || !h.face) return;
    const item = items.find((i) => i.mesh === h.object)!;
    const { a, b, c } = h.face;
    const d = (v: number) => tmp.fromArray(item.cloth.pos, v * 3).distanceToSquared(h.point);
    const v = [a, b, c].sort((p, q) => d(p) - d(q))[0]!;
    if (!item.cloth.inv[v]) return;
    drag = { item, v, z: h.point.z, target: h.point.clone() };
    item.cloth.inv[v] = 0;
    el.canvas.setPointerCapture(e.pointerId);
    el.canvas.style.cursor = 'grabbing';
  };
  const onUp = () => {
    if (!drag) return;
    drag.item.cloth.inv[drag.v] = 1;
    drag = null;
    el.canvas.style.cursor = '';
  };
  el.canvas.addEventListener('pointermove', onMove);
  el.canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointerup', onUp);
  el.canvas.addEventListener('pointerleave', () => { lastHit = null; });

  // ---- scroll --------------------------------------------------------------------------------------------
  let lastScroll = window.scrollY;
  let scrollKick = 0;
  const readProgress = () => {
    const r = el.section.getBoundingClientRect();
    const span = r.height - window.innerHeight;
    return span > 0 ? Math.min(1, Math.max(0, -r.top / span)) : 0;
  };

  // ---- simulation ----------------------------------------------------------------------------------------
  let time = 0;
  const pinTargets = (it: Item) => {
    const ca = Math.cos(it.angle), sa = Math.sin(it.angle);
    const ct = Math.cos(it.tilt), st = Math.sin(it.tilt);
    const { cloth } = it;
    for (const v of cloth.pinned) {
      const x = cloth.rest[v * 3]!, y = cloth.rest[v * 3 + 1]! - HOOK, z = cloth.rest[v * 3 + 2]!;
      // Swing about z (sideways), then tilt about x (towards the wall), around the hook on the rail.
      const x1 = x * ca - y * sa, y1 = x * sa + y * ca;
      const y2 = y1 * ct - z * st, z2 = y1 * st + z * ct;
      const i = v * 3;
      cloth.pos[i] = cloth.prev[i] = it.x + x1;
      cloth.pos[i + 1] = cloth.prev[i + 1] = RAIL_Y + y2;
      cloth.pos[i + 2] = cloth.prev[i + 2] = z2;
    }
    it.pivot.rotation.set(it.tilt, 0, it.angle, 'XYZ');
  };

  const step = (dt: number) => {
    time += dt;
    const gust = 0.16 + Math.min(1.2, Math.abs(scrollKick) * 0.02);
    for (const it of items) {
      it.omega += (-16 * it.angle - 2.4 * it.omega) * dt;
      it.angle += it.omega * dt;
      it.tiltOmega += (-14 * it.tilt - 2.2 * it.tiltOmega) * dt;
      it.tilt += it.tiltOmega * dt;
      pinTargets(it);
      const { cloth } = it;
      const ph = it.phase;
      const flat = cloth.flat;
      cloth.step(dt, 6, 0.993, (v, a) => {
        const fx = flat[v * 2]!, fy = flat[v * 2 + 1]!;
        a[0] = a[0]! + gust * (Math.sin(time * 0.9 + fx * 3 + ph) * 0.7 + Math.sin(time * 2.3 + fy * 5) * 0.3);
        a[2] = a[2]! + gust * 1.3 * Math.sin(time * 0.75 + fx * 2.1 + fy * 1.7 + ph);
      });
      if (drag?.item === it) {
        const i = drag.v * 3;
        const p = cloth.pos;
        tmp.set(p[i]!, p[i + 1]!, p[i + 2]!).lerp(drag.target, 0.35);
        cloth.prev[i] = p[i]!; cloth.prev[i + 1] = p[i + 1]!; cloth.prev[i + 2] = p[i + 2]!;
        p[i] = tmp.x; p[i + 1] = tmp.y; p[i + 2] = tmp.z;
        it.omega += (drag.target.x - it.x) * 0.02;
      }
    }
    // Hover: the cloth under the pointer is pushed along the pointer's path and a little back.
    if (lastHit && !drag && hoverVel.lengthSq() > 0.0004) {
      for (const it of items) {
        const { pos, prev, inv, n } = it.cloth;
        for (let v = 0; v < n; v++) {
          if (!inv[v]) continue;
          const i = v * 3;
          const dx = pos[i]! - lastHit.x, dy = pos[i + 1]! - lastHit.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > 0.012) continue;
          const f = (1 - d2 / 0.012) * dt * 0.55;
          prev[i] = prev[i]! - hoverVel.x * f;
          prev[i + 1] = prev[i + 1]! - hoverVel.y * f;
          prev[i + 2] = prev[i + 2]! + hoverVel.length() * f * 0.6;
        }
      }
      hoverVel.multiplyScalar(0.8);
    }
  };

  // Let the garments settle before the first frame is shown.
  for (let i = 0; i < 150; i++) step(1 / 120);

  // ---- per-frame display (scroll transition) -------------------------------------------------------------
  // fwd is the camera's +z: from the scene towards the viewer.
  const right = new Vector3(), up = new Vector3(), fwd = new Vector3(), origin = new Vector3();
  const cellTarget = (cell: HTMLElement) => {
    const img = (cell.querySelector('img') ?? cell) as HTMLElement;
    const r = img.getBoundingClientRect();
    const c = el.canvas.getBoundingClientRect();
    const at = (sx: number, sy: number, out: Vector3) => {
      ndc.set(((sx - c.left) / c.width) * 2 - 1, -((sy - c.top) / c.height) * 2 + 1);
      out.set(ndc.x, ndc.y, 0.5).unproject(camera).sub(camera.position).normalize();
      const t = camera.position.z / -out.z; // plane z = 0 seen straight on
      return out.multiplyScalar(t).add(camera.position);
    };
    const tl = at(r.left, r.top, new Vector3());
    const br = at(r.right, r.bottom, new Vector3());
    return { center: tl.clone().add(br).multiplyScalar(0.5), w: Math.abs(br.x - tl.x), h: Math.abs(tl.y - br.y) };
  };

  const display = () => {
    camera.matrixWorld.extractBasis(right, up, fwd);
    for (const [k, it] of items.entries()) {
      const { cloth } = it;
      const t = smooth(0.1 + k * 0.035, 0.52 + k * 0.035, progress);
      const out = it.display;
      if (t <= 0 || !it.cell) {
        out.set(cloth.pos);
      } else {
        const cell = cellTarget(it.cell);
        const { minX, maxX, minY, maxY } = cloth.bbox;
        const s = Math.min((cell.w * 0.86) / (maxX - minX), (cell.h * 0.86) / (maxY - minY));
        const mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
        // Lift towards the camera on the way, so garments pass in front of each other cleanly.
        const lift = Math.sin(t * Math.PI) * (0.25 + k * 0.05);
        const e = t * t * (3 - 2 * t);
        for (let v = 0; v < cloth.n; v++) {
          const i = v * 3;
          const fx = (cloth.flat[v * 2]! - mx) * s, fy = (cloth.flat[v * 2 + 1]! - my) * s;
          const fz = cloth.side[v]! * 0.002 + lift;
          origin.copy(cell.center).addScaledVector(right, fx).addScaledVector(up, fy).addScaledVector(fwd, fz);
          out[i] = cloth.pos[i]! + (origin.x - cloth.pos[i]!) * e;
          out[i + 1] = cloth.pos[i + 1]! + (origin.y - cloth.pos[i + 1]!) * e;
          out[i + 2] = cloth.pos[i + 2]! + (origin.z - cloth.pos[i + 2]!) * e;
        }
      }
      const geo = it.mesh.geometry;
      geo.attributes.position!.needsUpdate = true;
      geo.computeVertexNormals();
      it.mesh.material.opacity = 1 - smooth(0.7, 0.84, progress);
      it.mesh.visible = it.mesh.material.opacity > 0.01;
      it.mesh.castShadow = progress < 0.3;
    }
    const fade = 1 - smooth(0.06, 0.28, progress);
    for (const m of [metal, wood, clipMat]) m.opacity = fade;
    railGroup.visible = fade > 0.01;
    for (const it of items) it.pivot.visible = fade > 0.01;
    el.stage.style.setProperty('--p', progress.toFixed(4));
    const hidden = introHidden(progress);
    if (actions && actions.inert !== hidden) actions.inert = hidden;
  };

  // ---- loop ----------------------------------------------------------------------------------------------
  let raf = 0;
  let last = performance.now();
  let acc = 0;
  let onScreen = true;
  const tick = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    progress = el.still ? 0 : readProgress();
    const sy = window.scrollY;
    const ds = sy - lastScroll;
    lastScroll = sy;
    scrollKick = scrollKick * 0.9 + ds;
    if (Math.abs(ds) > 0.5 && progress < 0.2) {
      for (const [k, it] of items.entries()) {
        it.omega += Math.max(-2, Math.min(2, ds * 0.0035)) * (k % 2 ? 0.8 : 1);
        it.tiltOmega -= Math.max(-1, Math.min(1, ds * 0.0018));
      }
    }
    if (progress < 0.75) {
      acc += dt;
      let n = 0;
      while (acc >= 1 / 120 && n < 4) {
        step(1 / 120);
        acc -= 1 / 120;
        n++;
      }
      if (n === 4) acc = 0;
    }
    display();
    renderer.render(scene, camera);
    schedule();
  };
  const schedule = () => {
    if (!raf && onScreen && !document.hidden) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  };
  const io = new IntersectionObserver(([e]) => {
    onScreen = !!e?.isIntersecting;
    schedule();
  });
  io.observe(el.section);
  const onVisibility = () => schedule();
  document.addEventListener('visibilitychange', onVisibility);

  display();
  renderer.render(scene, camera);
  schedule();

  const dispose = () => {
    if (actions) actions.inert = false;
    cancelAnimationFrame(raf);
    io.disconnect();
    ro.disconnect();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pointerup', onUp);
    el.canvas.removeEventListener('pointermove', onMove);
    el.canvas.removeEventListener('pointerdown', onDown);
    scene.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats as MeshPhysicalMaterial[]) {
          m.map?.dispose();
          m.normalMap?.dispose();
          m.dispose();
        }
      }
    });
    for (const f of Object.values(maps)) {
      f.albedo.dispose();
      f.normal.dispose();
    }
    envTex.dispose();
    pmrem.dispose();
    renderer.dispose();
  };
  return { dispose };
}
