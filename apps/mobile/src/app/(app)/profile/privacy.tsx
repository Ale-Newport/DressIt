import { File, Paths } from 'expo-file-system';
import { useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { SUPABASE_AUTH } from '@/api/hooks/auth';
import { useDeleteAccount, useExportData } from '@/api/hooks/me';
import { LegalLinks } from '@/components/legal/LegalLinks';
import { Button, Card, ConfirmDialog, ListRow, OfflineBanner, Screen, Text, useIsOnline, useToast } from '@/components/ui';
import { today } from '@/lib/dates';
import { confirmAction, promptText, SYSTEM_PROMPT } from '@/lib/dialogs';
import { intelligenceStatus, onDeviceAIEnabled, setOnDeviceAIEnabled, unavailableReason } from '@/lib/intelligence';
import { manageSubscriptions } from '@/lib/purchases';
import { useSession } from '@/state/session';
import { space } from '@/theme';

/** Writes the export to the cache directory and opens the share sheet. Exported for reuse. */
export async function shareJsonExport(json: string, dialogTitle: string): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) return false;
  const file = new File(Paths.cache, `dressit-export-${today()}.json`);
  file.create({ overwrite: true });
  file.write(json);
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle });
  return true;
}

export default function PrivacyScreen() {
  const { t } = useTranslation('profile');
  const router = useRouter();
  const toast = useToast();
  const online = useIsOnline();
  const exportData = useExportData();
  const deleteAccount = useDeleteAccount();
  const { forgetDevice } = useSession();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const aiStatus = intelligenceStatus();
  const aiReason = unavailableReason(aiStatus);
  const [aiOn, setAiOn] = useState(true);
  useEffect(() => {
    void onDeviceAIEnabled().then(setAiOn);
  }, []);

  const runDelete = (password?: string) =>
    deleteAccount.mutate(password, {
      onSuccess: async (deleted) => {
        if (!deleted) return; // closed Apple's confirmation: nothing was deleted
        setConfirmDelete(false);
        toast.show({ message: t('privacy.deleted'), tone: 'success' });
        await forgetDevice();
      },
      onError: (e) => {
        if (!confirmDelete) toast.show({ message: errorMessage(e), tone: 'error' });
      },
    });
  const deleteMessage = `${t(SUPABASE_AUTH ? 'privacy.deleteConfirmMessageNoPassword' : 'privacy.deleteConfirmMessage')}\n\n${t('privacy.deleteSubscription')}`;
  const askDelete = () => {
    if (SUPABASE_AUTH)
      confirmAction({ title: t('privacy.deleteConfirmTitle'), message: deleteMessage, confirmLabel: t('privacy.deleteConfirm'), destructive: true, onConfirm: () => runDelete() });
    else if (SYSTEM_PROMPT)
      promptText({ title: t('privacy.deleteConfirmTitle'), message: deleteMessage, confirmLabel: t('privacy.deleteConfirm'), destructive: true, secure: true, required: true, onConfirm: runDelete });
    else setConfirmDelete(true);
  };

  const doExport = () =>
    exportData.mutate(undefined, {
      onSuccess: async (json) => {
        try {
          const shared = await shareJsonExport(json, t('privacy.exportTitle'));
          toast.show(shared ? { message: t('privacy.exportDone'), tone: 'success' } : { message: t('privacy.shareUnavailable'), tone: 'error' });
        } catch (e) {
          toast.show({ message: errorMessage(e), tone: 'error' });
        }
      },
      onError: (e) => toast.show({ message: errorMessage(e), tone: 'error' }),
    });

  return (
    <Screen testID="privacy-screen">
      <OfflineBanner />
      <Text variant="body" tone="muted">
        {t('privacy.intro')}
      </Text>

      <LegalLinks align="flex-start" testID="privacy-legal" />
      <Card>
        <View style={{ gap: space.sm }}>
          <Text variant="heading">{t('privacy.exportTitle')}</Text>
          <Text variant="body" tone="muted">
            {t('privacy.exportBody')}
          </Text>
          <Button
            label={exportData.isPending ? t('privacy.exporting') : t('privacy.exportAction')}
            icon="download"
            variant="secondary"
            onPress={doExport}
            loading={exportData.isPending}
            disabled={!online}
            testID="privacy-export"
          />
        </View>
      </Card>

      <ListRow icon="check-square" title={t('privacy.consents')} onPress={() => router.push('/profile/consents')} />

      <ListRow
        icon="cpu"
        title={t('privacy.onDeviceAI')}
        subtitle={aiReason ?? t('privacy.onDeviceAIBody')}
        switchValue={aiReason ? false : aiOn}
        switchDisabled={!!aiReason}
        onSwitchChange={(v) => {
          setAiOn(v);
          void setOnDeviceAIEnabled(v);
        }}
        testID="privacy-ondevice-ai"
      />

      <Card tone="sunken">
        <View style={{ gap: space.sm }}>
          <Text variant="heading" tone="danger">
            {t('privacy.deleteTitle')}
          </Text>
          <Text variant="body" tone="muted">
            {t('privacy.deleteBody')}
          </Text>
          {/* Apple: deleting the account does not cancel an App Store subscription; say so before confirming. */}
          <Text variant="body" tone="warning" testID="privacy-delete-subscription">
            {t('privacy.deleteSubscription')}
          </Text>
          <Button label={t('privacy.deleteManage')} variant="ghost" icon="external-link" onPress={() => void manageSubscriptions()} testID="privacy-manage-subscription" />
          <Button label={t('privacy.deleteAction')} variant="danger" icon="trash-2" loading={deleteAccount.isPending} onPress={askDelete} disabled={!online} testID="privacy-delete" />
        </View>
      </Card>

      {/* Android only: the system alert there cannot take a password. */}
      <ConfirmDialog
        visible={confirmDelete}
        title={t('privacy.deleteConfirmTitle')}
        message={`${t(SUPABASE_AUTH ? 'privacy.deleteConfirmMessageNoPassword' : 'privacy.deleteConfirmMessage')}\n\n${t('privacy.deleteSubscription')}`}
        confirmLabel={t('privacy.deleteConfirm')}
        destructive
        input={SUPABASE_AUTH ? undefined : { label: t('privacy.deleteConfirmLabel'), secure: true, required: true }}
        loading={deleteAccount.isPending}
        error={deleteAccount.isError ? errorMessage(deleteAccount.error) : null}
        onCancel={() => {
          deleteAccount.reset();
          setConfirmDelete(false);
        }}
        onConfirm={(password) => runDelete(password)}
        testID="delete-account-dialog"
      />
    </Screen>
  );
}
