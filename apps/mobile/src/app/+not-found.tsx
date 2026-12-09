import { usePathname, useRouter } from 'expo-router';
import { useEffect } from 'react';

import { EmptyState, Screen } from '@/components/ui';
import { screenName, track } from '@/lib/analytics';

export default function NotFound() {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    track('navigation_error', { route: screenName(pathname) });
  }, [pathname]);
  return (
    <Screen edges={['top', 'bottom']}>
      <EmptyState
        icon="compass"
        title="Esta página no existe"
        body="Puede que el enlace esté incompleto o que el contenido ya no esté disponible."
        actionLabel="Ir al inicio"
        onAction={() => router.replace('/')}
      />
    </Screen>
  );
}
