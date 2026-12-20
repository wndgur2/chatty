import { ModelCatalogService } from './model-catalog.service';

describe('ModelCatalogService', () => {
  const setup = () => {
    const port = {
      listChatModels: jest
        .fn()
        .mockResolvedValue([{ id: 'qwen2.5:1.5b', label: 'Qwen2.5 1.5B' }]),
      defaultChatModel: () => 'qwen2.5:1.5b',
    };
    return { port, service: new ModelCatalogService(port) };
  };

  it('uses a buddy model only while it is installed', async () => {
    const { service } = setup();
    expect(await service.resolve('qwen2.5:1.5b')).toBe('qwen2.5:1.5b');
    expect(await service.resolve('removed:7b')).toBeUndefined();
    expect(await service.resolve(null)).toBeUndefined();
  });

  it('caches the list and survives a provider error', async () => {
    const { service, port } = setup();
    await service.list();
    await service.list();
    expect(port.listChatModels).toHaveBeenCalledTimes(1);

    const fresh = setup();
    fresh.port.listChatModels.mockRejectedValue(new Error('down'));
    expect(await fresh.service.list()).toEqual({
      defaultModel: 'qwen2.5:1.5b',
      models: [],
    });
  });
});
