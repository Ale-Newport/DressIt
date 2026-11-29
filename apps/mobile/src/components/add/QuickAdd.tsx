import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { Divider, Icon, type IconName, ListRow, Sheet, Text, useToast } from '@/components/ui';
import { pickFromLibrary } from '@/lib/media';
import { startPhotoImport } from '@/state/quickImport';
import { radius, space, useTheme } from '@/theme';

/** Opens the "Añadir" sheet from anywhere inside the tabs (the centre button, empty states). */
interface QuickAddApi {
  open: () => void;
}

const QuickAddContext = createContext<QuickAddApi>({ open: () => {} });

export function useQuickAdd(): QuickAddApi {
  return useContext(QuickAddContext);
}

/** Let the sheet (an RN Modal) finish closing before presenting a native modal screen. */
const SHEET_CLOSE_DELAY = 280;

type Secondary = { key: 'look' | 'link' | 'scan' | 'text' | 'manual'; icon: IconName };
const SECONDARY: Secondary[] = [
  { key: 'look', icon: 'layers' },
  { key: 'link', icon: 'link' },
  { key: 'scan', icon: 'maximize' },
  { key: 'text', icon: 'file-text' },
  { key: 'manual', icon: 'edit-3' },
];

export function QuickAddProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const open = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setVisible(true);
  }, []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <QuickAddContext.Provider value={value}>
      {children}
      <QuickAddSheet visible={visible} onClose={() => setVisible(false)} />
    </QuickAddContext.Provider>
  );
}

/**
 * Every way to add something, with the two that matter most (camera and photos) as large targets:
 * two taps from any tab to a photo of a garment. Photos picked from the library start uploading at
 * once and appear in the wardrobe while they are processed; nothing else to confirm.
 */
function QuickAddSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useTranslation('wardrobe');
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const later = (fn: () => void) => {
    onClose();
    setTimeout(fn, SHEET_CLOSE_DELAY);
  };

  const fromLibrary = async () => {
    setBusy(true);
    try {
      const res = await pickFromLibrary({ multiple: true, limit: 60 });
      if (res.status === 'ok') {
        startPhotoImport(res.uris);
        later(() => router.navigate('/armario'));
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch {
      toast.show({ message: t('add.pickError'), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const go = (key: Secondary['key']) =>
    later(() => {
      switch (key) {
        case 'look':
          router.push('/outfit/builder');
          break;
        case 'link':
          router.push('/import/link');
          break;
        case 'scan':
          router.push('/capture/scan');
          break;
        case 'text':
          router.push('/capture/text');
          break;
        case 'manual':
          router.push('/garment/new');
          break;
      }
    });

  return (
    <Sheet visible={visible} onClose={onClose} title={t('quickAdd.title')} testID="add-sheet">
      <View style={styles.bigRow}>
        <BigAction icon="camera" label={t('quickAdd.camera')} hint={t('quickAdd.cameraHint')} onPress={() => later(() => router.push('/capture/camera'))} testID="add-sheet-camera" />
        <BigAction icon="image" label={t('quickAdd.gallery')} hint={t('quickAdd.galleryHint')} onPress={busy ? undefined : fromLibrary} testID="add-sheet-gallery" />
      </View>
      <View style={{ marginTop: space.md }}>
        {SECONDARY.map((o, i) => (
          <View key={o.key}>
            <ListRow icon={o.icon} title={t(`quickAdd.${o.key}`)} subtitle={t(`quickAdd.${o.key}Hint`)} onPress={busy ? undefined : () => go(o.key)} testID={`add-sheet-${o.key}`} />
            {i < SECONDARY.length - 1 ? <Divider inset={48} /> : null}
          </View>
        ))}
      </View>
    </Sheet>
  );
}

function BigAction({ icon, label, hint, onPress, testID }: { icon: IconName; label: string; hint: string; onPress?: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      testID={testID}
      style={({ pressed }) => [styles.big, { backgroundColor: colors.surfaceAlt, transform: [{ scale: pressed ? 0.97 : 1 }], opacity: onPress ? 1 : 0.5 }]}
    >
      <View style={[styles.bigIcon, { backgroundColor: colors.ink }]}>
        <Icon name={icon} size={22} color={colors.inkInverse} />
      </View>
      <View style={{ gap: 2 }}>
        <Text variant="subheading">{label}</Text>
        <Text variant="caption" tone="muted" numberOfLines={2}>
          {hint}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bigRow: { flexDirection: 'row', gap: space.md },
  big: { flex: 1, borderRadius: radius.xl, padding: space.lg, gap: space.lg, minHeight: 148, justifyContent: 'flex-start' },
  bigIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
