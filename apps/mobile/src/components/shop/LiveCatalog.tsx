import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Chip, Sheet, Text } from '@/components/ui';
import { formatCents } from '@/lib/format';
import { checkVariant, type LiveOffer, searchShop, sizeOption } from '@/lib/liveCatalog';
import { space, radius, useTheme } from '@/theme';

export const firstQuery = 'camiseta';
const cache = { retry: false, gcTime: 5 * 60_000, staleTime: 60_000 };

export function useShopResults(query: string, shopId?: string) {
  const result = useInfiniteQuery({
    ...cache,
    queryKey: ['shop-live', 'search', query, shopId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => searchShop(query, shopId, pageParam, signal),
    getNextPageParam: (last, _pages, _cursor, cursors) => cursors.includes(last.next) ? undefined : last.next,
  });
  const offers = useMemo(() => {
    const all = result.data?.pages.flatMap(page => page.offers) ?? [];
    return Array.from(new Map(all.map(o => [o.variantId, o])).values());
  }, [result.data]);
  return { ...result, offers, warning: result.data?.pages.some(p => p.warning) };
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
  const sizes = offer.options.find(o => sizeOption(o.name))?.values.map(v => v.label).join(' · ');
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.offer} testID={`offer-${offer.variantId}`}>
      <Photo offer={offer} />
      <Text variant="overline" tone="muted" numberOfLines={1}>{offer.seller}</Text>
      <Text variant="smallStrong" numberOfLines={2}>{offer.title}</Text>
      <Text variant="subheading">{formatCents(offer.cents)}</Text>
      <Text variant="caption" tone="muted" numberOfLines={2}>{sizes ? t('live.sizes', { sizes }) : t('live.noSize')}</Text>
    </Pressable>
  );
}

export function OfferDetails({ offer, close }: { offer: LiveOffer; close: () => void }) {
  const { t } = useTranslation('shop');
  const router = useRouter();
  const [selected, select] = useState(offer.selected);
  const detail = useQuery({
    ...cache, staleTime: 0,
    queryKey: ['shop-live', 'detail', offer.shopId, offer.productId, offer.variantId, selected],
    queryFn: ({ signal }) => checkVariant(offer, selected, signal),
  });
  const current = detail.data ?? offer;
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
        {confirmed ? (
          <Text variant="subheading" accessibilityLiveRegion="polite">
            {formatCents(current.cents)} · {current.available ? t('live.available') : t('live.soldOut')}
          </Text>
        ) : detail.isError ? <LiveStatus message={t('live.unconfirmed')} retry={() => detail.refetch()} /> :
          <Text tone="muted">{t('live.checking')}</Text>}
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
        {!current.options.some(o => sizeOption(o.name)) && <Text variant="small" tone="muted">{t('live.noSize')}</Text>}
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
      <Text variant="title">{t('live.title')}</Text>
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
  block: { gap: space.md },
  rail: { gap: space.md, alignItems: 'flex-start' },
  chips: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  offer: { gap: space.xs },
  photo: { width: '100%', borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
