import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { IconButton } from '@/components/ui';
import { space } from '@/theme';

/** Minimal top bar for login/register: a back chevron (to the previous screen or the welcome). */
export function AuthTopBar() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <View style={styles.bar}>
      <IconButton
        icon="chevron-left"
        label={t('actions.back')}
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/welcome'))}
        testID="auth-back"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, minHeight: 52 },
});
