import type { ConfigService } from '@nestjs/config';
import type { ConnectorsRepository } from '../repositories/connectors.repository';
import { ConnectorCryptoService } from '../services/connector-crypto.service';
import { ConnectorOAuthService } from '../services/connector-oauth.service';
import { ConnectorToolRunnerService } from '../services/connector-tool-runner.service';

const crypto = new ConnectorCryptoService({
  get: () => 'a-very-long-secret-key',
} as unknown as ConfigService);

function setup(
  rows: { connectorId: string; allowWrite: boolean }[],
  connections: Record<string, Record<string, string>> = {},
) {
  const repository = {
    findChatroom: jest
      .fn()
      .mockResolvedValue({ id: 1n, userId: 2n, guestSessionId: null }),
    listChatroomConnectors: jest.fn().mockResolvedValue(rows),
    listConnections: jest.fn().mockResolvedValue(
      Object.entries(connections).map(([connectorId, values]) => ({
        connectorId,
        credentials: crypto.encrypt(values),
        updatedAt: new Date(),
      })),
    ),
  };
  const oauth = new ConnectorOAuthService(
    { get: () => undefined } as unknown as ConfigService,
    crypto,
    repository as unknown as ConnectorsRepository,
  );
  const runner = new ConnectorToolRunnerService(
    repository as unknown as ConnectorsRepository,
    crypto,
    oauth,
  );
  return { runner, repository };
}

describe('ConnectorToolRunnerService', () => {
  it('returns null when the room has no connectors', async () => {
    const { runner } = setup([]);
    await expect(runner.buildForChatroom(1)).resolves.toBeNull();
  });

  it('offers keyless connectors and skips ones that are not connected', async () => {
    const { runner } = setup([
      { connectorId: 'weather', allowWrite: false },
      { connectorId: 'github', allowWrite: true },
    ]);

    const toolkit = await runner.buildForChatroom(1);

    expect(toolkit?.connectorNames).toEqual(['Weather']);
    expect(toolkit?.definitions.map((d) => d.name)).toEqual([
      'weather__get_forecast',
    ]);
  });

  it('hides write tools unless the room allows them', async () => {
    const creds = { github: { token: 't' } };
    const readOnly = await setup(
      [{ connectorId: 'github', allowWrite: false }],
      creds,
    ).runner.buildForChatroom(1);
    const readWrite = await setup(
      [{ connectorId: 'github', allowWrite: true }],
      creds,
    ).runner.buildForChatroom(1);

    const names = (t: typeof readOnly) => t!.definitions.map((d) => d.name);
    expect(names(readOnly)).not.toContain('github__create_issue');
    expect(names(readOnly)).toContain('github__search_issues');
    expect(names(readWrite)).toContain('github__create_issue');
  });

  it('adds the webhook purpose to its tool description', async () => {
    const toolkit = await setup(
      [{ connectorId: 'webhook', allowWrite: true }],
      {
        webhook: {
          url: 'https://hooks.zapier.com/x',
          description: 'Adds a row to my reading list',
        },
      },
    ).runner.buildForChatroom(1);

    expect(toolkit?.definitions[0].description).toContain(
      'Adds a row to my reading list',
    );
  });

  it('returns tool errors to the model as JSON and records the call', async () => {
    const { runner } = setup([
      { connectorId: 'exchange_rates', allowWrite: false },
    ]);
    const toolkit = (await runner.buildForChatroom(1))!;

    const result = await toolkit.execute('exchange_rates__convert', {
      amount: 1,
      from: 'US',
      to: 'KRW',
    });

    expect(JSON.parse(result)).toEqual({
      error: '"from" must be a 3-letter currency code.',
    });
    expect(toolkit.calls).toEqual([
      { id: '1', connectorId: 'exchange_rates', tool: 'convert', ok: false },
    ]);
  });

  it('reports each call start and finish for the live UI', async () => {
    const { runner } = setup([
      { connectorId: 'exchange_rates', allowWrite: false },
    ]);
    const toolkit = (await runner.buildForChatroom(1))!;
    const events: unknown[] = [];

    await toolkit.execute(
      'exchange_rates__convert',
      { amount: 1, from: 'US', to: 'KRW' },
      (e) => events.push(e),
    );

    expect(events).toEqual([
      {
        id: '1',
        connectorId: 'exchange_rates',
        connectorName: 'Exchange Rates',
        title: 'Convert',
        access: 'read',
        status: 'running',
      },
      expect.objectContaining({ id: '1', status: 'failed' }),
    ]);
  });

  it('refuses tools that were not offered', async () => {
    const { runner } = setup([{ connectorId: 'weather', allowWrite: false }]);
    const toolkit = (await runner.buildForChatroom(1))!;

    const result = await toolkit.execute('github__create_issue', {});

    expect(JSON.parse(result)).toEqual({
      error: 'Unknown tool "github__create_issue".',
    });
    expect(toolkit.calls).toEqual([]);
  });

  it('loads credentials of the guest that owns the room', async () => {
    const { runner, repository } = setup([
      { connectorId: 'weather', allowWrite: false },
    ]);
    repository.findChatroom.mockResolvedValue({
      id: 1n,
      userId: null,
      guestSessionId: 'g-1',
    });

    await runner.buildForChatroom(1);

    expect(repository.listConnections).toHaveBeenCalledWith({
      kind: 'guest',
      guestSessionId: 'g-1',
    });
  });
});
