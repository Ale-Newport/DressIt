import * as WebBrowser from 'expo-web-browser';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui';
import { type LegalPage, legalUrl } from '@/lib/legal';
import { space } from '@/theme';

/** Links to the full privacy policy and terms of use (in the in-app browser). Nothing when the site is unknown. */
export function LegalLinks({ pages = ['privacy', 'terms'], align = 'center', testID }: { pages?: LegalPage[]; align?: 'center' | 'flex-start'; testID?: string }) {
  const { t } = useTranslation();
  const links = pages.map((p) => ({ page: p, url: legalUrl(p) })).filter((l): l is { page: LegalPage; url: string } => !!l.url);
  if (links.length === 0) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: align, columnGap: space.md, rowGap: space.xs }} testID={testID}>
      {links.map(({ page, url }) => (
        <Pressable key={page} onPress={() => void WebBrowser.openBrowserAsync(url)} accessibilityRole="link" hitSlop={8} testID={`legal-${page}`}>
          <Text variant="small" tone="muted" style={{ textDecorationLine: 'underline' }}>
            {t(`legal.${page}`)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
