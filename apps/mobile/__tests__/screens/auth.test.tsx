/** Welcome, login and register in the editorial style: actions, validation and test IDs used by e2e. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ToastProvider } from '@/components/ui';
import { ThemeProvider } from '@/theme';

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true, setParams: jest.fn(), dismiss: jest.fn() };

jest.mock('expo-router', () => ({
  ...require('../routerMocks').routerComponents(() => mockRouter),
  useRouter: () => mockRouter,
  router: mockRouter,
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

let calls: Array<{ path: string; body: unknown }>;

beforeEach(() => {
  jest.clearAllMocks();
  calls = [];
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    calls.push({ path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ error: { code: 'email_taken', message: 'Ya existe una cuenta con ese correo.' } }), {
      status: 409,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
});

async function renderScreen(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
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

describe('welcome', () => {
  it('shows the wordmark, the headline and both entry points', async () => {
    const Welcome = require('@/app/(auth)/welcome').default;
    await renderScreen(<Welcome />);
    expect(screen.getByTestId('welcome-screen')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'DressIt' })).toBeOnTheScreen();
    expect(screen.getByText('Vístete con lo que ya tienes.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('welcome-register'));
    expect(mockRouter.push).toHaveBeenCalledWith('/register');
    await fireEvent.press(screen.getByTestId('welcome-login'));
    expect(mockRouter.push).toHaveBeenCalledWith('/login');
  });
});

describe('login', () => {
  it('asks for e-mail and password before calling the API', async () => {
    const Login = require('@/app/(auth)/login').default;
    await renderScreen(<Login />);
    await fireEvent.press(screen.getByTestId('login-submit'));
    expect(screen.getByTestId('login-error')).toHaveTextContent('Introduce tu correo y tu contraseña.');
    expect(calls).toEqual([]);
  });

  it('goes back and switches to register', async () => {
    const Login = require('@/app/(auth)/login').default;
    await renderScreen(<Login />);
    await fireEvent.press(screen.getByTestId('auth-back'));
    expect(mockRouter.back).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('login-to-register'));
    expect(mockRouter.replace).toHaveBeenCalledWith('/register');
  });
});

describe('register', () => {
  it('validates every field and the terms', async () => {
    const Register = require('@/app/(auth)/register').default;
    await renderScreen(<Register />);
    await fireEvent.press(screen.getByTestId('register-submit'));
    expect(screen.getByText('Escribe un nombre.')).toBeOnTheScreen();
    expect(screen.getByText('Escribe un correo válido.')).toBeOnTheScreen();
    expect(screen.getByText('La contraseña debe tener al menos 10 caracteres.')).toBeOnTheScreen();
    expect(screen.getByText('Necesitas aceptar las condiciones y la política de privacidad.')).toBeOnTheScreen();
    expect(calls).toEqual([]);
  });

  it('sends the account and shows the server error', async () => {
    const Register = require('@/app/(auth)/register').default;
    await renderScreen(<Register />);
    await fireEvent.changeText(screen.getByTestId('register-name'), 'Lucía');
    await fireEvent.changeText(screen.getByTestId('register-email'), 'Lucia@Example.test ');
    await fireEvent.changeText(screen.getByTestId('register-password'), 'una-clave-larga');
    await fireEvent.press(screen.getByTestId('register-terms'));
    expect(screen.getByTestId('register-terms')).toBeChecked();
    await fireEvent.press(screen.getByTestId('register-submit'));
    await waitFor(() => expect(screen.getByTestId('register-error')).toHaveTextContent('Ya existe una cuenta con ese correo.'));
    expect(calls[0]).toEqual({
      path: '/v1/auth/register',
      body: { displayName: 'Lucía', email: 'lucia@example.test', password: 'una-clave-larga', acceptTerms: true },
    });
  });
});
