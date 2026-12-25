import { router, Stack } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useStackScreenOptions } from '@/components/navigation/stackOptions';
import { restoreQuickImports } from '@/state/quickImport';

export const unstable_settings = { anchor: '(tabs)' };

/**
 * Signed-in navigator. The tab bar at the root; detail screens push over it; self-contained flows
 * (capture, link import, builder…) are sheets: `modal` is the iOS page sheet, `/add` a form sheet
 * sized to its content. Every sheet gets the system close button (xmark) on the left as well as the
 * swipe down.
 */
export default function AppLayout() {
  const { t } = useTranslation();
  // Photos that were being added when the app was closed carry on by themselves.
  useEffect(() => void restoreQuickImports(), []);
  const closeButton = (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button icon="xmark" accessibilityLabel={t('actions.close')} onPress={() => router.back()} />
    </Stack.Toolbar>
  );
  const sheet = (name: string, title: string) => (
    <Stack.Screen name={name} options={{ title, presentation: 'modal' }}>
      {closeButton}
    </Stack.Screen>
  );
  return (
    <Stack screenOptions={useStackScreenOptions()}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="add"
        options={{
          title: t('nav.add'),
          headerShown: false,
          presentation: 'formSheet',
          sheetAllowedDetents: 'fitToContents',
          sheetGrabberVisible: true,
        }}
      />
      {/* Home & assistant */}
      <Stack.Screen name="assistant" options={{ title: t('nav.assistant') }} />
      {sheet('events/new', t('nav.newEvent'))}
      {/* Wardrobe */}
      <Stack.Screen name="garment/[id]" options={{ title: '' }} />
      {sheet('garment/new', t('nav.newGarment'))}
      <Stack.Screen name="garment/recut" options={{ title: t('nav.recut') }} />
      <Stack.Screen name="wardrobe/stats" options={{ title: t('nav.stats') }} />
      <Stack.Screen name="wardrobe/spaces" options={{ title: t('nav.spaces') }} />
      {/* Capture & imports */}
      <Stack.Screen name="capture/camera" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
      <Stack.Screen name="capture/session" options={{ title: t('nav.uploading') }} />
      <Stack.Screen name="capture/job" options={{ title: t('nav.analysing') }} />
      <Stack.Screen name="capture/review/[jobId]" options={{ title: t('nav.review') }} />
      <Stack.Screen name="capture/imports" options={{ title: t('nav.imports') }} />
      <Stack.Screen name="capture/scan" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
      {sheet('capture/text', t('nav.textImport'))}
      {sheet('import/link', t('nav.linkImport'))}
      <Stack.Screen name="import/browser" options={{ title: t('nav.browser'), presentation: 'fullScreenModal' }} />
      <Stack.Screen name="import/product/[id]" options={{ title: t('nav.importedProduct') }} />
      {sheet('share-intent', t('nav.shared'))}
      {/* Outfits */}
      <Stack.Screen name="outfit/[id]" options={{ title: '' }} />
      {sheet('outfit/builder', t('nav.builder'))}
      <Stack.Screen name="outfit/compare" options={{ title: t('nav.compare') }} />
      <Stack.Screen name="looks" options={{ title: t('nav.looks') }} />
      <Stack.Screen name="planner" options={{ title: t('nav.planner') }} />
      <Stack.Screen name="history" options={{ title: t('nav.history') }} />
      <Stack.Screen name="trips/index" options={{ title: t('nav.trips') }} />
      {sheet('trips/new', t('nav.newTrip'))}
      <Stack.Screen name="trips/[id]" options={{ title: '' }} />
      {/* Shopping */}
      <Stack.Screen name="shop/search" options={{ title: t('nav.shopSearch') }} />
      <Stack.Screen name="shop/product/[id]" options={{ title: '' }} />
      <Stack.Screen name="shop/simulate" options={{ title: t('nav.simulate') }} />
      <Stack.Screen name="shop/wishlist" options={{ title: t('nav.wishlist') }} />
      {sheet('shop/visual-search', t('nav.visualSearch'))}
      <Stack.Screen name="shop/live" options={{ title: t('live.title', { ns: 'shop' }) }} />
      <Stack.Screen name="shop/stores" options={{ title: t('stores.title', { ns: 'shop' }) }} />
      <Stack.Screen name="shop/retailers" options={{ title: t('nav.retailers') }} />
      {/* Profile */}
      <Stack.Screen name="profile/index" options={{ title: t('nav.profile') }} />
      <Stack.Screen name="profile/preferences" options={{ title: t('nav.preferences') }} />
      <Stack.Screen name="profile/style-profile" options={{ title: t('nav.styleProfile') }} />
      <Stack.Screen name="profile/consents" options={{ title: t('nav.consents') }} />
      <Stack.Screen name="profile/avatar" options={{ title: t('nav.avatar') }} />
      <Stack.Screen name="profile/privacy" options={{ title: t('nav.privacy') }} />
      <Stack.Screen name="profile/premium" options={{ title: t('nav.premium') }} />
      {sheet('profile/location', t('nav.location'))}
      <Stack.Screen name="profile/calendar" options={{ title: t('nav.calendar') }} />
      <Stack.Screen name="profile/about" options={{ title: t('nav.about') }} />
    </Stack>
  );
}
