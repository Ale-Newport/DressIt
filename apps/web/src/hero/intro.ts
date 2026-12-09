/**
 * The hero intro fades out over the first part of the scroll: opacity = 1 - --intro, with
 * --intro = clamp(0, (p - 0.02) / 0.14, 1) in home.css (.hero-live .hero__stage). Keep the two in step.
 */
export function introOpacity(progress: number): number {
  return 1 - Math.min(1, Math.max(0, (progress - 0.02) / 0.14));
}

/** Below this opacity the intro's link and call to action are made inert: out of the tab order, no clicks. */
export function introHidden(progress: number): boolean {
  return introOpacity(progress) < 0.1;
}
