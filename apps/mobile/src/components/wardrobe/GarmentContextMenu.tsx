import type { GarmentDto } from '@dressit/shared';
import { Link } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { cloneElement, type ReactElement } from 'react';
import type { AccessibilityActionEvent } from 'react-native';
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { useDeleteGarment, useUpdateGarment, useWearGarment } from '@/api/hooks';
import { useToast } from '@/components/ui';
import { today } from '@/lib/dates';
import { confirmAction } from '@/lib/dialogs';
import { subcategoryLabel } from '@/lib/vocab';

type Action = 'favorite' | 'wear' | 'select' | 'delete';

/**
 * A garment tile that opens the garment on tap and, on long press, shows the system context menu
 * (UIContextMenu) with the actions the detail screen already offers: favourite, worn today, select
 * (for bulk edit) and delete. VoiceOver gets the same actions in the rotor. The child must not set its
 * own `onPress` (the link navigates) and must accept `onPress`, `accessibilityActions` and
 * `onAccessibilityAction` (GarmentTile does).
 */
export function GarmentContextMenu({ garment, onSelect, children }: { garment: GarmentDto; onSelect?: () => void; children: ReactElement }) {
  const { t } = useTranslation('wardrobe');
  const { t: tc } = useTranslation();
  const toast = useToast();
  const update = useUpdateGarment(garment.id);
  const wear = useWearGarment();
  const del = useDeleteGarment();
  const name = garment.name || subcategoryLabel(garment.subcategory);
  const onError = (e: unknown) => toast.show({ message: errorMessage(e), tone: 'error' });

  const run = (action: Action) => {
    switch (action) {
      case 'favorite':
        update.mutate({ favorite: !garment.favorite }, { onError });
        break;
      case 'wear':
        wear.mutate(
          { id: garment.id, date: today() },
          {
            onSuccess: () => {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
              toast.show({ message: t('detail.wornSaved'), tone: 'success' });
            },
            onError,
          },
        );
        break;
      case 'select':
        onSelect?.();
        break;
      case 'delete':
        confirmAction({
          title: t('detail.deleteTitle'),
          message: t('detail.deleteMessage'),
          destructive: true,
          confirmLabel: t('detail.delete'),
          onConfirm: () => del.mutate(garment.id, { onSuccess: () => toast.show({ message: t('detail.deleted'), tone: 'success' }), onError }),
        });
        break;
    }
  };

  const favoriteLabel = garment.favorite ? t('detail.removeFavorite') : t('detail.addFavorite');
  const a11yActions = [
    { name: 'favorite', label: favoriteLabel },
    { name: 'wear', label: t('detail.wornToday') },
    ...(onSelect ? [{ name: 'select', label: tc('actions.select') }] : []),
    { name: 'delete', label: t('detail.delete') },
  ];
  const trigger = cloneElement(children as ReactElement<{ accessibilityActions?: unknown; onAccessibilityAction?: (e: AccessibilityActionEvent) => void }>, {
    accessibilityActions: a11yActions,
    onAccessibilityAction: (e: AccessibilityActionEvent) => run(e.nativeEvent.actionName as Action),
  });

  return (
    <Link href={{ pathname: '/garment/[id]', params: { id: garment.id } }} asChild>
      <Link.Trigger>{trigger}</Link.Trigger>
      <Link.Menu title={name}>
        <Link.MenuAction title={favoriteLabel} icon={garment.favorite ? 'heart.slash' : 'heart'} onPress={() => run('favorite')} />
        <Link.MenuAction title={t('detail.wornToday')} icon="checkmark.circle" onPress={() => run('wear')} />
        {onSelect ? <Link.MenuAction title={tc('actions.select')} icon="checklist" onPress={() => run('select')} /> : null}
        <Link.MenuAction title={t('detail.delete')} icon="trash" destructive onPress={() => run('delete')} />
      </Link.Menu>
    </Link>
  );
}
