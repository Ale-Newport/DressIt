import { Platform, StyleSheet, Switch, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Icon, type IconName, Text } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import { AI_CONSENTS, type AiChoice, type AiConsentKind, normalizeAiChoice } from './aiConsents';

const ICONS: Record<AiConsentKind, IconName> = {
  photo_processing: 'camera',
  ai_image_generation: 'image',
  avatar: 'user',
  visual_search_external: 'globe',
};

export interface AiConsentStepProps {
  choice: AiChoice;
  onChange: (choice: AiChoice) => void;
}

/**
 * Body of the AI step: what runs on the phone (nothing to authorise) and, as toggles, what is sent
 * to servers. The yes/no buttons live in the onboarding footer.
 */
export function AiConsentStep({ choice, onChange }: AiConsentStepProps) {
  const { t } = useTranslation('onboarding');
  const { colors } = useTheme();
  const c = normalizeAiChoice(choice);

  return (
    <View style={{ gap: space.xl }}>
      {Platform.OS === 'ios' ? (
        <View style={[styles.card, { backgroundColor: colors.surfaceAlt }]} testID="ai-on-device">
          <View style={styles.cardHead}>
            <Icon name="smartphone" size={18} color={colors.ink} />
            <Text variant="subheading">{t('steps.ai.onDevice')}</Text>
          </View>
          <Text variant="small" tone="muted">
            {t('steps.ai.onDeviceBody')}
          </Text>
          {(t('steps.ai.onDeviceItems', { returnObjects: true }) as string[]).map((item) => (
            <View key={item} style={styles.bullet}>
              <Icon name="check" size={14} color={colors.success} />
              <Text variant="small" style={{ flex: 1 }}>
                {item}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <View style={styles.cardHead}>
          <Icon name="server" size={18} color={colors.ink} />
          <Text variant="subheading">{t('steps.ai.server')}</Text>
        </View>
        {AI_CONSENTS.map((kind) => {
          const disabled = kind === 'avatar' && !c.ai_image_generation;
          return (
            <View key={kind} style={[styles.row, { borderColor: colors.line, opacity: disabled ? 0.5 : 1 }]}>
              <View style={[styles.icon, { backgroundColor: c[kind] ? colors.glow : colors.surfaceAlt }]}>
                <Icon name={ICONS[kind]} size={18} color={colors.ink} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong">{t(`steps.ai.kinds.${kind}.title`)}</Text>
                <Text variant="small" tone="muted">
                  {t(`steps.ai.kinds.${kind}.body`)}
                </Text>
              </View>
              <Switch
                value={c[kind]}
                disabled={disabled}
                onValueChange={(v) => onChange(normalizeAiChoice({ ...c, [kind]: v }))}
                trackColor={{ true: colors.ink, false: colors.lineStrong }}
                thumbColor={Platform.OS === 'android' ? colors.surface : undefined}
                accessibilityLabel={t(`steps.ai.kinds.${kind}.title`)}
                testID={`ai-consent-${kind}`}
              />
            </View>
          );
        })}
      </View>

      <View style={{ gap: space.sm }}>
        <Text variant="small" tone="muted">
          {t('steps.ai.recommendations')}
        </Text>
        <View style={styles.bullet}>
          <Icon name="shield" size={14} color={colors.inkMuted} />
          <Text variant="small" tone="muted" style={{ flex: 1 }}>
            {t('steps.ai.revocable')}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  bullet: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
