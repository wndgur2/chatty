import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ConnectorCryptoService } from '../services/connector-crypto.service';
import { ConnectorOAuthService } from '../services/connector-oauth.service';
import { ConnectorsService } from '../services/connectors.service';
import type { ConnectorsRepository } from '../repositories/connectors.repository';

const scope = { kind: 'user' as const, userId: 7n };

function crypto(secret?: string) {
  return new ConnectorCryptoService({
    get: () => secret,
  } as unknown as ConfigService);
}

function repo() {
  return {
    listConnections: jest.fn().mockResolvedValue([]),
    findConnection: jest.fn().mockResolvedValue(null),
    upsertConnection: jest
      .fn()
      .mockImplementation((_s, _id, credentials: string) =>
        Promise.resolve({
          credentials,
          updatedAt: new Date('2026-12-20T00:00:00Z'),
        }),
      ),
    deleteConnection: jest.fn().mockResolvedValue({ count: 1 }),
    findOwnedChatroom: jest.fn().mockResolvedValue({ id: 3n }),
    listChatroomConnectors: jest.fn().mockResolvedValue([]),
    replaceChatroomConnectors: jest.fn().mockResolvedValue([]),
  };
}

function oauthFor(
  cryptoService: ConnectorCryptoService,
  env: Record<string, string> = {},
) {
  return new ConnectorOAuthService(
    { get: (k: string) => env[k] } as unknown as ConfigService,
    cryptoService,
    {} as ConnectorsRepository,
  );
}

function storedCredentials(r: ReturnType<typeof repo>): string {
  const calls = r.upsertConnection.mock.calls as [unknown, unknown, string][];
  return calls[0][2];
}

describe('ConnectorCryptoService', () => {
  it('round-trips values and uses a fresh IV each time', () => {
    const c = crypto('a-very-long-secret-key');
    const a = c.encrypt({ token: 'abc' });
    const b = c.encrypt({ token: 'abc' });
    expect(a).not.toBe(b);
    expect(a).not.toContain('abc');
    expect(c.decrypt(a)).toEqual({ token: 'abc' });
  });

  it('rejects tampered payloads', () => {
    const c = crypto('a-very-long-secret-key');
    const [v, iv, tag, data] = c.encrypt({ token: 'abc' }).split(':');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    expect(() =>
      c.decrypt([v, iv, tag, flipped.toString('base64')].join(':')),
    ).toThrow();
  });

  it('cannot decrypt with another key', () => {
    const payload = crypto('a-very-long-secret-key').encrypt({ t: '1' });
    expect(() => crypto('another-long-secret-key').decrypt(payload)).toThrow();
  });

  it('is disabled without a long enough key', () => {
    expect(crypto(undefined).isConfigured()).toBe(false);
    expect(crypto('short').isConfigured()).toBe(false);
    expect(() => crypto(undefined).encrypt({})).toThrow(
      ServiceUnavailableException,
    );
  });
});

describe('ConnectorsService', () => {
  const c = crypto('a-very-long-secret-key');

  it('lists the catalog without exposing secret values', async () => {
    const r = repo();
    r.listConnections.mockResolvedValue([
      {
        connectorId: 'gitlab',
        credentials: c.encrypt({
          token: 'glpat-secret',
          base_url: 'https://git.example.com',
        }),
        updatedAt: new Date('2026-12-20T00:00:00Z'),
      },
    ]);
    const service = new ConnectorsService(
      r as unknown as ConnectorsRepository,
      c,
      oauthFor(c),
    );

    const res = await service.list(scope);

    expect(res.credentialsEnabled).toBe(true);
    expect(res.connectors.length).toBeGreaterThanOrEqual(30);
    const gitlab = res.connectors.find((x) => x.id === 'gitlab')!;
    expect(gitlab.connected).toBe(true);
    expect(gitlab.values).toEqual({ base_url: 'https://git.example.com' });
    expect(JSON.stringify(res)).not.toContain('glpat-secret');
    const weather = res.connectors.find((x) => x.id === 'weather')!;
    expect(weather.requiresCredentials).toBe(false);
    expect(weather.connected).toBe(false);
  });

  it('stores encrypted credentials and returns only public values', async () => {
    const r = repo();
    const service = new ConnectorsService(
      r as unknown as ConnectorsRepository,
      c,
      oauthFor(c),
    );

    const view = await service.connect(scope, 'jira', {
      site: 'acme.atlassian.net',
      email: 'me@acme.com',
      api_token: ' tok ',
    });

    const stored = storedCredentials(r);
    expect(c.decrypt(stored)).toEqual({
      site: 'acme.atlassian.net',
      email: 'me@acme.com',
      api_token: 'tok',
    });
    expect(view.connected).toBe(true);
    expect(view.values).toEqual({
      site: 'acme.atlassian.net',
      email: 'me@acme.com',
    });
  });

  it('keeps a stored secret when it is left blank on update', async () => {
    const r = repo();
    r.findConnection.mockResolvedValue({
      credentials: c.encrypt({
        site: 'old',
        email: 'me@acme.com',
        api_token: 'kept',
      }),
    });
    const service = new ConnectorsService(
      r as unknown as ConnectorsRepository,
      c,
      oauthFor(c),
    );

    await service.connect(scope, 'jira', {
      site: 'old',
      email: 'me@acme.com',
      api_token: '',
    });

    expect(c.decrypt(storedCredentials(r))).toEqual({
      site: 'old',
      email: 'me@acme.com',
      api_token: 'kept',
    });
  });

  it('asks for the secret again when the target host changes', async () => {
    const r = repo();
    r.findConnection.mockResolvedValue({
      credentials: c.encrypt({
        base_url: 'https://git.example.com',
        token: 'glpat-kept',
      }),
    });
    const service = new ConnectorsService(
      r as unknown as ConnectorsRepository,
      c,
      oauthFor(c),
    );

    await expect(
      service.connect(scope, 'gitlab', {
        base_url: 'https://evil.example',
        token: '',
      }),
    ).rejects.toThrow('again');
    expect(r.upsertConnection).not.toHaveBeenCalled();
  });

  it('flags saved credentials that can no longer be decrypted', async () => {
    const r = repo();
    r.listConnections.mockResolvedValue([
      {
        connectorId: 'github',
        credentials: crypto('another-long-secret-key').encrypt({ token: 't' }),
        updatedAt: new Date('2026-12-20T00:00:00Z'),
      },
    ]);
    r.listChatroomConnectors.mockResolvedValue([
      { connectorId: 'github', allowWrite: false },
    ]);
    const service = new ConnectorsService(
      r as unknown as ConnectorsRepository,
      c,
      oauthFor(c),
    );

    const list = await service.list(scope);
    const github = list.connectors.find((x) => x.id === 'github')!;
    expect(github.connected).toBe(true);
    expect(github.needsReconnect).toBe(true);
    const room = await service.getChatroomConnectors(scope, 3);
    expect(room.connectors[0].ready).toBe(false);
  });

  it.each([
    [{ token: '' }, 'is required'],
    [{ token: 'x', extra: 'y' }, 'Unknown fields'],
    [{ token: 42 }, 'must be text'],
    [{ token: 'x'.repeat(5000) }, 'too long'],
  ])('rejects invalid credentials %j', async (input, message) => {
    const service = new ConnectorsService(
      repo() as unknown as ConnectorsRepository,
      c,
      oauthFor(c),
    );
    await expect(service.connect(scope, 'github', input)).rejects.toThrow(
      message,
    );
  });

  it('rejects unknown connectors and keyless ones', async () => {
    const service = new ConnectorsService(
      repo() as unknown as ConnectorsRepository,
      c,
      oauthFor(c),
    );
    await expect(service.connect(scope, 'nope', {})).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.connect(scope, 'weather', {})).rejects.toThrow(
      BadRequestException,
    );
  });

  it('saves room settings, dropping duplicates and write access for read-only connectors', async () => {
    const r = repo();
    r.listChatroomConnectors.mockResolvedValue([
      { connectorId: 'github', allowWrite: true },
      { connectorId: 'weather', allowWrite: false },
    ]);
    const service = new ConnectorsService(
      r as unknown as ConnectorsRepository,
      c,
      oauthFor(c),
    );

    const res = await service.updateChatroomConnectors(scope, 3, {
      connectors: [
        { connectorId: 'github', allowWrite: true },
        { connectorId: 'github' },
        { connectorId: 'weather', allowWrite: true },
      ],
    });

    expect(r.replaceChatroomConnectors).toHaveBeenCalledWith(3n, [
      { connectorId: 'github', allowWrite: true },
      { connectorId: 'weather', allowWrite: false },
    ]);
    expect(res.connectors).toEqual([
      { connectorId: 'github', name: 'GitHub', allowWrite: true, ready: false },
      {
        connectorId: 'weather',
        name: 'Weather',
        allowWrite: false,
        ready: true,
      },
    ]);
  });

  it('refuses room settings for a chatroom the caller does not own', async () => {
    const r = repo();
    r.findOwnedChatroom.mockResolvedValue(null);
    const service = new ConnectorsService(
      r as unknown as ConnectorsRepository,
      c,
      oauthFor(c),
    );
    await expect(
      service.updateChatroomConnectors(scope, 3, { connectors: [] }),
    ).rejects.toThrow(NotFoundException);
    expect(r.replaceChatroomConnectors).not.toHaveBeenCalled();
  });
});
