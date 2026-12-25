import type { Fit, PreferencesDto, Priority } from '@dressit/shared';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { GarmentSilhouette, Icon, type IconName, Text } from '@/components/ui';
import { levelsToWeights, type PrefsDraft, usePriorityLevels, weightsToLevels } from '@/components/profile/PreferenceSections';
import { options } from '@/lib/vocab';
import { motion, radius, space, useTheme } from '@/theme';

import { PopPressable } from './Pop';
import { SizeRuler } from './SizeRuler';
import { clampRange, StepSlider } from './StepSlider';
import { StepScale } from './StepScale';

export interface StepProps {
  value: PrefsDraft;
  onChange: (patch: PrefsDraft) => void;
}

// ---------------------------------------------------------------------------
// Fit
// ---------------------------------------------------------------------------

const FIT_WIDTH: Record<Fit, number> = { ajustado: 0.78, regular: 0.92, holgado: 1.06, oversize: 1.2 };

function Widening({ fit, subcategory, height }: { fit: Fit | undefined; subcategory: string; height: number }) {
  const { colors, reduceMotion } = useTheme();
  const target = fit ? FIT_WIDTH[fit] : 0.92;
  const sx = useSharedValue(target);
  useEffect(() => {
    sx.value = reduceMotion ? target : withSpring(target, motion.springSoft);
  }, [target, reduceMotion, sx]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: sx.value }] }));
  return (
    <Animated.View style={[{ width: 120, height }, style]}>
      <GarmentSilhouette subcategory={subcategory} color={fit ? colors.glow : colors.surfaceAlt} />
    </Animated.View>
  );
}

export function FitStep({ value, onChange }: StepProps) {
  const { t } = useTranslation('onboarding');
  const fit = value.fitPreferences ?? {};
  return (
    <View style={{ gap: space.xl }}>
      <View style={styles.figure} accessible={false} importantForAccessibility="no-hide-descendants">
        <Widening fit={fit.top} subcategory="camiseta" height={104} />
        <View style={{ marginTop: -16 }}>
          <Widening fit={fit.bottom} subcategory="pantalon" height={116} />
        </View>
      </View>
      <View style={{ gap: space.sm }}>
        <Text variant="subheading">{t('steps.fit.top')}</Text>
        <StepScale
          options={options.fits}
          value={fit.top ?? null}
          onChange={(v) => onChange({ fitPreferences: { ...fit, top: v } })}
          accessibilityLabel={t('steps.fit.top')}
          testIDPrefix="pref-fit-top"
        />
      </View>
      <View style={{ gap: space.sm }}>
        <Text variant="subheading">{t('steps.fit.bottom')}</Text>
        <StepScale
          options={options.fits}
          value={fit.bottom ?? null}
          onChange={(v) => onChange({ fitPreferences: { ...fit, bottom: v } })}
          accessibilityLabel={t('steps.fit.bottom')}
          testIDPrefix="pref-fit-bottom"
        />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------

const range = (from: number, to: number, step = 1) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => String(from + i * step));

export const SIZE_OPTIONS: Record<keyof PreferencesDto['sizes'], readonly string[]> = {
  top: ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'],
  bottom: range(32, 54, 2),
  shoes: range(34, 48),
  dress: range(32, 50, 2),
};

const SIZE_KEYS = ['top', 'bottom', 'shoes', 'dress'] as const;

export function SizesStep({ value, onChange }: StepProps) {
  const { t } = useTranslation('onboarding');
  const sizes = value.sizes ?? {};
  return (
    <View style={{ gap: space.xl }}>
      {SIZE_KEYS.map((k) => (
        <SizeRuler
          key={k}
          label={t(`steps.sizes.${k}`)}
          emptyLabel={t('steps.sizes.empty')}
          options={SIZE_OPTIONS[k]}
          value={sizes[k]}
          onChange={(v) => onChange({ sizes: { ...sizes, [k]: v } })}
          testID={`size-${k}`}
        />
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------

export const BUDGET_STOPS = [0, 10, 20, 30, 40, 50, 60, 80, 100, 125, 150, 200, 250, 300, 400, 500] as const;
const LAST = BUDGET_STOPS.length - 1;

function nearestStop(eur: number): number {
  let best = 0;
  BUDGET_STOPS.forEach((s, i) => {
    if (Math.abs(s - eur) < Math.abs(BUDGET_STOPS[best]! - eur)) best = i;
  });
  return best;
}

/** Budget (euros, null = open) → slider indexes. Unset ends sit at the extremes. */
export function budgetToRange(b: PrefsDraft['budget']): [number, number] {
  const lo = b?.minEur == null ? 0 : nearestStop(b.minEur);
  const hi = b?.maxEur == null ? LAST : nearestStop(b.maxEur);
  return clampRange([lo, hi], BUDGET_STOPS.length);
}

/** Slider indexes → budget. The first stop means "no minimum", the last "no limit". */
export function rangeToBudget([lo, hi]: [number, number]): PreferencesDto['budget'] {
  return { minEur: lo <= 0 ? null : BUDGET_STOPS[lo]!, maxEur: hi >= LAST ? null : BUDGET_STOPS[hi]! };
}

function BudgetLabel({ range: [lo, hi] }: { range: [number, number] }) {
  const { t } = useTranslation('onboarding');
  const b = rangeToBudget([lo, hi]);
  const text =
    b.minEur == null && b.maxEur == null
      ? t('steps.budget.any')
      : b.minEur == null
        ? t('steps.budget.upTo', { max: b.maxEur })
        : b.maxEur == null
          ? t('steps.budget.from', { min: b.minEur })
          : t('steps.budget.between', { min: b.minEur, max: b.maxEur });
  return (
    <Text variant="display" testID="budget-label" accessibilityLiveRegion="polite">
      {text}
    </Text>
  );
}

function ToggleCard({ icon, label, value, onChange, testID }: { icon: IconName; label: string; value: boolean; onChange: (v: boolean) => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <PopPressable
      selected={value}
      onPress={() => onChange(!value)}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      testID={testID}
      style={[styles.toggle, { backgroundColor: value ? colors.ink : colors.surfaceAlt }]}
    >
      <Icon name={icon} size={20} color={value ? colors.inkInverse : colors.ink} />
      <Text variant="smallStrong" color={value ? colors.inkInverse : colors.ink} style={{ flex: 1 }}>
        {label}
      </Text>
      <Icon name={value ? 'check-circle' : 'circle'} size={18} color={value ? colors.inkInverse : colors.inkSubtle} />
    </PopPressable>
  );
}

export function BudgetStep({ value, onChange }: StepProps) {
  const { t } = useTranslation('onboarding');
  const committed = budgetToRange(value.budget);
  const [live, setLive] = useState<[number, number] | null>(null);
  const sus = value.sustainability ?? { secondHand: false, prioritizeSustainable: false };
  const fmt = (i: number) => (i <= 0 ? t('steps.budget.noMin') : i >= LAST ? t('steps.budget.noMax') : `${BUDGET_STOPS[i]} €`);
  return (
    <View style={{ gap: space.xl }}>
      <BudgetLabel range={live ?? committed} />
      <StepSlider
        count={BUDGET_STOPS.length}
        value={committed}
        onLive={setLive}
        onChange={(r) => {
          setLive(null);
          onChange({ budget: rangeToBudget(r) });
        }}
        format={fmt}
        accessibilityLabel={[t('steps.budget.minLabel'), t('steps.budget.maxLabel')]}
        testID="budget-slider"
      />
      <View style={styles.scaleEnds}>
        <Text variant="caption" tone="subtle">
          0 €
        </Text>
        <Text variant="caption" tone="subtle">
          500 €+
        </Text>
      </View>
      <View style={{ gap: space.sm }}>
        <Text variant="subheading">{t('steps.budget.sustainability')}</Text>
        <ToggleCard
          icon="refresh-cw"
          label={t('steps.budget.secondHand')}
          value={sus.secondHand}
          onChange={(v) => onChange({ sustainability: { ...sus, secondHand: v } })}
          testID="pref-second-hand"
        />
        <ToggleCard
          icon="feather"
          label={t('steps.budget.sustainable')}
          value={sus.prioritizeSustainable}
          onChange={(v) => onChange({ sustainability: { ...sus, prioritizeSustainable: v } })}
          testID="pref-sustainable"
        />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Comfort: temperature sensitivity + priorities
// ---------------------------------------------------------------------------

const PRIORITIES: Priority[] = ['comfort', 'elegance', 'practicality'];
const TEMP_KEYS = ['m2', 'm1', 'z', 'p1', 'p2'] as const;

/** Importance levels shown for the stored weights; the default (all equal) shows the middle level. */
export function displayLevels(weights: PrefsDraft['priorities']): Record<Priority, number> {
  const levels = weightsToLevels(weights);
  const equal = PRIORITIES.every((p) => levels[p] === levels.comfort);
  return equal ? { comfort: 2, elegance: 2, practicality: 2 } : levels;
}

export function ComfortStep({ value, onChange }: StepProps) {
  const { t } = useTranslation('onboarding');
  const { t: tp } = useTranslation('profile');
  const { colors } = useTheme();
  const temp = Math.max(-2, Math.min(2, Math.round(value.temperatureSensitivity ?? 0)));
  const [liveTemp, setLiveTemp] = useState<number | null>(null);
  const shownTemp = liveTemp ?? temp + 2;
  const { levels, setTapped } = usePriorityLevels(value.priorities, displayLevels);
  const levelLabels = t('steps.comfort.levels', { returnObjects: true }) as string[];
  const tempLabel = (i: number) => tp(`preferences.temperatureLevels.${TEMP_KEYS[i] ?? 'z'}`);

  return (
    <View style={{ gap: space.xxl }}>
      <View style={{ gap: space.md }}>
        <Text variant="subheading">{t('steps.comfort.temperature')}</Text>
        <Text variant="heading" testID="temperature-label" accessibilityLiveRegion="polite">
          {tempLabel(shownTemp)}
        </Text>
        <View style={styles.tempRow}>
          <Icon name="sun" size={20} color={colors.inkMuted} />
          <View style={{ flex: 1 }}>
            <StepSlider
              count={5}
              value={temp + 2}
              onLive={setLiveTemp}
              onChange={(i) => {
                setLiveTemp(null);
                onChange({ temperatureSensitivity: i - 2 });
              }}
              format={tempLabel}
              accessibilityLabel={tp('preferences.temperature')}
              testID="temperature-slider"
            />
          </View>
          <Icon name="cloud-snow" size={20} color={colors.inkMuted} />
        </View>
      </View>
      <View style={{ gap: space.lg }}>
        <Text variant="subheading">{t('steps.comfort.priorities')}</Text>
        {PRIORITIES.map((p) => (
          <View key={p} style={{ gap: space.xs + 2 }}>
            <Text variant="smallStrong">{tp(`preferences.priority.${p}`)}</Text>
            <StepScale
              size="sm"
              options={levelLabels.map((label, i) => ({ id: String(i + 1), label }))}
              value={String(levels[p])}
              onChange={(v) => {
                const next = { ...levels, [p]: Number(v) };
                setTapped(next);
                onChange({ priorities: levelsToWeights(next) });
              }}
              accessibilityLabel={tp(`preferences.priority.${p}`)}
              testIDPrefix={`pref-priority-${p}`}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  figure: { height: 210, alignItems: 'center', justifyContent: 'center' },
  scaleEnds: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -space.md },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md },
  tempRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
