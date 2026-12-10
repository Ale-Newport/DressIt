/**
 * The home page's clothes rail: real photos of garments on hangers (made by DressIt's studio photo generator
 * from openly licensed photos, see /credits/), side on by default. Pointing at one turns it to the front and
 * its hanger swings a little on the rail. The markup is written at build time (railHtml, through the
 * <!-- @rail --> marker), so the rail shows and turns with CSS alone; rail-client.ts adds the arrows, touch
 * and the caption.
 */
export interface RailView {
  /** Image size in CSS pixels at scale 1 (the files are twice that). */
  w: number;
  h: number;
  /** Horizontal position of the hanger's hook in the image, CSS pixels from the left. */
  hook: number;
}

export interface RailGarment {
  id: string;
  name: string;
  side: RailView;
  front: RailView;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function view(g: RailGarment, kind: 'side' | 'front', lazy: boolean): string {
  const v = g[kind];
  return `<img class="garment__${kind}" src="/img/rail/${g.id}-${kind}.webp" width="${v.w}" height="${v.h}" alt="" decoding="async"${lazy ? ' loading="lazy"' : ''}>`;
}

/** One <li> per garment. Sizes go in custom properties so CSS can scale the whole rail per breakpoint. */
export function railHtml(items: readonly RailGarment[]): string {
  return items
    .map((g, i) => {
      const vars = `--i:${i};--sw:${g.side.w};--sh:${g.side.h};--sk:${g.side.hook};--fw:${g.front.w};--fh:${g.front.h};--fk:${g.front.hook}`;
      return `<li class="garment" style="${vars}"><button class="garment__btn" type="button" aria-pressed="false" data-name="${esc(g.name)}"><span class="sr-only">${esc(g.name)}</span><span class="garment__hang">${view(g, 'side', false)}${view(g, 'front', i > 5)}</span></button></li>`;
    })
    .join('');
}
