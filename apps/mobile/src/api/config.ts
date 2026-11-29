import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const DEFAULT_PORT = 3000;

/**
 * Resolves the API base URL.
 *
 * 1. `EXPO_PUBLIC_API_URL` always wins (e.g. `http://192.168.1.20:3000`).
 * 2. Physical device in development: the Mac's LAN IP taken from the Metro
 *    host (`hostUri`), port 3000 — the API must listen on 0.0.0.0.
 * 3. iOS Simulator: `http://localhost:3000`.
 * 4. Android emulator: `http://10.0.2.2:3000` (host loopback alias).
 */
export function resolveApiBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv && fromEnv.trim()) return stripTrailingSlash(fromEnv.trim());

  const hostUri: string | undefined =
    Constants.expoConfig?.hostUri ?? (Constants as unknown as { expoGoConfig?: { debuggerHost?: string } }).expoGoConfig?.debuggerHost;
  const metroHost = hostUri?.split(':')[0];
  if (Device.isDevice && metroHost && !isLoopback(metroHost)) {
    return `http://${metroHost}:${DEFAULT_PORT}`;
  }
  if (Platform.OS === 'android') return `http://10.0.2.2:${DEFAULT_PORT}`;
  return `http://localhost:${DEFAULT_PORT}`;
}

/**
 * Test builds (TestFlight) set `EXPO_PUBLIC_SERVER_SWITCH=1`: the welcome screen then lets the tester
 * point the app at another API URL without a new build, e.g. when the Cloudflare quick tunnel of the
 * hosting Mac gets a new address (docs/testflight.md). The choice is kept in the keychain.
 */
export const SERVER_SWITCH = process.env.EXPO_PUBLIC_SERVER_SWITCH === '1';
const OVERRIDE_KEY = 'dressit.apiUrl.v1';
let override: string | null | undefined;

/** The API URL the tester chose, or null to use the built-in one. */
export function apiUrlOverride(): string | null {
  if (!SERVER_SWITCH) return null;
  if (override === undefined) {
    try {
      override = SecureStore.getItem(OVERRIDE_KEY);
    } catch {
      override = null;
    }
  }
  return override;
}

const SOURCE_KEY = 'dressit.apiUrl.source.v1';
let source: 'manual' | 'discovery' | null | undefined;

/**
 * `manual`: typed by the tester (kept until it stops answering); `discovery`: found by the app
 * (rediscoverServer), replaced whenever the discovery file names another address.
 */
export async function setApiUrlOverride(url: string | null, by: 'manual' | 'discovery' = 'manual'): Promise<void> {
  if (url) {
    await SecureStore.setItemAsync(OVERRIDE_KEY, url);
    await SecureStore.setItemAsync(SOURCE_KEY, by);
  } else {
    await SecureStore.deleteItemAsync(OVERRIDE_KEY);
    await SecureStore.deleteItemAsync(SOURCE_KEY);
  }
  override = url;
  source = url ? by : null;
}

/** The tester typed the server address (Bienvenida → Servidor). */
export function serverChosenByHand(): boolean {
  if (!SERVER_SWITCH || !apiUrlOverride()) return false;
  if (source === undefined) {
    try {
      source = SecureStore.getItem(SOURCE_KEY) as 'manual' | 'discovery' | null;
    } catch {
      source = null;
    }
  }
  // Older test builds stored only the address, always typed by hand.
  return source !== 'discovery';
}

/**
 * A typed server address as an API base URL: `https://` is added when missing; plain HTTP only for
 * loopback hosts (App Transport Security blocks it elsewhere). Null when it is not a URL.
 */
export function normalizeApiUrl(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`;
  const m = /^(https?):\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(:\d{1,5})?(\/[^\s?#]*)?$/i.exec(s);
  if (!m) return null;
  const [, scheme, host, port = '', path = ''] = m;
  if (scheme!.toLowerCase() === 'http' && !isLoopback(host!.replace(/^\[|\]$/g, ''))) return null;
  return stripTrailingSlash(`${scheme!.toLowerCase()}://${host!.toLowerCase()}${port}${path}`);
}

/** Asks `<url>/health` whether a DressIt API answers there. */
export async function probeServer(url: string, fetchImpl: typeof fetch = fetch, timeoutMs = 10_000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${url}/health`, { signal: controller.signal });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { status?: string } | null;
    return body?.status === 'ok';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Raw URL of a tiny JSON file, `{"apiUrl": "https://…"}`, that the hosting Mac rewrites every time its
 * public address changes (scripts/hosting/publish-discovery.sh: a secret GitHub gist). Test builds
 * read it so a new Cloudflare quick-tunnel address never needs a new build nor typing it by hand.
 */
export const DISCOVERY_URL = SERVER_SWITCH ? process.env.EXPO_PUBLIC_DISCOVERY_URL?.trim() || null : null;
const DISCOVERY_EVERY_MS = 20_000;
let discovering: Promise<string | null> | null = null;
let lastDiscovery = 0;
const serverListeners = new Set<(url: string) => void>();

/** Called with the new base URL whenever discovery moves the app to another address of the server. */
export function onServerMoved(listener: (url: string) => void): () => void {
  serverListeners.add(listener);
  return () => serverListeners.delete(listener);
}

/**
 * Reads the discovery file and, when it names another address that answers like the DressIt API,
 * switches to it (kept in the keychain like a manual choice). It is the same server behind a new
 * address, so the session stays. Single flight, at most once every 20 s; resolves to the new base URL,
 * or null when nothing changed or the file cannot be read.
 */
export function rediscoverServer(current: string, fetchImpl: typeof fetch = fetch, now = Date.now(), opts: { proactive?: boolean } = {}): Promise<string | null> {
  if (!DISCOVERY_URL) return Promise.resolve(null);
  // A server typed by hand is left alone while it answers: only a failed request looks elsewhere.
  if (opts.proactive && serverChosenByHand()) return Promise.resolve(null);
  if (discovering) return discovering;
  if (now - lastDiscovery < DISCOVERY_EVERY_MS) return Promise.resolve(null);
  lastDiscovery = now;
  discovering = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      // The raw file is cached for 5 minutes by GitHub's CDN: a unique query string skips that.
      const res = await fetchImpl(`${DISCOVERY_URL}?ts=${now}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) return null;
      const body = (await res.json().catch(() => null)) as { apiUrl?: unknown } | null;
      const url = typeof body?.apiUrl === 'string' ? normalizeApiUrl(body.apiUrl) : null;
      if (!url || !url.startsWith('https://') || url === current) return null;
      if (!(await probeServer(url, fetchImpl, 8_000))) return null;
      await setApiUrlOverride(url, 'discovery');
      for (const l of serverListeners) l(url);
      return url;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      discovering = null;
    }
  })();
  return discovering;
}

/** Test hook: forget the throttle, any lookup in flight and the cached choice. */
export function resetDiscoveryForTests(): void {
  discovering = null;
  lastDiscovery = 0;
  source = undefined;
}

/**
 * A response that means "nobody answers at this address" rather than an answer of the API: Cloudflare's
 * 530 (the quick tunnel behind this hostname is gone) or a gateway error that is not the API's JSON.
 */
export function isDeadAddress(status: number, contentType: string | null): boolean {
  if (status === 530) return true;
  return (status === 502 || status === 503 || status === 504) && !(contentType ?? '').includes('application/json');
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function stripTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

export const API_TIMEOUT_MS = 20_000;
export const UPLOAD_TIMEOUT_MS = 120_000;
