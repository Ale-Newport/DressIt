import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Image } from 'expo-image';

import { Button, IconButton, PermissionPrompt, Text, useToast } from '@/components/ui';
import { pickFromLibrary, pickLive } from '@/lib/media';
import { startPhotoDrafts, startPhotoImport, useQuickItems } from '@/state/quickImport';
import { radius, space, useTheme } from '@/theme';

/**
 * Multi-shot capture: every photo goes straight into the wardrobe (quick import: it uploads at once and
 * the garment is added with its studio photo as soon as the server has it), so the user can keep
 * shooting without waiting and simply close the camera. The strip shows each shot's on-device cutout.
 */
export default function CaptureCameraScreen() {
  const { t } = useTranslation('capture');
  const { t: tw } = useTranslation('wardrobe');
  const { t: tc } = useTranslation();
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [multi, setMulti] = useState(false);
  const [shots, setShots] = useState<Array<{ localId: string; uri: string }>>([]);
  const quick = useQuickItems();
  const add = (uris: string[], source: 'camera' | 'gallery') => {
    const ids = startPhotoImport(uris, { multi, source });
    setShots((s) => [...ids.map((localId, i) => ({ localId, uri: uris[i]! })), ...s]);
  };

  const shoot = async () => {
    if (!cameraRef.current || busy) return;
    setBusy(true);
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const pic = await cameraRef.current.takePictureAsync({ quality: 0.85, exif: false });
      if (pic?.uri) add([pic.uri], 'camera');
    } catch {
      toast.show({ message: t('camera.captureError'), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const fromGallery = async () => {
    const failed = () => toast.show({ message: tw('add.pickError'), tone: 'error' });
    try {
      const drafts = startPhotoDrafts({ multi, onStart: (tiles) => setShots((s) => [...tiles, ...s]), onUnreadable: failed });
      const picked = await pickLive(drafts, { limit: 60, cancelLabel: tc('actions.cancel'), doneLabel: tw('quickAdd.pickDone') });
      if (picked !== null) return;
      const res = await pickFromLibrary({ multiple: true, limit: 60 });
      if (res.status === 'ok') add(res.uris, 'gallery');
    } catch {
      failed();
    }
  };

  // The shots are already being added: leaving just shows them arriving in the wardrobe.
  const finish = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    router.back();
    setTimeout(() => router.navigate('/armario'), 50);
  };
  const close = () => (shots.length > 0 ? finish() : router.back());

  if (!permission) {
    return <View style={[styles.fill, { backgroundColor: '#000' }]} accessibilityLabel={t('camera.notReady')} />;
  }

  if (!permission.granted) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={[styles.topBar, { top: insets.top }]}>
          <IconButton icon="x" label={t('camera.close')} onPress={() => router.back()} testID="camera-close" />
        </View>
        <View style={{ padding: space.xl, gap: space.lg, width: '100%' }}>
          <PermissionPrompt
            kind="camera"
            status={permission.status}
            canAskAgain={permission.canAskAgain}
            onRequest={() => requestPermission()}
          />
          <Button label={t('camera.gallery')} icon="image" variant="secondary" onPress={fromGallery} />
          {shots.length > 0 ? <Button label={t('camera.finish', { count: shots.length })} onPress={finish} /> : null}
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: '#000' }]} testID="camera-screen">
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing={facing}
        mode="picture"
        animateShutter
        onCameraReady={() => setReady(true)}
        accessibilityLabel={t('camera.tip')}
      />
      <View style={[styles.topBar, { top: insets.top + space.sm }]}>
        <IconButton icon="x" label={t('camera.close')} onPress={close} color="#fff" style={styles.glass} testID="camera-close" />
        <View style={[styles.tip, styles.glass]}>
          <Text variant="caption" color="#fff">
            {t('camera.tip')}
          </Text>
        </View>
        <IconButton icon="refresh-ccw" label={t('camera.flipCamera')} onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))} color="#fff" style={styles.glass} />
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + space.md }]}>
        {shots.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
            {shots.map((shot, i) => {
              const live = quick.find((q) => q.localId === shot.localId);
              return (
                <View
                  key={shot.localId}
                  style={[styles.thumb, live?.stage === 'error' && { borderColor: colors.danger }]}
                  accessible
                  accessibilityLabel={t('camera.shot', { index: shots.length - i })}
                >
                  <Image source={{ uri: live?.studio?.uri ?? live?.previewUri ?? shot.uri }} style={StyleSheet.absoluteFill} contentFit={!live?.studio && live?.previewUri ? 'contain' : 'cover'} transition={150} accessible={false} />
                </View>
              );
            })}
          </ScrollView>
        ) : (
          <Text variant="small" color="#fff" align="center">
            {t('camera.noPhotos')}
          </Text>
        )}

        <View style={styles.multiRow}>
          <View style={{ flex: 1 }}>
            <Text variant="smallStrong" color="#fff">
              {t('camera.multi')}
            </Text>
            <Text variant="caption" color="rgba(255,255,255,0.75)">
              {t('camera.multiHint')}
            </Text>
          </View>
          <Switch
            value={multi}
            onValueChange={setMulti}
            trackColor={{ true: colors.accent, false: 'rgba(255,255,255,0.3)' }}
            accessibilityLabel={t('camera.multi')}
            accessibilityHint={t('camera.multiHint')}
            testID="camera-multi"
          />
        </View>

        <View style={styles.controls}>
          <IconButton icon="image" label={t('camera.gallery')} onPress={fromGallery} color="#fff" style={styles.glass} testID="camera-gallery" />
          <Pressable
            onPress={shoot}
            disabled={!ready || busy}
            accessibilityRole="button"
            accessibilityLabel={t('camera.shutter')}
            accessibilityHint={t('camera.shutterHint')}
            accessibilityState={{ disabled: !ready || busy, busy }}
            testID="camera-shutter"
            style={({ pressed }) => [styles.shutter, { opacity: !ready || busy ? 0.5 : pressed ? 0.8 : 1 }]}
          >
            <View style={styles.shutterInner} />
          </Pressable>
          <Button
            label={t('camera.finish', { count: shots.length })}
            size="sm"
            variant="primary"
            style={styles.done}
            disabled={shots.length === 0}
            accessibilityHint={t('camera.finishHint')}
            onPress={finish}
            testID="camera-finish"
          />
        </View>
      </View>

    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  topBar: { position: 'absolute', left: space.lg, right: space.lg, flexDirection: 'row', alignItems: 'center', gap: space.sm, zIndex: 2 },
  glass: { backgroundColor: 'rgba(0,0,0,0.45)' },
  tip: { flex: 1, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: space.md, gap: space.md, backgroundColor: 'rgba(0,0,0,0.55)' },
  strip: { gap: space.sm, paddingHorizontal: space.lg },
  multiRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg },
  thumb: { width: 56, height: 70, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.92)', borderWidth: 1.5, borderColor: 'transparent' },
  done: { backgroundColor: '#fff', borderColor: '#fff' },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#fff' },
});
