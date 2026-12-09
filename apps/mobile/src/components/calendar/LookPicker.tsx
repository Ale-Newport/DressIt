import type { OutfitDto } from '@dressit/shared';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useDaySuggestions } from '@/api/hooks/calendar';
import { useHistory, useOutfits } from '@/api/hooks';
import { OutfitThumb } from '@/components/outfits/OutfitThumb';
import { addDays } from '@/lib/dates';
import { formatShortDate } from '@/lib/format';
import { space } from '@/theme';

import { EmptyState, ErrorState, SegmentedControl, SkeletonGrid, Text } from '../ui';
import { recentOutfits } from './model';

type Tab = 'suggestions' | 'saved' | 'recent';

export interface LookPickerProps {
  date: string;
  today: string;
  /** The day's event, so the suggestions fit it. */
  eventId: string | null;
  /** The look already on that day (not offered again). */
  excludeOutfitId?: string | null;
  onPick: (outfit: OutfitDto) => void;
  busy?: boolean;
}

/**
 * Choose a day's look: the stylist's suggestions for that day (weather and events; not for past days),
 * saved looks, or one already worn (reuse).
 */
export function LookPicker({ date, today, eventId, excludeOutfitId, onPick, busy }: LookPickerProps) {
  const { t } = useTranslation('calendar');
  const past = date < today;
  const tabs: Tab[] = past ? ['recent', 'saved'] : ['suggestions', 'saved', 'recent'];
  const [tab, setTab] = useState<Tab>(tabs[0]!);
  const suggestions = useDaySuggestions(date, eventId, tab === 'suggestions');
  const saved = useOutfits('saved');
  const history = useHistory(addDays(today, -120), today);
  const recent = useMemo(() => recentOutfits(history.data ?? []), [history.data]);

  const query = tab === 'suggestions' ? suggestions : tab === 'saved' ? saved : history;
  const items: Array<{ outfit: OutfitDto; subtitle?: string }> = (
    tab === 'suggestions'
      ? (suggestions.data?.outfits ?? []).map((outfit) => ({ outfit }))
      : tab === 'saved'
        ? (saved.data ?? []).map((outfit) => ({ outfit }))
        : recent.map((r) => ({ outfit: r.outfit, subtitle: t('picker.lastWorn', { date: formatShortDate(r.lastWorn) }) }))
  ).filter((i) => i.outfit.id !== excludeOutfitId);
  const empty =
    tab === 'suggestions'
      ? { title: t('picker.noSuggestions'), body: suggestions.data?.warnings[0] ?? t('picker.noSuggestionsBody') }
      : tab === 'saved'
        ? { title: t('picker.noSaved'), body: t('picker.noSavedBody') }
        : { title: t('picker.noRecent'), body: t('picker.noRecentBody') };

  return (
    <View style={styles.wrap} testID="calendar-picker">
      <SegmentedControl<Tab>
        value={tab}
        onChange={setTab}
        accessibilityLabel={t('picker.title')}
        segments={tabs.map((id) => ({ id, label: t(`picker.${id}`), testID: `calendar-picker-${id}` }))}
      />
      {query.data === undefined && query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} compact />
      ) : query.data === undefined ? (
        <View style={{ gap: space.sm }}>
          {tab === 'suggestions' ? (
            <Text variant="small" tone="muted">
              {t('picker.suggestionsLoading')}
            </Text>
          ) : null}
          <SkeletonGrid columns={2} items={4} />
        </View>
      ) : items.length === 0 ? (
        <EmptyState compact icon="layers" title={empty.title} body={empty.body} testID={`calendar-picker-${tab}-empty`} />
      ) : (
        <View style={styles.grid}>
          {items.map(({ outfit, subtitle }) => (
            <View key={outfit.id} style={styles.cell}>
              <OutfitThumb outfit={outfit} showScore={false} subtitle={subtitle} onPress={busy ? undefined : () => onPick(outfit)} testID={`calendar-pick-${outfit.id}`} />
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  cell: { width: '47%' },
});
