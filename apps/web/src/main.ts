/**
 * Home page. The clothes rail works with CSS alone (hover and keyboard focus turn a garment); this adds the
 * caption, tap to turn on touch screens and the arrows (src/hero/rail-client.ts).
 */
import './styles/base.css';
import './styles/home.css';
import { startRail } from './hero/rail-client.ts';

if (typeof document !== 'undefined') {
  const rail = document.querySelector<HTMLElement>('[data-rail]');
  if (rail) startRail(rail);
}
