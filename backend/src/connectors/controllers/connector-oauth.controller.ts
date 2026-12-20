import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Public } from '../../auth/decorators/public.decorator';
import type { AuthPrincipal } from '../../auth/types/auth-principal.type';
import { ownerScopeFromPrincipal } from '../../auth/utils/owner-scope.util';
import { OAuthFragmentDto, StartOAuthDto } from '../dto/start-oauth.dto';
import {
  ConnectorOAuthService,
  oauthBindingCookie,
  type OAuthResult,
} from '../services/connector-oauth.service';
import { findConnector } from '../services/connector-registry';

const MESSAGE_SOURCE = 'chatty-connector';
const COOKIE_PATH = '/api/connectors/oauth';
const BINDING_TTL_MS = 10 * 60 * 1000;

/** Reads cookies without a parser middleware. */
function readCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const key = part.slice(0, i).trim();
    if (!key.startsWith('chatty_oauth_')) continue;
    try {
      out[key] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // ignore a malformed value
    }
  }
  return out;
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
}

/** JSON for an inline script: `<` is escaped so it cannot close the tag. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function page(res: Response, title: string, body: string, script: string) {
  const nonce = randomBytes(16).toString('base64');
  res.status(200).set({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'`,
  }).send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; display: grid; place-items: center;
         min-height: 100vh; margin: 0; background: #f8fafc; color: #0f172a; }
  main { text-align: center; padding: 32px; max-width: 360px; }
  h1 { font-size: 18px; margin: 0 0 8px; }
  p { font-size: 14px; color: #475569; margin: 0; }
</style>
</head>
<body><main id="main">${body}</main>
<script nonce="${nonce}">${script}</script>
</body>
</html>`);
}

@Controller('api/connectors')
export class ConnectorOAuthController {
  constructor(private readonly oauth: ConnectorOAuthService) {}

  @Post(':connectorId/oauth/start')
  start(
    @CurrentUser() user: AuthPrincipal,
    @Param('connectorId') connectorId: string,
    @Body() dto: StartOAuthDto,
    @Res({ passthrough: true }) res: Response,
  ): { url: string } {
    const { url, binding } = this.oauth.start(
      ownerScopeFromPrincipal(user),
      connectorId,
      dto.fields ?? {},
    );
    // Ties the sign-in to this browser; the callback refuses any other.
    res.cookie(oauthBindingCookie(connectorId), binding, {
      httpOnly: true,
      secure: this.oauth.secureCookies(),
      sameSite: 'lax',
      path: COOKIE_PATH,
      maxAge: BINDING_TTL_MS,
    });
    return { url };
  }

  @Public()
  @Get('oauth/callback')
  async callback(
    @Query() query: Record<string, string>,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const flat: Record<string, string> = {};
    for (const [key, value] of Object.entries(query)) {
      if (typeof value === 'string') flat[key] = value;
    }
    const result = await this.oauth.handleCallback(flat, readCookies(req));
    this.clearBinding(res, result);
    this.resultPage(res, result);
  }

  /** Landing page for providers that return the token in the URL fragment. */
  @Public()
  @Get('oauth/fragment')
  fragmentPage(
    @Query('state') state: string | undefined,
    @Res() res: Response,
  ) {
    page(
      res,
      'Connecting…',
      '<h1>Connecting…</h1><p>One moment.</p>',
      `(function () {
  var state = ${scriptJson(state ?? '')};
  var hash = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  fetch('/api/connectors/oauth/fragment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: state, token: hash.get('token') || '' })
  }).then(function (r) {
    return r.json().then(function (body) {
      if (r.ok) return body;
      var msg = body && body.message;
      return { ok: false, error: (Array.isArray(msg) ? msg[0] : msg) || 'Sign-in did not finish.' };
    });
  }).catch(function () {
    return { ok: false, error: 'Could not reach Chatty.' };
  }).then(function (result) { ${this.finishScript('result')} });
})();`,
    );
  }

  @Public()
  @Post('oauth/fragment')
  async fragment(
    @Body() dto: OAuthFragmentDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OAuthResult> {
    const result = await this.oauth.handleFragment(
      dto.state,
      dto.token,
      readCookies(req),
    );
    this.clearBinding(res, result);
    return result;
  }

  private clearBinding(res: Response, result: OAuthResult) {
    if (result.connectorId) {
      res.clearCookie(oauthBindingCookie(result.connectorId), {
        path: COOKIE_PATH,
      });
    }
  }

  private resultPage(res: Response, result: OAuthResult) {
    const name = result.connectorId
      ? (findConnector(result.connectorId)?.name ?? 'the service')
      : 'the service';
    const body = result.ok
      ? `<h1>${escapeHtml(name)} connected</h1><p>You can close this window.</p>`
      : `<h1>Could not connect ${escapeHtml(name)}</h1><p>${escapeHtml(result.error)}</p>`;
    page(
      res,
      result.ok ? 'Connected' : 'Not connected',
      body,
      `(function () { var result = ${scriptJson(result)}; ${this.finishScript('result')} })();`,
    );
  }

  /** Tells the Chatty window that opened the popup, then closes it. */
  private finishScript(variable: string): string {
    const target = this.oauth.openerOrigin() || 'location.origin';
    const targetExpr =
      target === 'location.origin' ? target : scriptJson(target);
    return `var r = ${variable} || {};
var main = document.getElementById('main');
if (!r.ok && main && r.error) {
  main.innerHTML = '<h1>Could not connect</h1><p></p>';
  main.querySelector('p').textContent = r.error;
} else if (r.ok && main) {
  main.innerHTML = '<h1>Connected</h1><p>You can close this window.</p>';
}
if (window.opener) {
  try {
    window.opener.postMessage({ source: ${scriptJson(MESSAGE_SOURCE)}, ok: !!r.ok,
      connectorId: r.connectorId || null, account: r.account || '', error: r.error || '' },
      ${targetExpr});
  } catch (e) {}
  if (r.ok) setTimeout(function () { window.close(); }, 600);
}`;
  }
}
