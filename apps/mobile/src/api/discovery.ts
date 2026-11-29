import { AppState } from 'react-native';

import { api } from './client';
import { DISCOVERY_URL, onServerMoved, rediscoverServer } from './config';
import { queryClient } from './queryClient';

/**
 * Test builds: look the server up at launch and whenever the app comes back to the foreground (the
 * hosting Mac may have restarted meanwhile and got a new tunnel address). Requests that find nobody at
 * the old address also look it up (client.ts). When it moves, every query is refetched so the signed
 * image links point at the new address.
 */
export function wireServerDiscovery(): void {
  if (!DISCOVERY_URL) return;
  onServerMoved(() => {
    queryClient.invalidateQueries().catch(() => {});
  });
  rediscoverServer(api.baseUrl(), fetch, Date.now(), { proactive: true }).catch(() => {});
  AppState.addEventListener('change', (state) => {
    if (state === 'active') rediscoverServer(api.baseUrl(), fetch, Date.now(), { proactive: true }).catch(() => {});
  });
}
