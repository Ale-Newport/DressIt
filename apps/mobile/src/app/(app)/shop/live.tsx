import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { BrandLinks, ConditionFilter, firstQuery, LiveStatus, OfferCard, OfferDetails, useShopResults } from '@/components/shop/LiveCatalog';
import { Button, Chip, OfflineBanner, Text, TextField } from '@/components/ui';
import type { LiveOffer } from '@/lib/liveCatalog';
import { brandIn, isRetailBrand, isShopBrand } from '@/lib/shopBrands';
import { liveStores, storefronts } from '@/lib/storefronts';
import { space, useLargeText, useTheme } from '@/theme';

const categories = ['Camisetas', 'Vestidos', 'Pantalones', 'Zapatillas', 'Sudaderas', 'Abrigos', 'Camisas', 'Vaqueros', 'Bolsos', 'Ropa deportiva'];

export default function LiveScreen() {
  const { t } = useTranslation('shop');
  const { colors } = useTheme();
  const large = useLargeText();
  const router = useRouter();
  const params = useLocalSearchParams<{ store?: string }>();
  const store = params.store && (isShopBrand(params.store) || isRetailBrand(params.store) || Object.hasOwn(liveStores, params.store)) ? params.store as keyof typeof storefronts : undefined;
  const shop = store ? liveStores[store] : undefined;
  const retail = !shop && isRetailBrand(store) ? store : undefined;
  const initial = isShopBrand(store) ? store : retail ?? shop?.query ?? firstQuery;
  const [input, setInput] = useState('');
  const [query, setQuery] = useState(initial);
  const [selected, select] = useState<LiveOffer>();
  const brand = isShopBrand(store) ? store : shop || retail ? undefined : brandIn(query);
  const destination = store ?? brand;
  const results = useShopResults(query, { shop, brand, retail });
  function submit(value: string) {
    Keyboard.dismiss();
    setInput(value.trim());
    setQuery(value.trim() || initial);
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {store && <Stack.Screen options={{ title: store }} />}
      <OfflineBanner />
      <View style={styles.row}>
        <TextField containerStyle={{ flex: 1 }} placeholder={t('live.placeholder')} accessibilityLabel={t('live.placeholder')}
          value={input} onChangeText={setInput} onClear={() => submit('')} maxLength={120} autoCorrect={false}
          returnKeyType="search" onSubmitEditing={() => submit(input)} testID="live-input" />
        <Button label={t('discover.search')} onPress={() => submit(input)} testID="live-submit" />
      </View>
      {!destination && <BrandLinks />}
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} keyboardShouldPersistTaps="handled">
          {categories.map(category => (
            <Chip key={category} label={category} selected={query.toLowerCase() === category.toLowerCase()}
              onPress={() => submit(category)} />
          ))}
        </ScrollView>
      </View>
      <View style={[styles.row, large && styles.rowLarge]}>
        <ConditionFilter results={results} />
        {large ? null : <View style={{ flex: 1 }} />}
        <Chip size="sm" label={destination ? t('live.website', { store: destination }) : t('stores.title')} icon={destination ? 'arrow-up-right' : 'shopping-bag'}
          style={{ maxWidth: large ? '100%' : '60%' }}
          onPress={() => destination ? router.push({ pathname: '/import/browser', params: { url: storefronts[destination] } }) : router.push('/shop/stores')}
          testID="live-fallback" />
      </View>
      <Text variant="caption" tone="muted">{brand ? t('live.independent', { brand, count: results.offers.length }) : retail ? t('live.retail', { brand: retail }) : t('live.results', { query })}</Text>
      <FlatList key={`${query}${results.newOnly}${large}`} data={results.offers} keyExtractor={item => item.variantId} numColumns={large ? 1 : 2}
        initialNumToRender={4} maxToRenderPerBatch={3} windowSize={5}
        keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}
        columnWrapperStyle={large ? undefined : { justifyContent: 'space-between' }} refreshing={results.isRefetching}
        onRefresh={() => results.refetch()}
        onEndReachedThreshold={0.65}
        onEndReached={() => {
          if (brand && results.offers.length && !results.isPending && !results.isFetchNextPageError &&
              !results.isFetchingNextPage && !results.isRefetching && results.hasNextPage) results.fetchNextPage();
        }}
        renderItem={({ item }) => (
          <View style={{ width: large ? '100%' : '48%' }}>
            <OfferCard offer={item} onPress={() => select(item)} />
          </View>
        )}
        ListHeaderComponent={results.isError && results.offers.length ?
          <LiveStatus message={t('live.partial')} retry={results.refetch} /> : results.warning ? <LiveStatus message={t('live.warning')} /> : undefined}
        ListEmptyComponent={results.isPending ? <ActivityIndicator /> : results.isError ?
          <LiveStatus message={t('live.unavailable')} retry={() => results.refetch()} /> :
          results.hasNextPage ? <LiveStatus message={t('live.nextPage')} /> :
          results.newOnly ? <LiveStatus message={t('live.emptyNew')} /> : <LiveStatus message={t('live.empty')} />}
        ListFooterComponent={
          <View style={{ gap: space.md }}>
            {results.isPending && results.offers.length > 0 && <ActivityIndicator />}
            {results.hasNextPage && <Button variant="secondary" label={t(results.isFetchNextPageError ? 'live.retry' : 'live.more')}
              loading={results.isFetchingNextPage} onPress={() => results.fetchNextPage()} />}
            {brand && !results.hasNextPage && !results.isPending && !results.isError && !results.warning && results.offers.length > 0 &&
              <Text variant="smallStrong">{t('live.end')}</Text>}
            <Text variant="caption" tone="muted">{t('live.source')}</Text>
          </View>
        }
      />
      {selected && <OfferDetails offer={selected} close={() => select(undefined)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.md },
  rowLarge: { flexWrap: 'wrap' },
  row: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  list: { gap: space.lg, paddingBottom: space.huge },
});
