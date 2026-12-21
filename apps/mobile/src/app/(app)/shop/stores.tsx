import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Card, Chip, EmptyState, Icon, OfflineBanner, Text, TextField } from '@/components/ui';
import { directory } from '@/lib/storefronts';
import { space, useTheme } from '@/theme';

export default function StoresScreen() {
  const { t } = useTranslation('shop');
  const router = useRouter();
  const { colors } = useTheme();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const [featured, setFeatured] = useState(tab === 'selection');
  const [query, setQuery] = useState('');
  const entries = useMemo(() => directory(query, featured), [query, featured]);
  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <OfflineBanner />
      <View style={styles.tabs}>
        <Chip selected={!featured} label={t('stores.directory')} onPress={() => setFeatured(false)} testID="stores-directory" />
        <Chip selected={featured} label={t('stores.picks')} onPress={() => setFeatured(true)} testID="stores-picks" />
      </View>
      <TextField value={query} onChangeText={setQuery} onClear={() => setQuery('')} icon="search" autoCorrect={false}
        accessibilityLabel={t('stores.find')} placeholder={t(featured ? 'stores.findProduct' : 'stores.find')} testID="stores-query" />
      <FlatList
        key={String(featured)}
        data={entries}
        keyExtractor={(item) => item.url}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.list}
        ListHeaderComponent={<Text variant="small" tone="muted">{t('stores.hint')}</Text>}
        ListEmptyComponent={<EmptyState icon="search" title={t('stores.empty')} actionLabel={t('stores.reset')} onAction={() => setQuery('')} />}
        renderItem={({ item }) => (
          <Card style={styles.row} onPress={() => router.push({ pathname: '/import/browser', params: { url: item.url } })}
            testID={`store-${item.store}`}>
            <View style={styles.label}>
              <Text variant="subheading">{featured ? item.title : item.store}</Text>
              <Text variant="small" tone="muted">{featured ? item.store : item.title}{item.collection ? t('stores.collection') : ''}</Text>
            </View>
            <Icon name="chevron-right" color={colors.inkMuted} size={18} />
          </Card>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: space.xl, gap: space.md, paddingTop: space.md },
  tabs: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  list: { gap: space.sm, paddingBottom: space.huge },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  label: { flex: 1, gap: space.xs },
});
