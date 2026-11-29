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

export async function setApiUrlOverride(url: string | null): Promise<void> {
  if (url) await SecureStore.setItemAsync(OVERRIDE_KEY, url);
  else await SecureStore.deleteItemAsync(OVERRIDE_KEY);
  override = url;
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

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function stripTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

export const API_TIMEOUT_MS = 20_000;
export const UPLOAD_TIMEOUT_MS = 120_000;
