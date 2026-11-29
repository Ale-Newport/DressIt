import type { CalendarLookDto } from '@dressit/shared';
import type { TFunction } from 'i18next';

import { outfitTitle } from '@/components/outfits/OutfitThumb';
import { capitalize, formatLongDate } from '@/lib/format';
import { subcategoryLabel } from '@/lib/vocab';

import type { DayLook } from './model';

/** "Conjunto de trabajo" or the garments' names when the look has no name. */
export function lookName(look: CalendarLookDto): string {
  if (look.outfit.name) return look.outfit.name;
  const garments = look.outfit.items.map((i) => i.garment?.name || (i.garment ? subcategoryLabel(i.garment.subcategory) : null)).filter(Boolean);
  return garments.length ? garments.slice(0, 3).join(', ') : outfitTitle(look.outfit);
}

/** Screen-reader label of a calendar day: "Martes, 3 de diciembre, look puesto: …". */
export function dayA11yLabel(t: TFunction<'calendar'>, date: string, dl: DayLook, today: string): string {
  const when = date === today ? `${t('day.today')}, ${formatLongDate(date)}` : capitalize(formatLongDate(date));
  const preparing = dl.look?.render.status === 'pending' ? `, ${t('day.a11yPreparing')}` : '';
  switch (dl.state) {
    case 'worn':
      return t('day.a11yWorn', { date: when, name: lookName(dl.look!) }) + preparing;
    case 'planned':
      return t('day.a11yPlanned', { date: when, name: lookName(dl.look!) }) + preparing;
    case 'missed':
      return t('day.a11yMissed', { date: when, name: lookName(dl.look!) }) + preparing;
    case 'garments':
      return t('day.a11yGarments', { date: when, names: dl.garments.map((g) => g.name || subcategoryLabel(g.subcategory)).join(', ') });
    default:
      return date >= today ? t('day.a11yEmptyFuture', { date: when }) : t('day.a11yEmptyPast', { date: when });
  }
}
