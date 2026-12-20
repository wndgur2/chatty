import {
  assertPublicHttpsUrl,
  buildUrl,
  ConnectorRequestError,
  createConnectorHttp,
  isPrivateAddress,
  normalizeHostUnder,
} from '../http/connector-http';

function fakeFetch(status: number, body: string) {
  return jest.fn().mockResolvedValue(
    new Response(body, {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

describe('buildUrl', () => {
  it('skips empty values and repeats array values', () => {
    expect(
      buildUrl('https://api.example.com/x', {
        q: 'a b',
        empty: '',
        none: undefined,
        'statuses[]': ['triggered', 'acknowledged'],
      }),
    ).toBe(
      'https://api.example.com/x?q=a+b&statuses%5B%5D=triggered&statuses%5B%5D=acknowledged',
    );
  });
});

describe('createConnectorHttp', () => {
  it('sends JSON with a user agent and parses the response', async () => {
    const fetchImpl = fakeFetch(200, '{"ok":true}');
    const http = createConnectorHttp(fetchImpl);

    const res = await http.request('https://api.example.com/items', {
      method: 'POST',
      json: { a: 1 },
      headers: { Authorization: 'Bearer t' },
    });

    expect(res).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.com/items');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"a":1}');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer t',
      'Content-Type': 'application/json',
    });
    expect((init.headers as Record<string, string>)['User-Agent']).toContain(
      'Chatty',
    );
    expect(init.redirect).toBe('follow');
  });

  it('encodes forms and basic auth, and can refuse redirects', async () => {
    const fetchImpl = fakeFetch(200, '');
    const http = createConnectorHttp(fetchImpl);

    await http.request('https://api.example.com/f', {
      method: 'POST',
      form: { To: '+1', Body: 'hi there' },
      basicAuth: ['user', 'pass'],
      followRedirects: false,
    });

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe('To=%2B1&Body=hi+there');
    expect(init.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from('user:pass').toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    expect(init.redirect).toBe('error');
  });

  it('turns error responses into short errors without the query string', async () => {
    const http = createConnectorHttp(
      fakeFetch(401, '{"message":"Bad credentials"}'),
    );

    await expect(
      http.request('https://api.example.com/x', {
        query: { key: 'secret-key' },
      }),
    ).rejects.toThrow(
      new ConnectorRequestError(
        'api.example.com responded 401: {"message":"Bad credentials"}',
      ),
    );
  });

  it('reports network failures by host only', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('ECONNRESET'));
    const http = createConnectorHttp(fetchImpl);

    await expect(
      http.request('https://api.telegram.org/bot123:SECRET/sendMessage'),
    ).rejects.toThrow('Request to api.telegram.org failed: ECONNRESET');
  });
});

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.0.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
  ])('treats %s as private', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])(
    'treats %s as public',
    (ip) => {
      expect(isPrivateAddress(ip)).toBe(false);
    },
  );
});

describe('assertPublicHttpsUrl', () => {
  const resolvePublic = jest
    .fn()
    .mockResolvedValue([{ address: '93.184.216.34' }]);

  it('accepts https URLs that resolve to public addresses', async () => {
    const url = await assertPublicHttpsUrl(
      'https://hooks.zapier.com/x',
      resolvePublic,
    );
    expect(url.host).toBe('hooks.zapier.com');
  });

  it.each([
    ['http://hooks.zapier.com/x', 'Only https'],
    ['https://user:pw@hooks.zapier.com', 'credentials'],
    ['https://localhost/x', 'Private'],
    ['https://127.0.0.1/x', 'Private'],
    ['https://[::1]/x', 'Private'],
    ['not a url', 'Invalid URL'],
  ])('rejects %s', async (raw, message) => {
    await expect(assertPublicHttpsUrl(raw, resolvePublic)).rejects.toThrow(
      message,
    );
  });

  it('rejects hosts that resolve to a private address', async () => {
    const resolvePrivate = jest
      .fn()
      .mockResolvedValue([
        { address: '93.184.216.34' },
        { address: '10.0.0.5' },
      ]);
    await expect(
      assertPublicHttpsUrl('https://internal.example.com', resolvePrivate),
    ).rejects.toThrow('Private hosts are not allowed.');
  });
});

describe('normalizeHostUnder', () => {
  it.each([
    ['acme', 'acme.atlassian.net'],
    ['https://Acme.atlassian.net/jira', 'acme.atlassian.net'],
    ['acme.atlassian.net', 'acme.atlassian.net'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizeHostUnder(input, '.atlassian.net', 'site')).toBe(expected);
  });

  it.each(['evil.com/', 'a.b', 'acme.atlassian.net.evil.com', '-bad'])(
    'rejects %s',
    (input) => {
      expect(() => normalizeHostUnder(input, '.atlassian.net', 'site')).toThrow(
        'Invalid site',
      );
    },
  );
});
