import type { ImageRefDto, UploadKind } from '@dressit/shared';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { errorMessage } from '@/api/client';
import { useAvatarProfile, useConsents, useDeleteAvatarProfile, useSaveAvatarProfile, useSetConsent } from '@/api/hooks';
import { uploadImage } from '@/api/upload';
import { Button, Card, Divider, ErrorState, Icon, ListRow, SkeletonList, Text, useToast } from '@/components/ui';
import { AvatarBases } from './AvatarBases';
import { confirmAction } from '@/lib/dialogs';
import { pickFromLibrary, takePhoto } from '@/lib/media';
import { radius, space, touchTarget, useLargeText, useTheme } from '@/theme';

type Slot = 'face' | 'body';
const KIND: Record<Slot, UploadKind> = { face: 'self_face', body: 'self_body' };

/**
 * The user's own photos for the avatar: a face photo and a full-body photo, with the `avatar`
 * consent and two confirmations (they are of me; I am an adult). Used in onboarding (optional)
 * and in Perfil → Tu avatar. Photos are uploaded only when saved.
 */
export function AvatarSetup({ onSaved, compact }: { onSaved?: () => void; compact?: boolean }) {
  const { colors } = useTheme();
  const large = useLargeText();
  const { t } = useTranslation('profile');
  const toast = useToast();
  const consents = useConsents();
  const setConsent = useSetConsent();
  const profile = useAvatarProfile();
  const save = useSaveAvatarProfile();
  const remove = useDeleteAvatarProfile();
  const granted = consents.data?.find((c) => c.kind === 'avatar')?.granted ?? false;
  const [local, setLocal] = useState<Partial<Record<Slot, string>>>({});
  const [self, setSelf] = useState(false);
  const [adult, setAdult] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile.data) {
      setSelf(profile.data.attestedSelf);
      setAdult(profile.data.attestedAdult);
    }
  }, [profile.data]);

  const pick = async (slot: Slot, source: 'camera' | 'library') => {
    const res = source === 'camera' ? await takePhoto() : await pickFromLibrary();
    if (res.status === 'ok') setLocal((l) => ({ ...l, [slot]: res.uris[0] }));
    else if (res.status === 'denied') toast.show({ message: t('avatarSetup.cameraDenied'), tone: 'error' });
  };

  const current: Record<Slot, ImageRefDto | null> = { face: profile.data?.face ?? null, body: profile.data?.body ?? null };
  // The full-body photo is what the try-on dresses; the face photo is only for the one-pass method.
  const hasBody = !!(local.body || current.body);
  const dirty = !!local.face || !!local.body || self !== (profile.data?.attestedSelf ?? false) || adult !== (profile.data?.attestedAdult ?? false);

  const submit = async () => {
    setSaving(true);
    try {
      const ids: { faceImageId?: string; bodyImageId?: string } = {};
      for (const slot of ['face', 'body'] as const) {
        const uri = local[slot];
        if (uri) {
          const up = await uploadImage({ uri, kind: KIND[slot] });
          ids[slot === 'face' ? 'faceImageId' : 'bodyImageId'] = up.imageId;
        }
      }
      await save.mutateAsync({ ...ids, attestedSelf: self, attestedAdult: adult });
      setLocal({});
      toast.show({ message: t('avatarSetup.ready'), tone: 'success' });
      onSaved?.();
    } catch (e) {
      toast.show({ message: errorMessage(e), tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  // Until the server answers, neither "turn it on" nor empty photo slots would be true.
  const failed = consents.isError && !consents.data ? consents : granted && profile.isError && !profile.data ? profile : null;
  if (failed) return <ErrorState error={failed.error} onRetry={() => failed.refetch()} compact />;
  if (consents.isPending || (granted && profile.isPending)) return <SkeletonList rows={2} />;

  if (!granted) {
    return (
      <Card testID="avatar-consent">
        <View style={{ gap: space.sm }}>
          <Text variant="body">{t('avatarSetup.consentBody')}</Text>
          <Text variant="small" tone="muted">
            {t('avatarSetup.consentNote')}
          </Text>
          <Button label={t('avatarSetup.enable')} icon="user" onPress={() => setConsent.mutate({ kind: 'avatar', granted: true }, { onError: (e) => toast.show({ message: errorMessage(e), tone: 'error' }) })} loading={setConsent.isPending} testID="avatar-enable" />
        </View>
      </Card>
    );
  }

  return (
    <View style={{ gap: space.lg }} testID="avatar-setup">
      <View style={[styles.slots, large && styles.slotsLarge]}>
        {(['face', 'body'] as const).map((slot) => {
          const uri = local[slot] ?? current[slot]?.thumbUrl ?? null;
          const slotA11y = t(slot === 'face' ? 'avatarSetup.faceA11y' : 'avatarSetup.bodyA11y');
          return (
            <View key={slot} style={large ? styles.slotLarge : styles.slot}>
              <View style={[styles.frame, slot === 'body' && styles.frameBody, { backgroundColor: colors.surfaceAlt, borderColor: colors.line }]}>
                {uri ? (
                  <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" accessible accessibilityRole="image" accessibilityLabel={t('avatarSetup.photoOf', { slot: slotA11y })} />
                ) : (
                  <Icon name={slot === 'face' ? 'smile' : 'user'} size={36} color={colors.inkSubtle} />
                )}
              </View>
              <Text variant="smallStrong">{t(slot === 'face' ? 'avatarSetup.face' : 'avatarSetup.body')}</Text>
              {!compact ? (
                <Text variant="caption" tone="muted">
                  {t(slot === 'face' ? 'avatarSetup.faceHint' : 'avatarSetup.bodyHint')}
                </Text>
              ) : null}
              <View style={styles.actions}>
                <Pressable onPress={() => pick(slot, 'camera')} accessibilityRole="button" accessibilityLabel={t('avatarSetup.takePhoto', { slot: slotA11y })} style={styles.iconButton} testID={`avatar-${slot}-camera`}>
                  <Icon name="camera" size={20} />
                </Pressable>
                <Pressable onPress={() => pick(slot, 'library')} accessibilityRole="button" accessibilityLabel={t('avatarSetup.pickPhoto', { slot: slotA11y })} style={styles.iconButton} testID={`avatar-${slot}-library`}>
                  <Icon name="image" size={20} />
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>

      <View>
        <ListRow title={t('avatarSetup.attestSelf')} subtitle={t('avatarSetup.attestSelfHint')} switchValue={self} onSwitchChange={setSelf} testID="avatar-attest-self" />
        <ListRow title={t('avatarSetup.attestAdult')} switchValue={adult} onSwitchChange={setAdult} testID="avatar-attest-adult" />
      </View>

      <Button label={profile.data?.ready && !local.face && !local.body ? t('avatarSetup.save') : t('avatarSetup.saveFirst')} onPress={submit} loading={saving} disabled={!hasBody || !self || !adult || !dirty} testID="avatar-save" />
      {!compact && profile.data?.body && profile.data.attestedSelf && profile.data.attestedAdult && !local.body ? (
        <>
          <Divider />
          <AvatarBases profile={profile.data} />
        </>
      ) : null}
      {profile.data?.face || profile.data?.body ? (
        <Button
          label={t('avatarSetup.delete')}
          variant="ghost"
          icon="trash-2"
          loading={remove.isPending}
          onPress={() =>
            confirmAction({
              title: t('avatarSetup.deleteTitle'),
              message: t('avatarSetup.deleteMessage'),
              confirmLabel: t('avatarSetup.deleteConfirm'),
              destructive: true,
              onConfirm: () =>
                remove.mutate(undefined, {
                  onSuccess: () => {
                    setLocal({});
                    toast.show({ message: t('avatarSetup.deleted'), tone: 'success' });
                  },
                  onError: (e) => toast.show({ message: errorMessage(e), tone: 'error' }),
                }),
            })
          }
          testID="avatar-delete"
        />
      ) : null}

    </View>
  );
}

const styles = StyleSheet.create({
  slots: { flexDirection: 'row', gap: space.md },
  slot: { flex: 1, gap: space.xs },
  // Very large text does not fit in half the width.
  slotsLarge: { flexDirection: 'column' },
  slotLarge: { gap: space.xs },
  frame: { width: '100%', aspectRatio: 1, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  frameBody: { aspectRatio: 3 / 4 },
  actions: { flexDirection: 'row', gap: space.xs },
  iconButton: { width: touchTarget, height: touchTarget, alignItems: 'center', justifyContent: 'center' },
});
