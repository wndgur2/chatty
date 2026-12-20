import { ModelCatalogService } from './model-catalog.service';

describe('ModelCatalogService', () => {
  const setup = () => {
    const port = {
      listChatModels: jest
        .fn()
        .mockResolvedValue([{ id: 'qwen2.5:1.5b', label: 'Qwen2.5 1.5B' }]),
      defaultChatModel: () => 'qwen2.5:1.5b',
    };
    const cloud = {
      listChatModels: jest.fn().mockResolvedValue([
        {
          id: 'anthropic/claude-sonnet-5.5',
          label: 'Claude Sonnet 5.5',
          tier: 'paid',
          provider: 'anthropic',
        },
      ]),
    };
    const usage = {
      dailyLimit: 100,
      tryConsume: jest.fn().mockResolvedValue(true),
    };
    const credits = {
      wonPerUsd: 1885,
      hasCredit: jest.fn().mockResolvedValue(true),
    };
    return {
      port,
      cloud,
      usage,
      credits,
      service: new ModelCatalogService(
        port,
        cloud as never,
        usage as never,
        credits as never,
      ),
    };
  };

  it('uses a buddy model only while it is available', async () => {
    const { service } = setup();
    expect(await service.resolve('qwen2.5:1.5b')).toBe('qwen2.5:1.5b');
    expect(await service.resolve('removed:7b')).toBeUndefined();
    expect(await service.resolve(null)).toBeUndefined();
  });

  it('lists free models first, then paid ones', async () => {
    const { service } = setup();
    const list = await service.list();
    expect(list.models.map((m) => [m.id, m.tier])).toEqual([
      ['qwen2.5:1.5b', 'free'],
      ['anthropic/claude-sonnet-5.5', 'paid'],
    ]);
    expect(list.paidDailyLimit).toBe(100);
  });

  it('uses a paid model only for a signed-in owner under the daily limit', async () => {
    const { service, usage } = setup();
    const paid = 'anthropic/claude-sonnet-5.5';
    expect(await service.resolve(paid, null)).toBeUndefined();
    expect(usage.tryConsume).not.toHaveBeenCalled();

    expect(await service.resolve(paid, 7n)).toBe(paid);
    expect(usage.tryConsume).toHaveBeenCalledWith(7n);

    usage.tryConsume.mockResolvedValue(false);
    expect(await service.resolve(paid, 7n)).toBeUndefined();
  });

  it('uses the free model when the owner has no credit left', async () => {
    const { service, usage, credits } = setup();
    credits.hasCredit.mockResolvedValue(false);
    expect(
      await service.resolve('anthropic/claude-sonnet-5.5', 7n),
    ).toBeUndefined();
    expect(credits.hasCredit).toHaveBeenCalledWith(7n);
    expect(usage.tryConsume).not.toHaveBeenCalled();
  });

  it('caches the list and survives a provider error', async () => {
    const { service, port } = setup();
    await service.list();
    await service.list();
    expect(port.listChatModels).toHaveBeenCalledTimes(1);

    const fresh = setup();
    fresh.port.listChatModels.mockRejectedValue(new Error('down'));
    fresh.cloud.listChatModels.mockResolvedValue([]);
    expect(await fresh.service.list()).toEqual({
      defaultModel: 'qwen2.5:1.5b',
      models: [],
      paidDailyLimit: 100,
      wonPerUsd: 1885,
    });
  });

  it('hides paid models when the daily limit is 0', async () => {
    const { service, usage, cloud } = setup();
    usage.dailyLimit = 0;
    expect((await service.list()).models.map((m) => m.id)).toEqual([
      'qwen2.5:1.5b',
    ]);
    expect(cloud.listChatModels).not.toHaveBeenCalled();
  });

  it('does not cache a list missing the free models', async () => {
    const { service, port } = setup();
    port.listChatModels.mockRejectedValueOnce(new Error('starting'));
    expect(await service.isInstalled('qwen2.5:1.5b')).toBe(false);
    expect(await service.isInstalled('qwen2.5:1.5b')).toBe(true);
  });
});
