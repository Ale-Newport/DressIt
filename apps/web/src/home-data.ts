/**
 * Content of the home page that comes from images: the clothes rail and the studio photos.
 *
 * RAIL: photos of garments on hangers drawn by DressIt's studio photo generator (FLUX.2 klein 4B) from openly
 * licensed photos, cut out with the vision service; side and front of each, both scaled so the hook-to-hem
 * height matches. Sizes are CSS pixels at scale 1 (the files in public/img/rail/ are twice that). Sources and
 * licences: /credits/.
 */
import type { RailGarment } from './hero/rail.ts';

export const RAIL: readonly RailGarment[] = [
  { id: 'plumifero-oliva', name: 'Plumífero acolchado en verde oliva', side: { w: 90.5, h: 297.0, hook: 44.9 }, front: { w: 229.5, h: 297.0, hook: 116.1 } },
  { id: 'camiseta-blanca', name: 'Camiseta blanca', side: { w: 57.5, h: 241.0, hook: 29.9 }, front: { w: 171.0, h: 241.0, hook: 86.3 } },
  { id: 'gabardina', name: 'Gabardina cruzada en beige', side: { w: 134.5, h: 453.5, hook: 60.7 }, front: { w: 277.5, h: 453.5, hook: 141.6 } },
  { id: 'jersey-marino', name: 'Jersey de punto azul marino con grecas', side: { w: 56.0, h: 274.5, hook: 28.2 }, front: { w: 190.0, h: 274.5, hook: 96.1 } },
  { id: 'vestido-flores', name: 'Vestido midi crudo con flores naranjas', side: { w: 85.0, h: 406.0, hook: 45.0 }, front: { w: 183.5, h: 406.0, hook: 95.7 } },
  { id: 'cazadora-amarilla', name: 'Cazadora de algodón amarilla', side: { w: 76.0, h: 280.0, hook: 37.5 }, front: { w: 172.5, h: 280.0, hook: 86.2 } },
  { id: 'pantalon-negro', name: 'Pantalón negro de campana', side: { w: 90.5, h: 453.5, hook: 44.3 }, front: { w: 189.0, h: 453.5, hook: 94.2 } },
  { id: 'cardigan-camel', name: 'Cárdigan de ochos en camel', side: { w: 59.5, h: 252.0, hook: 32.0 }, front: { w: 174.5, h: 252.0, hook: 88.3 } },
  { id: 'falda-larga', name: 'Falda larga roja de flores', side: { w: 74.5, h: 365.5, hook: 32.5 }, front: { w: 166.5, h: 392.0, hook: 82.8 } },
  { id: 'sudadera-roja', name: 'Sudadera roja con capucha', side: { w: 98.0, h: 285.5, hook: 38.4 }, front: { w: 187.0, h: 285.5, hook: 95.2 } },
  { id: 'vaquero', name: 'Vaquero recto lavado claro', side: { w: 76.0, h: 448.0, hook: 36.8 }, front: { w: 174.0, h: 448.0, hook: 87.5 } },
  { id: 'cazadora-cuero', name: 'Cazadora de piel en marrón tostado', side: { w: 78.0, h: 280.0, hook: 38.0 }, front: { w: 208.0, h: 280.0, hook: 106.3 } },
  { id: 'vestido-hojas', name: 'Vestido cruzado azul marino con hojas', side: { w: 73.5, h: 364.0, hook: 39.2 }, front: { w: 211.0, h: 364.0, hook: 107.0 } },
  { id: 'blazer-negra', name: 'Americana negra', side: { w: 86.5, h: 285.5, hook: 42.0 }, front: { w: 197.0, h: 285.5, hook: 104.2 } },
  { id: 'camiseta-azul', name: 'Camiseta azul cielo', side: { w: 56.0, h: 241.0, hook: 28.9 }, front: { w: 163.5, h: 241.0, hook: 81.9 } },
  { id: 'falda-vaquera', name: 'Falda vaquera de tubo', side: { w: 95.0, h: 266.0, hook: 44.8 }, front: { w: 122.0, h: 266.0, hook: 62.0 } },
  { id: 'cardigan-fino', name: 'Cárdigan fino en camel', side: { w: 62.5, h: 274.5, hook: 33.5 }, front: { w: 181.5, h: 274.5, hook: 90.8 } },
  { id: 'plumifero-azul', name: 'Plumífero azul eléctrico', side: { w: 88.0, h: 280.0, hook: 43.5 }, front: { w: 224.0, h: 280.0, hook: 112.1 } },
];

export interface StudioTile {
  id: string;
  name: string;
  w: number;
  h: number;
}

/** Studio photos made by the app for a test account (public/img/studio/), shown in «Del perchero a tu bolsillo». */
export const STUDIO: readonly StudioTile[] = [
  { id: 'chaqueta-oliva', name: 'Chaqueta acolchada verde oliva', w: 272, h: 350 },
  { id: 'jersey-fair-isle', name: 'Jersey Fair Isle', w: 280, h: 296 },
  { id: 'vaquero-recto', name: 'Vaquero recto', w: 208, h: 350 },
  { id: 'cazadora-amarilla', name: 'Cazadora amarilla', w: 274, h: 350 },
  { id: 'cardigan-ochos', name: 'Cárdigan de ochos', w: 280, h: 270 },
  { id: 'camiseta-pico', name: 'Camiseta de pico', w: 280, h: 292 },
];
