/**
 * Home page. The 3D rail only loads where it runs well: WebGL2, more than four cores, a laptop-sized
 * viewport and no reduced-motion preference. Everywhere else the page keeps the still render (the poster),
 * and three.js is never downloaded.
 */
import './styles/base.css';
import './styles/home.css';

export function canRunLiveHero(env: {
  reducedMotion: boolean;
  cores: number | undefined;
  width: number;
  height: number;
  webgl2: boolean;
  saveData: boolean;
}): boolean {
  return !env.reducedMotion && !env.saveData && env.webgl2 && (env.cores ?? 8) > 4 && env.width >= 900 && env.height >= 560;
}

async function boot() {
  const section = document.querySelector<HTMLElement>('.hero');
  const stage = section?.querySelector<HTMLElement>('.hero__stage');
  const canvas = stage?.querySelector<HTMLCanvasElement>('canvas');
  if (!section || !stage || !canvas) return;
  const still = new URLSearchParams(location.search).has('still');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const live = still || canRunLiveHero({
    reducedMotion: motion.matches,
    cores: navigator.hardwareConcurrency,
    width: innerWidth,
    height: innerHeight,
    webgl2: !!document.createElement('canvas').getContext('webgl2'),
    saveData: !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData,
  });
  if (!live) return;
  document.documentElement.classList.add('hero-live');
  if (still) document.documentElement.classList.add('hero-still');
  try {
    const { startHero } = await import('./hero/scene.ts');
    const hero = await startHero({ section, stage, canvas, cells: [...section.querySelectorAll<HTMLElement>('[data-garment]')], still });
    stage.classList.add('is-ready');
    const stop = () => {
      hero.dispose();
      document.documentElement.classList.remove('hero-live');
    };
    motion.addEventListener('change', (e) => e.matches && stop(), { once: true });
    addEventListener('pagehide', (e) => !e.persisted && hero.dispose(), { once: true });
  } catch (err) {
    console.warn('DressIt: 3D hero unavailable, showing the still image.', err);
    document.documentElement.classList.remove('hero-live');
  }
}

if (typeof document !== 'undefined') void boot();
