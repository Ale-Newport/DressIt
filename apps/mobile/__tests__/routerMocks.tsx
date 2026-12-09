/**
 * Test doubles for expo-router's native pieces, for use inside a `jest.mock('expo-router', …)`
 * factory: `...require('../routerMocks').routerComponents(() => mockRouter)`.
 *
 * The native header (Stack.Screen options, Stack.Toolbar, Stack.SearchBar) renders nothing in Jest.
 * `Link` renders its trigger and navigates with the mock router on press; its context menu and
 * preview render nothing (their actions are also exposed as accessibility actions, tested there).
 */
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';

type Router = { push: (href: unknown) => void };

const Null = () => null;

export function routerComponents(getRouter: () => Router) {
  const Toolbar = Object.assign(() => null, {
    Button: Null,
    Menu: Null,
    MenuAction: Null,
    View: Null,
    Spacer: Null,
    SearchBarSlot: Null,
    Label: Null,
    Icon: Null,
    Badge: Null,
  });
  const Stack = Object.assign(() => null, { Screen: Null, Toolbar, SearchBar: Null, Header: Null });

  const Trigger = ({ children }: { children?: ReactNode }) => <>{children}</>;
  function Link({ href, children }: { href: unknown; asChild?: boolean; children?: ReactNode }) {
    const parts = Children.toArray(children).filter(isValidElement) as ReactElement<{ children?: ReactNode }>[];
    const trigger = parts.find((c) => c.type === Trigger);
    const target = (trigger ? trigger.props.children : parts.find((c) => c.type !== LinkMenu && c.type !== LinkPreview)) as ReactElement<{ onPress?: (e: unknown) => void }> | undefined;
    if (!target || !isValidElement(target)) return null;
    return cloneElement(target, {
      onPress: (e: unknown) => {
        target.props.onPress?.(e);
        getRouter().push(href);
      },
    });
  }
  const LinkMenu = Null;
  const LinkPreview = Null;
  Object.assign(Link, { Trigger, Menu: LinkMenu, MenuAction: Null, Preview: LinkPreview, AppleZoom: Trigger });

  return { Stack, Link };
}
