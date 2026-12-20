import { Test, TestingModule } from '@nestjs/testing';
import { ChatroomsService } from '../../services/chatrooms.service';
import { ChatroomsRepository } from '../../repositories/chatrooms.repository';
import { ModelCatalogService } from '../../../inference/services/model-catalog.service';
import { StorageService } from '../../../infrastructure/storage/storage.service';

const mockChatroomsRepository = {
  findManyByOwner: jest.fn(),
  findByIdAndOwner: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  transaction: jest.fn(),
};

const mockStorageService = {
  saveProfileImage: jest.fn(),
};

const userScope = { kind: 'user' as const, userId: 1n };

const mockModelCatalog = {
  isInstalled: jest.fn((model: string) =>
    Promise.resolve(
      ['qwen2.5:3b', 'anthropic/claude-sonnet-5.5'].includes(model),
    ),
  ),
  isPaid: jest.fn((model: string) => model.includes('/')),
  canUsePaid: jest.fn().mockResolvedValue(true),
};

describe('ChatroomsService', () => {
  let service: ChatroomsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatroomsService,
        { provide: ChatroomsRepository, useValue: mockChatroomsRepository },
        { provide: StorageService, useValue: mockStorageService },
        { provide: ModelCatalogService, useValue: mockModelCatalog },
      ],
    }).compile();

    service = module.get<ChatroomsService>(ChatroomsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should find all chatrooms', async () => {
    const mockResult = [
      {
        id: 1n,
        userId: 1n,
        guestSessionId: null,
        name: 'Chat',
        basePrompt: null,
        profileImageUrl: null,
        currentDelaySeconds: 60,
        nextEvaluationTime: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    mockChatroomsRepository.findManyByOwner.mockResolvedValue(mockResult);

    const result = await service.findAll(userScope);
    expect(result).toEqual([
      {
        ...mockResult[0],
        id: '1',
        userId: '1',
        guestSessionId: null,
      },
    ]);
    expect(mockChatroomsRepository.findManyByOwner).toHaveBeenCalledWith(
      userScope,
    );
  });

  describe('model settings', () => {
    it('saves an installed model, creativity and reply length', async () => {
      mockChatroomsRepository.findByIdAndOwner.mockResolvedValue({
        id: 1n,
        userId: 1n,
        guestSessionId: null,
        name: 'A',
        profileImageUrl: null,
      });
      mockChatroomsRepository.update.mockResolvedValue({
        id: 1n,
        userId: 1n,
        guestSessionId: null,
      });

      await service.update(
        { kind: 'user', userId: 1n },
        1,
        { chatModel: 'qwen2.5:3b', creativity: 0.2, replyLength: 'short' },
        'http://x',
      );

      expect(mockChatroomsRepository.update).toHaveBeenCalledWith(
        1n,
        expect.objectContaining({
          chatModel: 'qwen2.5:3b',
          creativity: 0.2,
          replyLength: 'short',
        }),
      );
    });

    it('rejects a model that is not installed', async () => {
      mockChatroomsRepository.findByIdAndOwner.mockResolvedValue({
        id: 1n,
        userId: 1n,
        guestSessionId: null,
      });
      await expect(
        service.update(
          { kind: 'user', userId: 1n },
          1,
          { chatModel: 'llama-405b' },
          'http://x',
        ),
      ).rejects.toThrow('not available');
      expect(mockChatroomsRepository.update).not.toHaveBeenCalled();
    });

    it('lets only signed-in users pick a paid model', async () => {
      mockChatroomsRepository.findByIdAndOwner.mockResolvedValue({
        id: 1n,
        userId: null,
        guestSessionId: 'g',
      });
      await expect(
        service.update(
          { kind: 'guest', guestSessionId: 'g' },
          1,
          { chatModel: 'anthropic/claude-sonnet-5.5' },
          'http://x',
        ),
      ).rejects.toThrow('Sign in');
      expect(mockChatroomsRepository.update).not.toHaveBeenCalled();
    });

    it('keeps a saved model that was since removed', async () => {
      const room = {
        id: 1n,
        userId: 1n,
        guestSessionId: null,
        chatModel: 'old:7b',
      };
      mockChatroomsRepository.findByIdAndOwner.mockResolvedValue(room);
      mockChatroomsRepository.update.mockResolvedValue(room);

      await service.update(
        { kind: 'user', userId: 1n },
        1,
        { chatModel: 'old:7b', replyLength: 'short' },
        'http://x',
      );

      expect(mockChatroomsRepository.update).toHaveBeenCalled();
    });

    it('resets settings to the default with null and leaves unsent ones alone', async () => {
      mockChatroomsRepository.findByIdAndOwner.mockResolvedValue({
        id: 1n,
        userId: 1n,
        guestSessionId: null,
      });
      mockChatroomsRepository.update.mockResolvedValue({
        id: 1n,
        userId: 1n,
        guestSessionId: null,
      });

      await service.update(
        { kind: 'user', userId: 1n },
        1,
        { chatModel: null },
        'http://x',
      );

      const data = (
        mockChatroomsRepository.update.mock.calls[0] as [
          bigint,
          Record<string, unknown>,
        ]
      )[1];
      expect(data.chatModel).toBeNull();
      expect('creativity' in data).toBe(false);
    });
  });
});
