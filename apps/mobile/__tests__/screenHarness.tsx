/**
 * Renders a whole screen against answers recorded from the real API (api-fixtures/screens.json: a
 * fictional account, signed URLs blanked). Use it from a test that has mocked expo-router:
 *
 *   jest.mock('expo-router', () => require('../screenHarness').mockExpoRouter());
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ToastProvider } from '@/components/ui';
import { ThemeProvider } from '@/theme';

import fixtures from './api-fixtures/screens.json';

export const ids = fixtures.ids;
export const recorded = fixtures.out as unknown as Record<string, never>;
export const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), dismiss: jest.fn(), dismissTo: jest.fn(), setParams: jest.fn(), canGoBack: () => true };
let params: Record<string, string> = {};

export const mockExpoRouter = () => ({
  ...require('./routerMocks').routerComponents(() => mockRouter),
  useRouter: () => mockRouter,
  router: mockRouter,
  useLocalSearchParams: () => params,
  useNavigation: () => ({ setOptions: jest.fn(), addListener: () => () => {} }),
  useFocusEffect: (effect: () => void | (() => void)) => require('react').useEffect(effect, [effect]),
  useIsFocused: () => true,
  usePathname: () => '/',
});

type Answer = unknown | ((body: unknown, url: URL) => unknown);
/** Every request the screen made: "METHOD /path", with its body. */
export const requests: Array<{ call: string; body: unknown }> = [];
export const sent = (call: string) => requests.filter((r) => r.call === call);
let overrides: Record<string, Answer> = {};

/** An answer that is an HTTP error. */
export class Failure {
  constructor(readonly status: number, readonly code: string, readonly message: string) {}
}

const answers = new Map<string, unknown>();
for (const [key, value] of Object.entries(fixtures.out)) {
  const [method, url] = key.startsWith('POST ') ? ['POST', key.slice(5)] : ['GET', key];
  const call = `${method} ${url.split('?')[0]}`;
  if (!answers.has(call)) answers.set(call, value);
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input));
  const call = `${init?.method ?? 'GET'} ${url.pathname}`;
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  requests.push({ call, body });
  let answer = call in overrides ? overrides[call] : answers.get(call);
  if (typeof answer === 'function') answer = answer(body, url);
  if (answer === undefined) answer = new Failure(404, 'not_found', `Sin respuesta grabada: ${call}`);
  if (answer instanceof Failure) return new Response(JSON.stringify({ error: { code: answer.code, message: answer.message } }), { status: answer.status });
  return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

let client: QueryClient | undefined;
let realFetch: typeof fetch;
beforeEach(() => {
  realFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch as typeof fetch;
  requests.length = 0;
  overrides = {};
  Object.values(mockRouter).forEach((f) => 'mockClear' in f && f.mockClear());
});
afterEach(() => {
  client?.clear();
  globalThis.fetch = realFetch;
});

/** `answers` replaces recorded answers, by "METHOD /path": a value, a Failure or a function of the body. */
export async function renderScreen(ui: ReactElement, opts: { params?: Record<string, string>; answers?: Record<string, Answer> } = {}) {
  params = opts.params ?? {};
  overrides = opts.answers ?? {};
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <ThemeProvider>
        <QueryClientProvider client={client}>
          <ToastProvider>{ui}</ToastProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

/** Waits until nothing on the screen is loading. */
export const settled = () => waitFor(() => expect(client!.isFetching()).toBe(0), { timeout: 5000 });

type Node = { type: string; props: Record<string, unknown>; children: Array<Node | string>; parent: Node | null };
const isNode = (n: Node | string): n is Node => typeof n !== 'string';
const text = (n: Node | string): string => (isNode(n) ? ((n.props.accessibilityLabel ?? n.props['aria-label']) as string) || n.children.map(text).join(' ') : n);
const hidden = (n: Node) => n.props.accessibilityElementsHidden === true || n.props['aria-hidden'] === true || n.props.importantForAccessibility === 'no-hide-descendants';
const control = (n: Node) => (typeof n.props.onClick === 'function' && n.props.accessible !== false) || n.type === 'TextInput';

/**
 * What VoiceOver could not use on the rendered screen: controls without a name or a role, and controls
 * inside an element that is read as a single one (iOS never reaches them) and offers no action instead.
 */
export function voiceOverProblems(): string[] {
  const problems: string[] = [];
  const visit = (n: Node, group: Node | null) => {
    if (hidden(n)) return;
    const where = (n.props.testID as string) ?? text(n).trim().slice(0, 60);
    if (control(n)) {
      const name = n.type === 'TextInput' ? n.props.accessibilityLabel ?? n.props['aria-label'] : text(n).trim();
      if (!name) problems.push(`sin nombre: <${n.type}> ${where}`);
      if (n.type !== 'TextInput' && !(n.props.accessibilityRole ?? n.props.role)) problems.push(`sin rol: ${where}`);
      if (group && !group.props.accessibilityActions) problems.push(`inalcanzable: ${where} dentro de ${(group.props.testID as string) ?? text(group).slice(0, 40)}`);
    }
    const next = n.props.accessible === true ? n : group;
    n.children.filter(isNode).forEach((c) => visit(c, next));
  };
  visit(screen.root as unknown as Node, null);
  return [...new Set(problems)];
}
