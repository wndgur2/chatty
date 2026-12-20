import type { Request, Response } from 'express';
import { ConnectorOAuthController } from '../controllers/connector-oauth.controller';
import type {
  ConnectorOAuthService,
  OAuthResult,
} from '../services/connector-oauth.service';

type FakeRes = {
  headers: Record<string, string>;
  body: string;
  status: jest.Mock;
  set: jest.Mock;
  send: jest.Mock;
  cookie: jest.Mock;
  clearCookie: jest.Mock;
};

function fakeRes(): FakeRes {
  const res: FakeRes = {
    headers: {} as Record<string, string>,
    body: '',
    status: jest.fn(() => res),
    set: jest.fn((h: Record<string, string>) => {
      Object.assign(res.headers, h);
      return res;
    }),
    send: jest.fn((b: string) => {
      res.body = b;
      return res;
    }),
    cookie: jest.fn(() => res),
    clearCookie: jest.fn(() => res),
  };
  return res;
}

const REQ = {
  headers: { cookie: 'theme=dark; chatty_oauth_github=abc%3D' },
} as unknown as Request;

function controller(
  result: OAuthResult,
  origin = 'https://chatty.example.com',
) {
  const oauth = {
    handleCallback: jest.fn().mockResolvedValue(result),
    start: jest.fn(() => ({ url: 'https://provider/auth', binding: 'b1' })),
    secureCookies: () => true,
    openerOrigin: () => origin,
  };
  return {
    ctrl: new ConnectorOAuthController(
      oauth as unknown as ConnectorOAuthService,
    ),
    oauth,
  };
}

describe('ConnectorOAuthController', () => {
  it('answers the provider redirect with a page that notifies Chatty only', async () => {
    const { ctrl } = controller({
      ok: true,
      connectorId: 'github',
      account: 'octocat',
    });
    const res = fakeRes();

    await ctrl.callback(
      { code: 'c', state: 's' },
      REQ,
      res as unknown as Response,
    );

    expect(res.body).toContain('GitHub connected');
    expect(res.body).toContain('"https://chatty.example.com"');
    expect(res.body).toContain('source: "chatty-connector"');
    expect(res.headers['Content-Security-Policy']).toMatch(
      /script-src 'nonce-[^']+'/,
    );
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('escapes provider text in the page', async () => {
    const { ctrl } = controller({
      ok: false,
      connectorId: 'github',
      error: '<img src=x onerror=alert(1)></script>',
    });
    const res = fakeRes();

    await ctrl.callback({ state: 's' }, REQ, res as unknown as Response);

    expect(res.body).not.toContain('<img src=x');
    expect(res.body).not.toMatch(
      /<\/script>[\s\S]*<\/script>[\s\S]*<\/script>/,
    );
    expect(res.body).toContain('&lt;img');
  });

  it('ignores array query values', async () => {
    const { ctrl, oauth } = controller({ ok: false, error: 'x' });
    await ctrl.callback(
      { code: ['a', 'b'], state: 's' } as unknown as Record<string, string>,
      REQ,
      fakeRes() as unknown as Response,
    );
    expect(oauth.handleCallback).toHaveBeenCalledWith(
      { state: 's' },
      { chatty_oauth_github: 'abc=' },
    );
  });

  it('ties a started sign-in to the browser with an HttpOnly cookie', () => {
    const { ctrl } = controller({ ok: false, error: 'x' });
    const res = fakeRes();

    const out = ctrl.start(
      { kind: 'guest', guestSessionId: 'g' } as never,
      'github',
      {},
      res as unknown as Response,
    );

    expect(out).toEqual({ url: 'https://provider/auth' });
    expect(res.cookie).toHaveBeenCalledWith(
      'chatty_oauth_github',
      'b1',
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/api/connectors/oauth',
      }),
    );
  });

  it('clears the cookie once the callback finishes', async () => {
    const { ctrl } = controller({
      ok: true,
      connectorId: 'github',
      account: 'a',
    });
    const res = fakeRes();
    await ctrl.callback({ state: 's' }, REQ, res as unknown as Response);
    expect(res.clearCookie).toHaveBeenCalledWith('chatty_oauth_github', {
      path: '/api/connectors/oauth',
    });
  });
});
