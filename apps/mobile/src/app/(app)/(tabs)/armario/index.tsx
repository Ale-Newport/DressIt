import type { Category, GarmentDto, GarmentListQuery } from '@dressit/shared';
import { FlashList } from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { type ComponentProps, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useGarments, useOutfits } from '@/api/hooks';
import { useQuickAdd } from '@/components/add/QuickAdd';
import { OutfitThumb } from '@/components/outfits/OutfitThumb';
import { Button, Chip, EmptyState, ErrorState, GarmentTile, Icon, OfflineBanner, SegmentedControl, SkeletonGrid, Text } from '@/components/ui';
import { GarmentContextMenu } from '@/components/wardrobe/GarmentContextMenu';
import {
  BulkEditSheet,
  countFilters,
  FiltersSheet,
  SORTS,
  useActiveFilterChips,
  type WardrobeFilters,
  type WardrobeSort,
} from '@/components/wardrobe/WardrobeSheets';
import { categoryLabel } from '@/lib/vocab';
import { dismissQuickItem, type QuickItem, retryQuickItem, useQuickItems } from '@/state/quickImport';
import { radius, space, useLargeText, useTheme } from '@/theme';

const GUTTER = 5;
/** Three garments per row; two at the accessibility text sizes, so names keep whole words. */
const useColumns = () => (useLargeText() ? 2 : 3);
/** The category rail, in the order people look for clothes. */
const RAIL: Category[] = ['top', 'bottom', 'one_piece', 'outerwear', 'footwear', 'accessory', 'swimwear'];

type Segment = 'garments' | 'looks';
type SearchBarCommands = NonNullable<NonNullable<ComponentProps<typeof Stack.SearchBar>['ref']>['current']>;
type Cell = { kind: 'quick'; item: QuickItem } | { kind: 'garment'; garment: GarmentDto };

/**
 * The wardrobe, Alta-style: big product photos on soft grey in three columns, a rail of categories, and
 * the clothes being added right now at the top (with an instant on-device cutout, then their studio
 * photo). The native header carries the search field, "+" (Añadir) and the "…" menu (stats, spaces,
 * imports, sort, select); a long press on a garment opens its context menu.
 */
export default function ArmarioScreen() {
  const { t } = useTranslation('wardrobe');
  const { t: tc } = useTranslation();
  const { colors } = useTheme();
  const columns = useColumns();
  const router = useRouter();
  const quickAdd = useQuickAdd();
  const params = useLocalSearchParams<{ add?: string; spaceId?: string; tag?: string; segment?: string }>();

  const [segment, setSegment] = useState<Segment>('garments');
  const [search, setSearch] = useState('');
  const searchBar = useRef<SearchBarCommands>(null);
  const [debounced, setDebounced] = useState('');
  const [filters, setFilters] = useState<WardrobeFilters>({});
  const [sort, setSort] = useState<WardrobeSort>('recent');
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [sheet, setSheet] = useState<'filters' | 'bulk' | null>(null);
  const quick = useQuickItems();

  // Deep-link params: open "Añadir" / pre-filter by space or tag / show the looks.
  useEffect(() => {
    if (params.add === '1') {
      quickAdd.open();
      router.setParams({ add: undefined });
    }
  }, [params.add, router, quickAdd]);
  useEffect(() => {
    if (params.spaceId || params.tag) {
      setSegment('garments'); // the tab may have been left showing the looks
      setFilters((f) => ({ ...f, spaceId: params.spaceId || f.spaceId, tag: params.tag || f.tag }));
      router.setParams({ spaceId: undefined, tag: undefined });
    }
  }, [params.spaceId, params.tag, router]);
  useEffect(() => {
    if (params.segment === 'looks') {
      setSegment('looks');
      router.setParams({ segment: undefined });
    }
  }, [params.segment, router]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(id);
  }, [search]);

  const query = useMemo<GarmentListQuery>(() => ({ ...filters, q: debounced || undefined, sort }), [filters, debounced, sort]);
  const garments = useGarments(query);
  const items = useMemo(() => garments.data?.pages.flatMap((p) => p.items) ?? [], [garments.data]);
  // Studio photos being made: refresh until they settle (the preview turns into the checked photo).
  const processing = items.some((g) => g.studio) || quick.some((q) => q.stage !== 'error');
  useEffect(() => {
    if (!processing) return;
    const id = setInterval(() => void garments.refetch(), 3000);
    return () => clearInterval(id);
  }, [processing, garments]);

  const filterCount = countFilters({ ...filters, category: undefined });
  const chips = useActiveFilterChips({ ...filters, category: undefined });
  const isFiltered = countFilters(filters) > 0 || !!debounced;
  const selecting = selection !== null;
  const cells = useMemo<Cell[]>(
    () => [...(isFiltered ? [] : quick.map((item) => ({ kind: 'quick' as const, item }))), ...items.map((garment) => ({ kind: 'garment' as const, garment }))],
    [quick, items, isFiltered],
  );

  const toggle = (id: string) =>
    setSelection((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const nativeHeader = (
    <>
      <Stack.Screen options={{ title: selecting ? t('selection.count', { count: selection.size }) : t('title') }} />
      <Stack.SearchBar
        ref={searchBar}
        placeholder={t('searchPlaceholder')}
        placement="stacked"
        autoCapitalize="none"
        onFocus={() => setSegment('garments')}
        onChangeText={(e) => setSearch(e.nativeEvent.text)}
        onCancelButtonPress={() => setSearch('')}
      />
      {selecting ? (
        <>
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.Button accessibilityLabel={t('actions.cancelSelection')} onPress={() => setSelection(null)}>
              {tc('actions.cancel')}
            </Stack.Toolbar.Button>
          </Stack.Toolbar>
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.Button variant="prominent" disabled={selection.size === 0} onPress={() => setSheet('bulk')}>
              {tc('actions.edit')}
            </Stack.Toolbar.Button>
          </Stack.Toolbar>
        </>
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="plus" accessibilityLabel={tc('nav.add')} onPress={quickAdd.open} />
          <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel={t('actions.more')}>
            <Stack.Toolbar.MenuAction icon="chart.bar" onPress={() => router.push('/wardrobe/stats')}>
              {t('actions.stats')}
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="archivebox" onPress={() => router.push('/wardrobe/spaces')}>
              {t('actions.spaces')}
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="tray.and.arrow.down" onPress={() => router.push('/capture/imports')}>
              {t('actions.imports')}
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.Menu inline title={t('sort.title')}>
              {SORTS.map((id) => (
                <Stack.Toolbar.MenuAction key={id} isOn={sort === id} onPress={() => setSort(id)}>
                  {t(`sort.${id}`)}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            {items.length > 0 ? (
              <Stack.Toolbar.MenuAction icon="checklist" onPress={() => setSelection(new Set())}>
                {t('actions.select')}
              </Stack.Toolbar.MenuAction>
            ) : null}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      )}
    </>
  );

  const header = (
    <View style={styles.header}>
      {garments.data ? (
        <Text variant="small" tone="muted" accessibilityLiveRegion="polite">
          {t('count', { count: items.length }) + (garments.hasNextPage ? '+' : '')}
        </Text>
      ) : null}
      <OfflineBanner />
      <SegmentedControl<Segment>
        value={segment}
        onChange={(v) => {
          Haptics.selectionAsync().catch(() => {});
          setSegment(v);
        }}
        accessibilityLabel={t('title')}
        segments={[
          { id: 'garments', label: t('segments.garments'), testID: 'armario-segment-garments' },
          { id: 'looks', label: t('segments.looks'), testID: 'armario-segment-looks' },
        ]}
      />
      {segment === 'garments' ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail} style={styles.railScroll}>
            <Chip label={t('rail.all')} selected={!filters.category} role="radio" onPress={() => setFilters((f) => ({ ...f, category: undefined }))} testID="armario-cat-all" />
            {RAIL.map((c) => (
              <Chip
                key={c}
                label={categoryLabel(c)}
                role="radio"
                selected={filters.category === c}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setFilters((f) => ({ ...f, category: f.category === c ? undefined : c }));
                }}
                testID={`armario-cat-${c}`}
              />
            ))}
            <Chip
              label={filterCount ? t('actions.filtersCount', { count: filterCount }) : t('actions.filters')}
              icon="sliders"
              selected={filterCount > 0}
              onPress={() => setSheet('filters')}
              testID="armario-filters"
            />
          </ScrollView>
          {chips.length ? (
            <View style={styles.chips}>
              {chips.map((c) => (
                <Chip
                  key={c.key}
                  size="sm"
                  label={c.label}
                  icon="x"
                  selected
                  accessibilityHint={t('actions.removeFilter', { label: c.label })}
                  onPress={() => setFilters((f) => ({ ...f, [c.key]: undefined }))}
                />
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );

  const renderEmpty = () => {
    if (garments.isPending) return <SkeletonGrid columns={columns} items={9} testID="armario-loading" />;
    if (garments.isError && !garments.data) return <ErrorState error={garments.error} onRetry={() => garments.refetch()} />;
    if (isFiltered) {
      return (
        <EmptyState
          icon="filter"
          title={t('empty.filteredTitle')}
          body={t('empty.filteredBody')}
          actionLabel={t('actions.clearFilters')}
          onAction={() => {
            setFilters({});
            setSearch('');
            searchBar.current?.clearText(); // the native field keeps its own text
          }}
          testID="armario-filtered-empty"
        />
      );
    }
    return <EmptyState icon="camera" title={t('empty.title')} body={t('empty.body')} actionLabel={t('empty.action')} onAction={quickAdd.open} testID="armario-empty" />;
  };

  const renderGarment = (garment: GarmentDto) => {
    if (selecting) {
      return <GarmentTile garment={garment} dense selectionMode selected={selection?.has(garment.id)} onPress={() => toggle(garment.id)} />;
    }
    const select = () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      setSelection(new Set([garment.id]));
    };
    return (
      <GarmentContextMenu garment={garment} onSelect={select}>
        {/* The link opens the garment. iOS: the long press opens the context menu; elsewhere it starts selecting. */}
        <GarmentTile garment={garment} dense onLongPress={Platform.OS === 'ios' ? undefined : select} />
      </GarmentContextMenu>
    );
  };

  return (
    <>
      {nativeHeader}
      {segment === 'looks' ? (
        <ScrollView contentContainerStyle={styles.looksContent} contentInsetAdjustmentBehavior="automatic" testID="armario-screen" style={{ backgroundColor: colors.background }}>
          {header}
          <LooksGrid />
        </ScrollView>
      ) : (
        <FlashList<Cell>
          data={cells}
          key={columns}
          numColumns={columns}
          keyExtractor={(c) => (c.kind === 'quick' ? `q-${c.item.localId}` : c.garment.id)}
          getItemType={(c) => c.kind}
          extraData={selection}
          ListHeaderComponent={header}
          ListEmptyComponent={renderEmpty()}
          contentContainerStyle={styles.list}
          // New garments go on top: kept in place, the list would scroll them away under the header.
          maintainVisibleContentPosition={{ disabled: true }}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          testID="armario-screen"
          style={{ backgroundColor: colors.background }}
          renderItem={({ item: cell }) => <View style={styles.cell}>{cell.kind === 'quick' ? <QuickTile item={cell.item} /> : renderGarment(cell.garment)}</View>}
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (garments.hasNextPage && !garments.isFetchingNextPage) garments.fetchNextPage();
          }}
          ListFooterComponent={
            garments.isFetchingNextPage ? (
              <View style={styles.footer}>
                <SkeletonGrid columns={columns} items={3} />
              </View>
            ) : garments.isFetchNextPageError ? (
              <View style={styles.footer}>
                <Button label={tc('actions.loadMore')} variant="secondary" onPress={() => garments.fetchNextPage()} />
              </View>
            ) : (
              <View style={{ height: space.huge }} />
            )
          }
          refreshControl={<RefreshControl refreshing={garments.isRefetching && !garments.isFetchingNextPage && !processing} onRefresh={() => void garments.refetch()} tintColor={colors.inkMuted} />}
        />
      )}

      <FiltersSheet visible={sheet === 'filters'} onClose={() => setSheet(null)} value={filters} onApply={setFilters} />
      <BulkEditSheet visible={sheet === 'bulk'} onClose={() => setSheet(null)} ids={[...(selection ?? [])]} onDone={() => setSelection(null)} />
    </>
  );
}

/** A photo being added: the on-device cutout (or the photo) with what is happening, in the grid. */
function QuickTile({ item }: { item: QuickItem }) {
  const { t } = useTranslation('wardrobe');
  const { colors } = useTheme();
  const failed = item.stage === 'error';
  // The best picture so far: its first studio photo, its cutout made on the phone, or the photo itself.
  const image = item.studio?.uri ?? item.previewUri ?? item.uri;
  const cutout = image === item.previewUri;
  const label = failed ? t('quick.error') : item.stage === 'uploading' ? t('quick.uploading') : item.stage === 'analysing' ? t('quick.analysing') : t('quick.adding');
  return (
    <View style={styles.quick} testID={`armario-quick-${item.localId}`} accessible={!failed} accessibilityLabel={failed ? undefined : label}>
      <View style={[styles.quickMedia, { backgroundColor: colors.photo }]}>
        <Image
          source={{ uri: image }}
          style={cutout ? styles.quickCutout : StyleSheet.absoluteFill}
          contentFit={cutout ? 'contain' : 'cover'}
          transition={200}
          accessible={false}
        />
        {image === item.uri ? <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, opacity: 0.35 }]} /> : null}
        <View style={[styles.quickBadge, { backgroundColor: colors.surface }]}>
          {failed ? <Icon name="alert-circle" size={12} color={colors.danger} /> : <ActivityIndicator size="small" color={colors.inkMuted} style={styles.spinner} />}
          <Text variant="caption" numberOfLines={1} style={styles.quickText}>
            {label}
          </Text>
        </View>
        {failed ? (
          <View style={styles.quickActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('quick.retry')} onPress={() => retryQuickItem(item.localId)} hitSlop={6} style={[styles.round, { backgroundColor: colors.surface }]}>
              <Icon name="refresh-cw" size={14} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('quick.dismiss')} onPress={() => dismissQuickItem(item.localId)} hitSlop={6} style={[styles.round, { backgroundColor: colors.surface }]}>
              <Icon name="x" size={14} />
            </Pressable>
          </View>
        ) : null}
      </View>
      <Text variant="caption" tone={failed ? 'danger' : 'muted'} numberOfLines={1}>
        {failed ? (item.error ?? t('quick.error')) : item.studio?.name || t('quick.new')}
      </Text>
    </View>
  );
}

function LooksGrid() {
  const { t } = useTranslation('wardrobe');
  const router = useRouter();
  const { colors } = useTheme();
  const [filter, setFilter] = useState<'saved' | 'favorites'>('saved');
  const looks = useOutfits(filter);
  return (
    <View style={{ gap: space.lg }}>
      <View style={styles.rail}>
        <Chip label={t('looks.saved')} role="radio" selected={filter === 'saved'} onPress={() => setFilter('saved')} testID="looks-filter-saved" />
        <Chip label={t('looks.favorites')} role="radio" selected={filter === 'favorites'} onPress={() => setFilter('favorites')} testID="looks-filter-favorites" />
      </View>
      {looks.data === undefined ? (
        looks.isError ? (
          <ErrorState error={looks.error} onRetry={() => looks.refetch()} />
        ) : (
          <SkeletonGrid columns={2} items={4} aspect={1.25} />
        )
      ) : (
        <View style={styles.looksGrid} testID={`looks-grid-${filter}`}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('looks.create')}
            onPress={() => router.push('/outfit/builder')}
            style={({ pressed }) => [styles.lookCell, styles.createLook, { backgroundColor: colors.photo, transform: [{ scale: pressed ? 0.97 : 1 }] }]}
            testID="looks-create"
          >
            <View style={[styles.plus, { backgroundColor: colors.ink }]}>
              <Icon name="plus" size={22} color={colors.inkInverse} />
            </View>
            <Text variant="smallStrong">{t('looks.create')}</Text>
          </Pressable>
          {looks.data.map((o) => (
            <View key={o.id} style={styles.lookCell}>
              <OutfitThumb outfit={o} onPress={() => router.push({ pathname: '/outfit/[id]', params: { id: o.id } })} />
            </View>
          ))}
        </View>
      )}
      {looks.data?.length === 0 ? (
        <Text variant="small" tone="muted" align="center">
          {filter === 'favorites' ? t('looks.emptyFavorites') : t('looks.empty')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { paddingHorizontal: space.lg - GUTTER },
  looksContent: { paddingHorizontal: space.lg, paddingBottom: space.huge, gap: space.lg },
  header: { paddingHorizontal: GUTTER, gap: space.md, paddingBottom: space.md, paddingTop: space.xs },
  rail: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  railScroll: { flexGrow: 0, marginHorizontal: -GUTTER },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + 2 },
  cell: { flex: 1, padding: GUTTER, paddingBottom: space.md },
  footer: { padding: GUTTER },
  quick: { flex: 1, gap: space.xs },
  quickMedia: { width: '100%', aspectRatio: 4 / 5, borderRadius: radius.lg, overflow: 'hidden' },
  // The same margin the garment's tile leaves around its cutout: nothing jumps when one gives way to the other.
  quickCutout: { position: 'absolute', top: '10%', left: '10%', right: '10%', bottom: '10%' },
  quickBadge: { position: 'absolute', left: space.sm, bottom: space.sm, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 999, maxWidth: '88%' },
  quickText: { fontSize: 11, lineHeight: 14 },
  quickActions: { position: 'absolute', top: space.sm, right: space.sm, flexDirection: 'row', gap: 6 },
  round: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  spinner: { transform: [{ scale: 0.6 }], width: 12, height: 12 },
  looksGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, justifyContent: 'space-between' },
  lookCell: { width: '48%' },
  createLook: { aspectRatio: 4 / 5, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', gap: space.md },
  plus: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
});
