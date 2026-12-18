import AsyncStorage from '@react-native-async-storage/async-storage';
import { Button, Host, Menu } from '@expo/ui/swift-ui';
import { useEffect, useState } from 'react';
import { Platform, ScrollView } from 'react-native';
import { Chip } from '@/components/ui';
import { space, useTheme } from '@/theme';
import { useMe } from '@/api/hooks';

type Memory = { saved: string[]; recent: string[] };
const empty: Memory = { saved: [], recent: [] };

export function useSearchMemory() {
  const id = useMe().data?.id;
  const key = id ? 'dressit.search.v1.' + id : null;
  const [data, setData] = useState(empty);
  useEffect(() => {
    let live = true;
    setData(empty);
    if (key)
      void AsyncStorage.getItem(key)
        .then((s) => {
          if (live && s) setData(JSON.parse(s));
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [key]);
  function update(next: Memory) {
    setData(next);
    if (key) void AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => {});
  }
  function record(raw: string, save = false) {
    const q = raw.trim();
    if (!q) return;
    const recent = [q, ...data.recent.filter((v) => v !== q)].slice(0, 10);
    const saved = !save ? data.saved : data.saved.includes(q) ? data.saved.filter((v) => v !== q) : [q, ...data.saved].slice(0, 24);
    update({ recent, saved });
  }
  return { ...data, record, clear: () => update({ ...data, recent: [] }) };
}

export function SearchMemory({ memory, select }: { memory: ReturnType<typeof useSearchMemory>; select: (q: string) => void }) {
  const { scheme } = useTheme();
  const values = [...new Set([...memory.saved, ...memory.recent])];
  if (!values.length) return null;
  if (Platform.OS === 'ios')
    return (
      <Host matchContents colorScheme={scheme}>
        <Menu label="Tus búsquedas" systemImage="clock">
          {values.map((q) => (
            <Button key={q} label={q} systemImage={memory.saved.includes(q) ? 'bookmark.fill' : 'clock'} onPress={() => select(q)} />
          ))}
          <Button label="Borrar recientes" role="destructive" onPress={memory.clear} />
        </Menu>
      </Host>
    );
  return (
    <ScrollView horizontal contentContainerStyle={{ gap: space.xs }}>
      {values.map((q) => (
        <Chip key={q} label={q} onPress={() => select(q)} />
      ))}
      <Chip label="Borrar recientes" onPress={memory.clear} />
    </ScrollView>
  );
}
