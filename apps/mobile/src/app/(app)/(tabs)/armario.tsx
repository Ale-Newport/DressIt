import type { Category, GarmentDto, GarmentListQuery } from '@dressit/shared';
import { FlashList } from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useGarments, useOutfits } from '@/api/hooks';
import { useQuickAdd } from '@/components/add/QuickAdd';
import { OutfitThumb } from '@/components/outfits/OutfitThumb';
import {
  Button,
  Chip,
  Divider,
  EmptyState,
  ErrorState,
  GarmentTile,
  Icon,
  IconButton,
  ListRow,
  OfflineBanner,
  ProfileButton,
  SegmentedControl,
  Sheet,
  SkeletonGrid,
  Text,
  TextField,
} from '@/components/ui';
import {
  BulkEditSheet,
  countFilters,
  FiltersSheet,
  SortSheet,
  useActiveFilterChips,
  type WardrobeFilters,
  type WardrobeSort,
} from '@/components/wardrobe/WardrobeSheets';
import { categoryLabel } from '@/lib/vocab';
import { dismissQuickItem, type QuickItem, retryQuickItem, useQuickItems } from '@/state/quickImport';
import { radius, space, useTheme } from '@/theme';

const GUTTER = 5;
const COLUMNS = 3;
/** The category rail, in the order people look for clothes. */
const RAIL: Category[] = ['top', 'bottom', 'one_piece', 'outerwear', 'footwear', 'accessory', 'swimwear'];

type Segment = 'garments' | 'looks';
type Cell = { kind: 'quick'; item: QuickItem } | { kind: 'garment'; garment: GarmentDto };

/**
 * The wardrobe, Alta-style: big product photos on soft grey in three columns, a rail of categories, and
 * the clothes being added right now at the top (with an instant on-device cutout, then their studio
 * photo). Everything else (stats, spaces, imports, bulk edit) lives in the "…" menu.
 */
export default function ArmarioScreen() {
  const { t } = useTranslation('wardrobe');
  const { t: tc } = useTranslation();
  const { colors } = useTheme();
  const router = useRouter();
  const quickAdd = useQuickAdd();
  const params = useLocalSearchParams<{ add?: string; spaceId?: string; tag?: string; segment?: string }>();

  const [segment, setSegment] = useState<Segment>('garments');
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [filters, setFilters] = useState<WardrobeFilters>({});
  const [sort, setSort] = useState<WardrobeSort>('recent');
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [sheet, setSheet] = useState<'menu' | 'filters' | 'sort' | 'bulk' | null>(null);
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

  const header = (
    <View style={styles.header}>
      {selecting ? (
        <View style={styles.selectionBar}>
          <IconButton icon="x" label={t('actions.cancelSelection')} onPress={() => setSelection(null)} testID="armario-selection-cancel" />
          <Text variant="subheading" style={{ flex: 1 }} accessibilityLiveRegion="polite">
            {t('selection.count', { count: selection.size })}
          </Text>
          <Button label={t('actions.bulkEdit')} size="sm" disabled={selection.size === 0} onPress={() => setSheet('bulk')} testID="armario-bulk-edit" />
        </View>
      ) : (
        <View style={styles.titleRow}>
          <View style={{ flex: 1 }}>
            <Text variant="title" accessibilityRole="header">
              {t('title')}
            </Text>
            {garments.data ? (
              <Text variant="small" tone="muted">
                {t('count', { count: items.length }) + (garments.hasNextPage ? '+' : '')}
              </Text>
            ) : null}
          </View>
          <IconButton icon="search" label={t('searchLabel')} selected={searching} onPress={() => setSearching((v) => !v)} testID="armario-search-toggle" />
          <IconButton icon="more-horizontal" label={t('actions.more')} onPress={() => setSheet('menu')} testID="armario-menu" />
          <ProfileButton />
        </View>
      )}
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
          {searching ? (
            <TextField
              icon="search"
              placeholder={t('searchPlaceholder')}
              accessibilityLabel={t('searchLabel')}
              value={search}
              onChangeText={setSearch}
              onClear={() => setSearch('')}
              returnKeyType="search"
              autoCorrect={false}
              autoFocus
              testID="armario-search"
            />
          ) : null}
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
    if (garments.isPending) return <SkeletonGrid columns={COLUMNS} items={9} testID="armario-loading" />;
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
          }}
          testID="armario-filtered-empty"
        />
      );
    }
    return <EmptyState icon="camera" title={t('empty.title')} body={t('empty.body')} actionLabel={t('empty.action')} onAction={quickAdd.open} testID="armario-empty" />;
  };

  return (
    <SafeAreaView edges={['top']} style={[styles.fill, { backgroundColor: colors.background }]} testID="armario-screen">
      {segment === 'looks' ? (
        <ScrollView contentContainerStyle={styles.looksContent}>
          {header}
          <LooksGrid />
        </ScrollView>
      ) : (
        <FlashList<Cell>
          data={cells}
          numColumns={COLUMNS}
          keyExtractor={(c) => (c.kind === 'quick' ? `q-${c.item.localId}` : c.garment.id)}
          getItemType={(c) => c.kind}
          extraData={selection}
          ListHeaderComponent={header}
          ListEmptyComponent={renderEmpty()}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={({ item: cell }) =>
            cell.kind === 'quick' ? (
              <View style={styles.cell}>
                <QuickTile item={cell.item} />
              </View>
            ) : (
              <View style={styles.cell}>
                <GarmentTile
                  garment={cell.garment}
                  dense
                  selectionMode={selecting}
                  selected={selection?.has(cell.garment.id)}
                  onPress={() => (selecting ? toggle(cell.garment.id) : router.push({ pathname: '/garment/[id]', params: { id: cell.garment.id } }))}
                  onLongPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    if (!selecting) setSelection(new Set([cell.garment.id]));
                    else toggle(cell.garment.id);
                  }}
                />
              </View>
            )
          }
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (garments.hasNextPage && !garments.isFetchingNextPage) garments.fetchNextPage();
          }}
          ListFooterComponent={
            garments.isFetchingNextPage ? (
              <View style={styles.footer}>
                <SkeletonGrid columns={COLUMNS} items={3} />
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

      <WardrobeMenu
        visible={sheet === 'menu'}
        onClose={() => setSheet(null)}
        onSort={() => setSheet('sort')}
        onSelect={() => {
          setSheet(null);
          setSelection(new Set());
        }}
        canSelect={items.length > 0}
      />
      <FiltersSheet visible={sheet === 'filters'} onClose={() => setSheet(null)} value={filters} onApply={setFilters} />
      <SortSheet visible={sheet === 'sort'} onClose={() => setSheet(null)} value={sort} onChange={setSort} />
      <BulkEditSheet visible={sheet === 'bulk'} onClose={() => setSheet(null)} ids={[...(selection ?? [])]} onDone={() => setSelection(null)} />
    </SafeAreaView>
  );
}

/** A photo being added: the on-device cutout (or the photo) with what is happening, in the grid. */
function QuickTile({ item }: { item: QuickItem }) {
  const { t } = useTranslation('wardrobe');
  const { colors } = useTheme();
  const failed = item.stage === 'error';
  const label = failed ? t('quick.error') : item.stage === 'uploading' ? t('quick.uploading') : item.stage === 'analysing' ? t('quick.analysing') : t('quick.adding');
  return (
    <View style={styles.quick} testID={`armario-quick-${item.localId}`} accessible accessibilityLabel={`${label}${item.error ? `. ${item.error}` : ''}`}>
      <View style={[styles.quickMedia, { backgroundColor: colors.photo }]}>
        <Image
          source={{ uri: item.previewUri ?? item.uri }}
          style={StyleSheet.absoluteFill}
          contentFit={item.previewUri ? 'contain' : 'cover'}
          transition={200}
          accessible={false}
        />
        {!item.previewUri ? <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, opacity: 0.35 }]} /> : null}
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
        {failed ? (item.error ?? t('quick.error')) : t('quick.new')}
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

function WardrobeMenu({ visible, onClose, onSort, onSelect, canSelect }: { visible: boolean; onClose: () => void; onSort: () => void; onSelect: () => void; canSelect: boolean }) {
  const { t } = useTranslation('wardrobe');
  const router = useRouter();
  const go = (path: '/wardrobe/stats' | '/wardrobe/spaces' | '/capture/imports') => {
    onClose();
    setTimeout(() => router.push(path), 250);
  };
  const rows = [
    { key: 'stats', icon: 'bar-chart-2' as const, title: t('actions.stats'), onPress: () => go('/wardrobe/stats') },
    { key: 'spaces', icon: 'archive' as const, title: t('actions.spaces'), onPress: () => go('/wardrobe/spaces') },
    { key: 'imports', icon: 'inbox' as const, title: t('actions.imports'), onPress: () => go('/capture/imports') },
    { key: 'sort', icon: 'bar-chart' as const, title: t('actions.sort'), onPress: onSort },
    ...(canSelect ? [{ key: 'select', icon: 'check-square' as const, title: t('actions.select'), onPress: onSelect }] : []),
  ];
  return (
    <Sheet visible={visible} onClose={onClose} title={t('title')} testID="armario-menu-sheet">
      {rows.map((r, i) => (
        <View key={r.key}>
          <ListRow icon={r.icon} title={r.title} onPress={r.onPress} testID={`armario-menu-${r.key}`} />
          {i < rows.length - 1 ? <Divider inset={48} /> : null}
        </View>
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { paddingHorizontal: space.lg - GUTTER },
  looksContent: { paddingHorizontal: space.lg, paddingBottom: space.huge, gap: space.lg },
  header: { paddingHorizontal: GUTTER, gap: space.md, paddingBottom: space.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingTop: space.md },
  selectionBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.md, minHeight: 64 },
  rail: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  railScroll: { flexGrow: 0, marginHorizontal: -GUTTER },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + 2 },
  cell: { flex: 1, padding: GUTTER, paddingBottom: space.md },
  footer: { padding: GUTTER },
  quick: { flex: 1, gap: space.xs },
  quickMedia: { width: '100%', aspectRatio: 4 / 5, borderRadius: radius.lg, overflow: 'hidden' },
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
