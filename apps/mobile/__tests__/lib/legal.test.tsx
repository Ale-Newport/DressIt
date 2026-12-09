import { fireEvent, render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';

import { LegalLinks } from '@/components/legal/LegalLinks';
import { legalUrl } from '@/lib/legal';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));

describe('legal links', () => {
  it('builds https links to the website, and none without a site or over http', () => {
    expect(legalUrl('privacy', 'https://dressit.example')).toBe('https://dressit.example/privacy/');
    expect(legalUrl('terms', 'https://dressit.example')).toBe('https://dressit.example/terms/');
    expect(legalUrl('privacy', null)).toBeNull();
    expect(legalUrl('privacy', 'http://dressit.example')).toBeNull();
  });

  it('opens the policy in the in-app browser when the build knows the site', async () => {
    process.env.EXPO_PUBLIC_SITE_URL = 'https://dressit.example/';
    await render(<LegalLinks />);
    delete process.env.EXPO_PUBLIC_SITE_URL;
    fireEvent.press(screen.getByTestId('legal-privacy'));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://dressit.example/privacy/');
    expect(screen.getByTestId('legal-terms')).toBeTruthy();
  });
});

it('shows no link when the build does not know the site', async () => {
  delete process.env.EXPO_PUBLIC_SITE_URL;
  await render(<LegalLinks />);
  expect(screen.queryByTestId('legal-privacy')).toBeNull();
});
