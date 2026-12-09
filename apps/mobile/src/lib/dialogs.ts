import { Alert, Platform } from 'react-native';

import i18n from '@/i18n';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button (deletions, signing out). */
  destructive?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
}

/**
 * A yes/no decision in the system alert (UIAlertController on iOS, AlertDialog on Android): the
 * platform's buttons, VoiceOver focus and Dynamic Type for free. The work after "confirm" reports its
 * own progress and errors (button spinner, toast), since the alert closes on tap.
 */
export function confirmAction({ title, message, confirmLabel, cancelLabel, destructive, onConfirm, onCancel }: ConfirmOptions) {
  Alert.alert(
    title,
    message,
    [
      { text: cancelLabel ?? i18n.t('actions.cancel'), style: 'cancel', onPress: onCancel },
      { text: confirmLabel ?? i18n.t('actions.confirm'), style: destructive ? 'destructive' : 'default', onPress: onConfirm },
    ],
    { cancelable: true, onDismiss: onCancel },
  );
}

/** The system alert can take a line of text only on iOS; Android keeps the in-app dialog. */
export const SYSTEM_PROMPT = Platform.OS === 'ios';

export interface PromptOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  destructive?: boolean;
  secure?: boolean;
  defaultValue?: string;
  /** Called with the trimmed text; ignored when it is empty and `required`. */
  onConfirm: (value: string) => void;
  required?: boolean;
}

/** iOS system prompt (alert with a text field). Check `SYSTEM_PROMPT` first. */
export function promptText({ title, message, confirmLabel, destructive, secure, defaultValue, onConfirm, required }: PromptOptions) {
  Alert.prompt(
    title,
    message,
    [
      { text: i18n.t('actions.cancel'), style: 'cancel' },
      {
        text: confirmLabel ?? i18n.t('actions.confirm'),
        style: destructive ? 'destructive' : 'default',
        onPress: (value?: string) => {
          const v = secure ? (value ?? '') : (value ?? '').trim();
          if (required && !v) return;
          onConfirm(v);
        },
      },
    ],
    secure ? 'secure-text' : 'plain-text',
    defaultValue ?? '',
  );
}
