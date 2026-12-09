import { openWebLink } from '@/lib/urls';

describe('openWebLink', () => {
  it('opens http(s) pages and refuses other schemes', async () => {
    const open = jest.fn(async () => true);
    await expect(openWebLink('https://shop.example/p/1', open)).resolves.toBe(true);
    await expect(openWebLink('http://shop.example/p/1', open)).resolves.toBe(true);
    for (const bad of ['tel:+34600000000', 'sms:600000000', 'instagram://user?username=x', 'file:///etc/passwd', 'javascript:alert(1)', 'mailto:a@b.c', '', null]) {
      await expect(openWebLink(bad, open)).resolves.toBe(false);
    }
    expect(open.mock.calls).toEqual([['https://shop.example/p/1'], ['http://shop.example/p/1']]);
  });
});
