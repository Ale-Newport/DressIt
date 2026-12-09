import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useStackScreenOptions, useTabRootOptions } from '@/components/navigation/stackOptions';

export default function CalendarioStack() {
  const { t } = useTranslation();
  return (
    <Stack screenOptions={useStackScreenOptions()}>
      <Stack.Screen name="index" options={useTabRootOptions(t('tabs.calendar'))} />
    </Stack>
  );
}
