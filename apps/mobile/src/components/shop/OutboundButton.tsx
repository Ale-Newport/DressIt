
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { type ProductRef, useOutboundLink } from '@/api/hooks';
import { Button, type ButtonVariant, useToast } from '@/components/ui';
import { confirmAction } from '@/lib/dialogs';
import { openWebLink } from '@/lib/urls';

export interface OutboundButtonProps {
  product: ProductRef;
  storeName: string;
  label?: string;
  variant?: ButtonVariant;
  /** Analytics context sent to `/v1/shopping/outbound` (e.g. "product_detail"). */
  context?: string;
  testID?: string;
}

/**
 * "Comprar en <tienda>": resolves the outbound link server-side (so affiliate
 * links are disclosed), always confirms before leaving the app and shows the
 * affiliate disclosure verbatim when present.
 */
export function OutboundButton({ product, storeName, label, variant = 'primary', context, testID = 'outbound-button' }: OutboundButtonProps) {
  const { t } = useTranslation('shop');
  const toast = useToast();
  const outbound = useOutboundLink();

  const open = async (url: string) => {
    try {
      if (!(await openWebLink(url))) throw new Error('not a web link');
    } catch {
      toast.show({ message: t('product.openFailed'), tone: 'error' });
    }
  };

  return (
    <Button
      label={label ?? t('product.buyAt', { store: storeName })}
      icon="external-link"
      variant={variant}
      loading={outbound.isPending}
      fullWidth
      testID={testID}
      accessibilityHint={t('product.buyHint')}
      onPress={() =>
        outbound.mutate(
          { product, context },
          {
            onSuccess: (res) =>
              confirmAction({
                title: t('product.outboundTitle', { store: storeName }),
                message: [res.disclosure, t('product.outboundBody')].filter(Boolean).join('\n\n'),
                confirmLabel: t('product.outboundContinue'),
                onConfirm: () => void open(res.url),
              }),
            onError: (e) => toast.show({ message: errorMessage(e), tone: 'error' }),
          },
        )
      }
    />
  );
}
