import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet } from 'react-native';

import { useMe } from '@/api/hooks/me';
import { useTheme } from '@/theme';

import { Text } from './Text';

/** The user's initials in a small circle, top right of the main screens: opens Perfil. */
export function ProfileButton({ testID = 'profile-button' }: { testID?: string }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const me = useMe();
  const name = me.data?.displayName?.trim() || me.data?.email || '';
  const initials =
    name
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '·';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('tabs.profile')}
      onPress={() => router.push('/profile')}
      hitSlop={8}
      testID={testID}
      style={({ pressed }) => [styles.circle, { backgroundColor: colors.surfaceAlt, opacity: pressed ? 0.7 : 1 }]}
    >
      <Text variant="smallStrong" maxFontSizeMultiplier={1.2}>
        {initials}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  circle: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
