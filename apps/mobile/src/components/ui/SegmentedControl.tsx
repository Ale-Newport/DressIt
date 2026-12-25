import { Host, Picker, Text as SwiftText } from '@expo/ui/swift-ui';
import { accessibilityIdentifier, accessibilityLabel as a11yLabel, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { radius, space, useTheme } from '@/theme';

import { Text } from './Text';

export interface Segment<T extends string> {
  id: T;
  label: string;
  testID?: string;
}

export interface SegmentedControlProps<T extends string> {
  segments: ReadonlyArray<Segment<T>>;
  value: T;
  onChange: (v: T) => void;
  style?: ViewStyle;
  accessibilityLabel?: string;
}

/**
 * The system segmented control: SwiftUI `Picker` with the segmented style on iOS (Liquid Glass,
 * Dynamic Type, VoiceOver "1 of 2" for free); underlined tabs elsewhere.
 */
export function SegmentedControl<T extends string>(props: SegmentedControlProps<T>) {
  return Platform.OS === 'ios' ? <NativeSegmentedControl {...props} /> : <TabsSegmentedControl {...props} />;
}

function NativeSegmentedControl<T extends string>({ segments, value, onChange, style, accessibilityLabel }: SegmentedControlProps<T>) {
  const { scheme } = useTheme();
  return (
    <Host matchContents={{ vertical: true }} colorScheme={scheme} style={[styles.host, style]}>
      <Picker<string>
        selection={value}
        onSelectionChange={(v) => {
          if (typeof v === 'string' && v !== value) onChange(v as T);
        }}
        modifiers={[pickerStyle('segmented'), ...(accessibilityLabel ? [a11yLabel(accessibilityLabel)] : [])]}
      >
        {segments.map((s) => (
          <SwiftText key={s.id} modifiers={[tag(s.id), ...(s.testID ? [accessibilityIdentifier(s.testID)] : [])]}>
            {s.label}
          </SwiftText>
        ))}
      </Picker>
    </Host>
  );
}

/** Underlined editorial tabs (role tablist): the Android fallback. */
function TabsSegmentedControl<T extends string>({ segments, value, onChange, style, accessibilityLabel }: SegmentedControlProps<T>) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, { borderBottomColor: colors.line }, style]} accessibilityRole="tablist" accessibilityLabel={accessibilityLabel}>
      {segments.map((s) => {
        const active = s.id === value;
        return (
          <Pressable
            key={s.id}
            testID={s.testID}
            onPress={() => onChange(s.id)}
            accessibilityRole="tab"
            accessibilityLabel={s.label}
            accessibilityState={{ selected: active }}
            style={[styles.tab, { borderBottomColor: active ? colors.ink : 'transparent' }]}
          >
            <Text variant={active ? 'smallStrong' : 'small'} tone={active ? 'default' : 'muted'} numberOfLines={1}>
              {s.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { alignSelf: 'stretch', minHeight: 32 },
  row: { flexDirection: 'row', flexWrap: 'wrap', borderBottomWidth: StyleSheet.hairlineWidth, gap: space.lg },
  tab: { minHeight: 44, justifyContent: 'center', borderBottomWidth: 2, marginBottom: -StyleSheet.hairlineWidth, paddingHorizontal: 2, borderRadius: radius.xs },
});
