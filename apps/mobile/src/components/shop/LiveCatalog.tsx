import AsyncStorage from '@react-native-async-storage/async-storage';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Chip, Sheet, Text } from '@/components/ui';
import { searchDirect, type Merchant } from '@/lib/directCatalog';
import { formatCents } from '@/lib/format';
import { checkVariant, type LiveOffer, searchShop, sizeOption } from '@/lib/liveCatalog';
import { type BrandSource, type ShopBrand, shopBrands, sizeInTitle, sortedOffers } from '@/lib/shopBrands';
import { space, radius, useTheme } from '@/theme';

export const firstQuery = 'camiseta';
const cache = { retry: false, gcTime: 5 * 60_000, staleTime: 60_000 };

const filterKey = ['shop-live', 'new-only'];
const preference = 'dressit.shop.new-only';

function useFeed(query: string, shopId?: string, source?: BrandSource, enabled = true, store?: Merchant) {
  return useInfiniteQuery({
    ...cache, enabled,
    queryKey: ['shop-live', 'search', query, shopId, source, store],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => store && source
      ? searchDirect(query, { ...source, store }, pageParam, signal)
      : searchShop(query, shopId, pageParam, signal, source),
    getNextPageParam: (last, _pages, _cursor, cursors) => cursors.includes(last.next) ? undefined : last.next,
  });
}

export function useShopResults(query: string, shopId?: string, brand?: ShopBrand) {
  const client = useQueryClient();
  const preferenceQuery = useQuery({
    queryKey: filterKey, staleTime: Infinity,
    queryFn: async () => (await AsyncStorage.getItem(preference).catch(() => null)) === 'true',
  });
  const newOnly = preferenceQuery.data === true;
  function setNewOnly(value: boolean) {
    client.setQueryData(filterKey, value);
    void AsyncStorage.setItem(preference, String(value)).catch(() => {});
  }

  // Keep the cursors and errors separate. An unavailable seller should not hide the other results.
  const includeResale = !!brand && !newOnly && !preferenceQuery.isPending;
  const fresh = brand && { brand, resale: false };
  const used = brand && { brand, resale: true };
  const sports = brand === 'Nike' || brand === 'Adidas';
  const primary = useFeed(query, shopId, fresh);
  const tagged = useFeed(query, undefined, fresh, !!brand, 'secondLife');
  const outlet = useFeed(query, undefined, fresh, !!brand, 'rewear');
  const beyond = useFeed(query, undefined, fresh, !!brand, 'beyond');
  const spanishOutlet = brand === 'Zara' || brand === 'Mango';
  const orarua = useFeed(query, undefined, fresh, spanishOutlet, 'orarua');
  const base = useFeed(query, undefined, fresh, sports, 'base');
  const stateside = useFeed(query, undefined, fresh, sports, 'stateside');
  const wow = useFeed(query, undefined, fresh, sports, 'wow');
  const resale = useFeed(query, undefined, used, includeResale);
  const vintage = useFeed(query, undefined, used, includeResale, 'refurbish');
  const secondHand = useFeed(query, undefined, used, includeResale, 'secondLife');
  const feeds = [
    ...(sports ? [base, stateside, wow] : []),
    ...(brand ? [outlet, tagged] : []), primary,
    ...(spanishOutlet ? [orarua] : []),
    ...(brand ? [beyond] : []),
    ...(includeResale ? [vintage, secondHand, resale] : []),
  ];
  const offers = sortedOffers(feeds.flatMap(feed => feed.data?.pages.flatMap(p => p.offers) ?? []), newOnly);
  return {
    offers, newOnly, setNewOnly, loadingFilter: preferenceQuery.isPending,
    warning: feeds.some(feed => feed.data?.pages.some(p => p.warning)),
    isPending: preferenceQuery.isPending || feeds.some(feed => feed.isPending),
    isError: feeds.some(feed => feed.isError && !feed.isFetchNextPageError),
    isRefetching: feeds.some(feed => feed.isRefetching),
    isFetchingNextPage: feeds.some(feed => feed.isFetchingNextPage),
    isFetchNextPageError: feeds.some(feed => feed.isFetchNextPageError),
    hasNextPage: feeds.some(feed => feed.hasNextPage),
    fetchNextPage: () => feeds.filter(feed => feed.hasNextPage && !feed.isFetching).forEach(feed => void feed.fetchNextPage()),
    refetch: () => feeds.forEach(feed => void feed.refetch()),
  };
}

export function ConditionFilter({ results }: { results: ReturnType<typeof useShopResults> }) {
  const { t } = useTranslation('shop');
  return <Chip disabled={results.loadingFilter} label={t('live.onlyNew')} selected={results.newOnly} role="checkbox" size="sm"
    onPress={() => results.setNewOnly(!results.newOnly)} testID="shop-new-only" />;
}

export function BrandLinks() {
  const router = useRouter();
  return (
    <View style={styles.chips}>
      {shopBrands.map(store => (
        <Chip key={store} label={store} testID={`shop-brand-${store}`}
          onPress={() => router.push({ pathname: '/shop/live', params: { store } })} />
      ))}
    </View>
  );
}

function Photo({ offer, large = false }: { offer: LiveOffer; large?: boolean }) {
  const { colors } = useTheme();
  const { t } = useTranslation('shop');
  const [failed, setFailed] = useState('');
  return (
    <View style={[styles.photo, large ? { height: 270 } : { aspectRatio: 0.8 }, { backgroundColor: colors.surface }]}>
      {failed === offer.image ? <Text tone="muted" variant="caption">{t('live.noImage')}</Text> : (
        <Image source={{ uri: offer.image }} cachePolicy="memory" contentFit={large ? 'contain' : 'cover'}
          recyclingKey={offer.image} style={StyleSheet.absoluteFill} onError={() => setFailed(offer.image)} accessibilityLabel={offer.title} />
      )}
    </View>
  );
}

export function OfferCard({ offer, onPress }: { offer: LiveOffer; onPress: () => void }) {
  const { t } = useTranslation('shop');
  const { colors } = useTheme();
  const sizes = offer.options.find(o => sizeOption(o.name))?.values.map(v => v.label).join(' · ');
  const listed = offer.declaredSize ?? sizeInTitle(offer);
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.offer} testID={`offer-${offer.variantId}`}>
      <View>
        <Photo offer={offer} />
        <View style={[styles.badge, { backgroundColor: colors.background }]}>
          <Text variant="caption">{offer.currency === 'USD' ? t('live.overstock') : t(`live.condition.${offer.condition}`)}</Text>
        </View>
      </View>
      <Text variant="overline" tone="muted" numberOfLines={1}>{offer.seller}</Text>
      <Text variant="smallStrong" numberOfLines={2}>{offer.title}</Text>
      <Text variant="subheading">{formatCents(offer.cents, offer.currency)}</Text>
      {offer.currency === 'USD' && <Text variant="caption" tone="muted">{t('live.international')}</Text>}
      <Text variant="caption" tone="muted" numberOfLines={2}>{sizes ? t('live.sizes', { sizes }) : listed ? t('live.listedSize', { listed }) : t('live.noSize')}</Text>
    </Pressable>
  );
}

export function OfferDetails({ offer, close }: { offer: LiveOffer; close: () => void }) {
  const { t } = useTranslation('shop');
  const router = useRouter();
  const [selected, select] = useState(offer.selected);
  const detail = useQuery({
    ...cache, staleTime: 0,
    queryKey: ['shop-live', 'detail', offer.shopId, offer.direct, offer.productId, offer.variantId, selected],
    queryFn: ({ signal }) => checkVariant(offer, selected, signal),
  });
  const current = detail.data ?? offer;
  const listed = current.declaredSize ?? sizeInTitle(current);
  const confirmed = !detail.isFetching && detail.isSuccess;
  const open = () => {
    close();
    router.push({ pathname: '/import/browser', params: { url: current.url } });
  };
  return (
    <Sheet visible title={current.seller} onClose={close}
      footer={<Button label={confirmed ? t('live.web') : t('live.original')} iconRight="arrow-up-right" variant="secondary" onPress={open} />}>
      <View style={styles.block}>
        <Photo offer={current} large />
        <Text variant="subheading">{current.title}</Text>
        <Text variant="smallStrong">{current.currency === 'USD' ? t('live.overstock') : t(`live.condition.${current.condition}`)}</Text>
        {confirmed ? (
          <Text variant="subheading" accessibilityLiveRegion="polite">
            {formatCents(current.cents, current.currency)} · {current.available ? t('live.available') : t('live.soldOut')}
          </Text>
        ) : detail.isError ? <LiveStatus message={t('live.unconfirmed')} retry={() => detail.refetch()} /> :
          <Text tone="muted">{t('live.checking')}</Text>}
        {current.currency === 'USD' && <Text variant="small">{t('live.internationalDetail')}</Text>}
        {current.options.map(option => {
          const label = sizeOption(option.name) ? t('live.size') : option.name;
          return (
            <View key={option.name} style={styles.offer}>
              <Text variant="smallStrong">{label}</Text>
              <View style={styles.chips}>
                {option.values.map(value => (
                  <Chip key={value.label} label={value.label} disabled={value.disabled}
                    selected={selected.some(s => s.name === option.name && s.label === value.label)}
                    testID={`option-${option.name}-${value.label}`}
                    onPress={() => select([...selected.filter(s => s.name !== option.name), { name: option.name, label: value.label }])} />
                ))}
              </View>
            </View>
          );
        })}
        {!current.options.some(o => sizeOption(o.name)) && <Text variant="small" tone="muted">{listed ? t('live.listedSize', { listed }) : t('live.noSize')}</Text>}
        <Text variant="caption" tone="muted">{t('live.source')}</Text>
      </View>
    </Sheet>
  );
}

export function LiveStatus({ message, retry }: { message: string; retry?: () => void }) {
  const { t } = useTranslation('shop');
  return (
    <View style={styles.offer}>
      <Text variant="small" tone="muted">{message}</Text>
      {retry && <Button label={t('live.retry')} variant="secondary" size="sm" onPress={retry} />}
    </View>
  );
}

export function LivePreview() {
  const { t } = useTranslation('shop');
  const router = useRouter();
  const [selected, select] = useState<LiveOffer>();
  const shop = useShopResults(firstQuery);
  return (
    <View style={styles.block}>
      <View style={styles.heading}>
        <Text variant="title" style={{ flex: 1 }}>{t('live.title')}</Text>
        <ConditionFilter results={shop} />
      </View>
      <BrandLinks />
      {shop.isPending ? <ActivityIndicator /> : shop.offers.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>
          {shop.offers.slice(0, 6).map(offer => (
            <View key={offer.variantId} style={{ width: 162 }}>
              <OfferCard offer={offer} onPress={() => select(offer)} />
            </View>
          ))}
        </ScrollView>
      ) : <LiveStatus message={t(shop.isError ? 'live.unavailable' : 'live.empty')} retry={() => shop.refetch()} />}
      {shop.warning && <LiveStatus message={t('live.warning')} />}
      <Button label={t('live.browse')} icon="search" onPress={() => router.push('/shop/live')} testID="discover-live" />
      {selected && <OfferDetails offer={selected} close={() => select(undefined)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  badge: { position: 'absolute', top: space.sm, left: space.sm, maxWidth: '90%', paddingHorizontal: space.sm, paddingVertical: space.xs, borderRadius: radius.sm },
  block: { gap: space.md },
  rail: { gap: space.md, alignItems: 'flex-start' },
  chips: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  offer: { gap: space.xs },
  photo: { width: '100%', borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
