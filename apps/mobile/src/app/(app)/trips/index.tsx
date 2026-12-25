import { Stack, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { useDeleteTrip, useTrips } from '@/api/hooks';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  IconButton,
  OfflineBanner,
  Screen,
  SkeletonList,
  Text,
  useToast,
} from '@/components/ui';
import { confirmAction } from '@/lib/dialogs';
import { formatShortDate } from '@/lib/format';
import { usePremiumGate } from '@/state/premium';
import { space } from '@/theme';

export default function TripsScreen() {
  const { t } = useTranslation('planner');
  const router = useRouter();
  const toast = useToast();
  const query = useTrips();
  const del = useDeleteTrip();
  const gate = usePremiumGate();
  const newTrip = () => gate.allow('tripCapsules', 'trips') && router.push('/trips/new');

  return (
    <Screen
      refreshing={query.isRefetching}
      onRefresh={() => query.refetch()}
      testID="trips-screen"
      footer={<Button label={t('trips.new')} icon="plus" fullWidth onPress={newTrip} testID="trips-new" />}
    >
      <Stack.Screen options={{ title: t('trips.title') }} />
      <OfflineBanner />
      {query.data === undefined ? (
        query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <SkeletonList rows={4} />
        )
      ) : query.data.length === 0 ? (
        <EmptyState
          icon="briefcase"
          title={t('trips.emptyTitle')}
          body={t('trips.emptyBody')}
          actionLabel={t('trips.new')}
          onAction={newTrip}
          testID="trips-empty"
        />
      ) : (
        [...query.data]
          .sort((a, b) => a.startDate.localeCompare(b.startDate))
          .map((trip) => (
            <View key={trip.id}>
              <Card
                onPress={() => router.push({ pathname: '/trips/[id]', params: { id: trip.id } })}
                accessibilityLabel={`${trip.destinationName}, ${t('trips.dates', { from: formatShortDate(trip.startDate), to: formatShortDate(trip.endDate) })}`}
                testID={`trip-${trip.id}`}
              >
                <View style={styles.text}>
                  <Text variant="heading">{trip.destinationName}</Text>
                  <Text variant="small" tone="muted">
                    {t('trips.dates', { from: formatShortDate(trip.startDate), to: formatShortDate(trip.endDate) })}
                  </Text>
                  <View style={styles.badges}>
                    <Badge label={t(`trips.luggage.${trip.luggage}`)} icon="briefcase" />
                    <Badge label={t('trips.capsuleCount', { count: trip.capsule.length })} />
                  </View>
                </View>
              </Card>
              {/* Beside the card, not inside: VoiceOver reads the card as one button and would never reach this one. */}
              <View style={styles.delete}>
                <IconButton icon="trash-2" label={`${t('trips.delete')}: ${trip.destinationName}`} onPress={() =>
                    confirmAction({
                      title: t('trips.deleteTitle'),
                      message: t('trips.deleteBody'),
                      destructive: true,
                      confirmLabel: t('trips.delete'),
                      onConfirm: () =>
                        del.mutate(trip.id, {
                          onSuccess: () => toast.show({ message: t('trips.deleted'), tone: 'success' }),
                          onError: (e) => toast.show({ message: errorMessage(e), tone: 'error' }),
                        }),
                    })
                  } testID={`trip-${trip.id}-delete`} />
              </View>
            </View>
          ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  text: { gap: 4, paddingRight: 44 + space.sm },
  delete: { position: 'absolute', top: space.lg, right: space.lg },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xs },
});
