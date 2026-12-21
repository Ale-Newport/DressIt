import type { ShoppingSection, ShoppingSectionDto } from '@dressit/shared';
import { Image } from 'expo-image';
import { Stack, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useCatalogSearch, useShoppingSections, useWardrobeGaps } from '@/api/hooks';
import { GapCard } from '@/components/shop/GapCard';
import { ProductRail } from '@/components/shop/ProductRail';
import { Button, Card, Chip, ErrorState, Icon, OfflineBanner, Screen, SectionHeader, Skeleton, SkeletonGroup, Text } from '@/components/ui';
import { selection, storefronts } from '@/lib/storefronts';
import { radius, space, useTheme } from '@/theme';

const SECTION_ORDER: ShoppingSection[] = ['para_ti', 'completa_armario', 'combina_favoritos', 'novedades', 'versatiles', 'ofertas_marcas', 'bajo_presupuesto'];

export default function DiscoverScreen() {
  const { t } = useTranslation('shop');
  const router = useRouter();
  const archive = useCatalogSearch({ scope: 'archive', withImage: true, limit: 1 });
  const cover = archive.data?.pages[0]?.items[0];
  const sections = useShoppingSections();
  const gaps = useWardrobeGaps();

  const ordered = useMemo(() => [...(sections.data ?? [])].sort((a, b) => SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section)), [sections.data]);
  // The API returns the same `emptyReason` for every section when no licensed catalog exists.
  const noCatalog = !!sections.data && sections.data.length > 0 && sections.data.every((s) => s.items.length === 0) && new Set(sections.data.map((s) => s.emptyReason)).size === 1;
  const catalogReason = noCatalog ? (ordered.find((s) => s.section === 'para_ti')?.emptyReason ?? ordered[0]?.emptyReason ?? null) : null;

  const refresh = () => {
    sections.refetch();
    gaps.refetch();
  };

  const tools: Array<{ key: string; label: string; icon: 'search' | 'camera' | 'link' | 'heart' | 'shopping-bag'; onPress: () => void }> = [
    { key: 'search', label: t('discover.search'), icon: 'search', onPress: () => router.push('/shop/search') },
    { key: 'visual', label: t('discover.visualSearch'), icon: 'camera', onPress: () => router.push('/shop/visual-search') },
    { key: 'link', label: t('discover.importLink'), icon: 'link', onPress: () => router.push('/import/link') },
    { key: 'wishlist', label: t('discover.wishlist'), icon: 'heart', onPress: () => router.push('/shop/wishlist') },
    { key: 'retailers', label: t('discover.retailers'), icon: 'shopping-bag', onPress: () => router.push('/shop/retailers') },
  ];

  return (
    <Screen edges={[]} testID="descubrir-screen" onRefresh={refresh} refreshing={sections.isRefetching || gaps.isRefetching}>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="magnifyingglass" accessibilityLabel={t('discover.searchA11y')} onPress={() => router.push('/shop/search')} />
        <Stack.Toolbar.Button icon="heart" accessibilityLabel={t('discover.wishlistA11y')} onPress={() => router.push('/shop/wishlist')} />
      </Stack.Toolbar>
      <Text variant="body" tone="muted" style={styles.intro}>
        {t('discover.subtitle')}
      </Text>
      <OfflineBanner />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tools}>
        {tools.map((tool) => (
          <Chip key={tool.key} label={tool.label} icon={tool.icon} onPress={tool.onPress} testID={`descubrir-tool-${tool.key}`} />
        ))}
      </ScrollView>

      <View style={{ gap: space.md }}>
        <Text variant="title">{t('stores.headline')}</Text>
        <Text variant="small" tone="muted">{t('stores.body')}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tools}>
          {selection.slice(0, 6).map((item) => (
            <Card key={item.url} tone="sunken" style={{ width: 172, gap: space.xs }}
              onPress={() => router.push({ pathname: '/import/browser', params: { url: item.url } })} testID={`pick-${item.store}`}>
              <Text variant="overline" tone="muted">{item.store}</Text>
              <Text variant="subheading">{item.title}</Text>
              <Icon name="arrow-up-right" size={18} />
            </Card>
          ))}
        </ScrollView>
        <Button label={t('stores.seeAll', { count: Object.keys(storefronts).length })} icon="shopping-bag"
          onPress={() => router.push('/shop/stores')} testID="discover-stores" />
        <Button label={t('stores.seePicks')} variant="secondary"
          onPress={() => router.push({ pathname: '/shop/stores', params: { tab: 'selection' } })} testID="discover-picks" />
      </View>

      {cover?.image ? (
        <Card tone="sunken" style={{ gap: space.md }}>
          <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
            <Image source={{ uri: cover.image.thumbUrl }} contentFit="contain" style={{ width: 108, height: 148, borderRadius: radius.sm }} accessibilityLabel={cover.title} />
            <View style={{ flex: 1, gap: space.xs }}>
              <Text variant="overline" tone="muted">
                Archivo de moda
              </Text>
              <Text variant="quote">{cover.brand}</Text>
              <Text variant="smallStrong">
                {cover.title} · {cover.season}
              </Text>
              <Text variant="caption" tone="muted">
                {cover.image.attribution}
              </Text>
            </View>
          </View>
          <Button label="Explorar el archivo" icon="search" onPress={() => router.push({ pathname: '/shop/search', params: { scope: 'archive' } })} />
          {noCatalog ? (
            <Text variant="caption" tone="muted">
              Las piezas del archivo son históricas. Las tiendas muestran sus precios y tallas en sus propias fichas.
            </Text>
          ) : null}
        </Card>
      ) : noCatalog ? (
        <NoCatalogNotice reason={catalogReason} />
      ) : null}

      {/* Wardrobe gaps come from the user's own wardrobe: useful even without a catalog. */}
      <View>
        <SectionHeader overline={t('discover.gapsOverline')} title={t('discover.gapsTitle')} />
        {gaps.data ? (
          gaps.data.length ? (
            <View style={{ gap: space.md }}>
              {gaps.data.slice(0, 4).map((g) => (
                <GapCard key={g.key} gap={g} />
              ))}
            </View>
          ) : (
            <Card tone="sunken">
              <Text variant="small" tone="muted">
                {t('discover.gapsEmpty')}
              </Text>
            </Card>
          )
        ) : gaps.isError ? (
          <ErrorState error={gaps.error} onRetry={() => gaps.refetch()} compact />
        ) : (
          <RailSkeleton />
        )}
      </View>

      {sections.data ? (
        ordered.map((s) => (noCatalog ? null : <SectionRail key={s.section} section={s} />))
      ) : sections.isError ? (
        <ErrorState error={sections.error} onRetry={() => sections.refetch()} />
      ) : (
        <>
          <RailSkeleton />
          <RailSkeleton />
        </>
      )}
    </Screen>
  );
}

function SectionRail({ section }: { section: ShoppingSectionDto }) {
  const { t } = useTranslation('shop');
  return (
    <View testID={`section-${section.section}`}>
      <SectionHeader overline={t('discover.sectionsOverline')} title={section.title || t(`sectionFallback.${section.section}`)} />
      {section.items.length ? (
        <ProductRail
          items={section.items.map((r) => ({
            product: r.product,
            highlight: r.newOutfits > 0 ? t('discover.newOutfits', { count: r.newOutfits }) : (r.reasons[0] ?? null),
          }))}
          testID={`section-${section.section}-rail`}
        />
      ) : (
        <Card tone="sunken" testID={`section-${section.section}-empty`}>
          <Text variant="small" tone="muted">
            {section.emptyReason ?? t('discover.sectionEmpty')}
          </Text>
        </Card>
      )}
    </View>
  );
}

function NoCatalogNotice({ reason }: { reason: string | null }) {
  const { t } = useTranslation('shop');
  const { colors } = useTheme();
  return (
    <Card tone="accent" testID="descubrir-no-catalog" style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
        <Icon name="info" size={18} color={colors.accent} />
        <Text variant="subheading" style={{ flex: 1 }}>
          {t('discover.noCatalogTitle')}
        </Text>
      </View>
      {reason ? <Text variant="small">{reason}</Text> : null}
      <Text variant="small" tone="muted">
        {t('discover.noCatalogBody')}
      </Text>
    </Card>
  );
}

function RailSkeleton() {
  return (
    <SkeletonGroup style={{ gap: space.md }}>
      <Skeleton width="45%" height={22} />
      <View style={{ flexDirection: 'row', gap: space.md }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ width: 150, gap: 6 }}>
            <Skeleton height={190} radius={radius.md} />
            <Skeleton width="70%" height={12} />
          </View>
        ))}
      </View>
    </SkeletonGroup>
  );
}

const styles = StyleSheet.create({
  intro: { paddingTop: space.xs },
  tools: { gap: space.sm, paddingRight: space.lg },
});
