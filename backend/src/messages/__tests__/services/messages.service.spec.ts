import { ForbiddenException, Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { MessagesService } from '../../services/messages.service';
import { MessageHistoryService } from '../../services/message-history.service';
import { MessageSendService } from '../../services/message-send.service';
import { MessageStreamService } from '../../services/message-stream.service';
import { MessagesRepository } from '../../repositories/messages.repository';
import { ChatroomStateRepository } from '../../repositories/chatroom-state.repository';
import { FcmPushService } from '../../../notifications/services/fcm-push.service';
import { MemoryService } from '../../memory/services/memory.service';
import { MemoryExtractorService } from '../../memory/services/memory-extractor.service';
import { MemoryRetrieverService } from '../../memory/services/memory-retriever.service';
import { ConfigService } from '@nestjs/config';
import {
  CANONICAL_MEMORY_PROMPT,
  MEMORY_SNIPPETS_PROMPT,
  NORMAL_CHAT_BASE_SYSTEM,
  STABLE_VOLUNTARY_ALIGNMENT,
} from '../../../inference/prompts/chat-system.prompt';
import { ChatGenerationService } from '../../../inference/tasks/chat-generation.service';
import { ConnectorToolRunnerService } from '../../../connectors/services/connector-tool-runner.service';
import { ModelCatalogService } from '../../../inference/services/model-catalog.service';

const mockMessageHistoryService = { findHistory: jest.fn() };
const mockMessageSendService = { saveUserMessage: jest.fn() };
const mockMessageStreamService = {
  setTyping: jest.fn(),
  streamChunk: jest.fn(),
  streamComplete: jest.fn(),
  discard: jest.fn(),
  userMessage: jest.fn(),
};
const mockChatGenerationService = { generate: jest.fn() };
const mockModelCatalog = {
  resolve: jest.fn((model?: string | null) =>
    Promise.resolve(model ?? undefined),
  ),
};
const mockMessagesRepository = {
  createMessage: jest.fn(),
  findRecent: jest.fn(),
};
const mockChatroomStateRepository = {
  clearNextEvaluationTime: jest.fn(),
  resetDelay: jest.fn(),
  findByIdAndOwner: jest.fn(),
  findById: jest.fn(),
};
const mockFcmPushService = {
  notifyProactiveAiMessage: jest.fn().mockResolvedValue(undefined),
  notifyProactiveAiMessageForGuestSession: jest
    .fn()
    .mockResolvedValue(undefined),
};
const mockMemoryService = {
  indexOlderMessage: jest.fn().mockResolvedValue(undefined),
  retrieveContext: jest.fn().mockResolvedValue([]),
};
const mockMemoryExtractorService = {
  extractOlderMessage: jest.fn().mockResolvedValue(undefined),
};
const mockMemoryRetrieverService = {
  retrieve: jest.fn().mockResolvedValue({ canonical: [], snippets: [] }),
};
const mockConfigService = {
  get: jest.fn((key: string, fallback: number) => fallback),
};
const mockConnectorToolRunner = {
  buildForChatroom: jest.fn().mockResolvedValue(null),
};

const userScope = { kind: 'user' as const, userId: 1n };

describe('MessagesService', () => {
  let service: MessagesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MessagesService,
        { provide: MessageHistoryService, useValue: mockMessageHistoryService },
        { provide: MessageSendService, useValue: mockMessageSendService },
        { provide: MessageStreamService, useValue: mockMessageStreamService },
        {
          provide: ChatGenerationService,
          useValue: mockChatGenerationService,
        },
        { provide: MessagesRepository, useValue: mockMessagesRepository },
        {
          provide: ChatroomStateRepository,
          useValue: mockChatroomStateRepository,
        },
        { provide: FcmPushService, useValue: mockFcmPushService },
        { provide: MemoryService, useValue: mockMemoryService },
        {
          provide: MemoryExtractorService,
          useValue: mockMemoryExtractorService,
        },
        {
          provide: MemoryRetrieverService,
          useValue: mockMemoryRetrieverService,
        },
        { provide: ConfigService, useValue: mockConfigService },
        {
          provide: ConnectorToolRunnerService,
          useValue: mockConnectorToolRunner,
        },
        { provide: ModelCatalogService, useValue: mockModelCatalog },
      ],
    }).compile();

    service = module.get<MessagesService>(MessagesService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    mockFcmPushService.notifyProactiveAiMessage.mockResolvedValue(undefined);
    mockFcmPushService.notifyProactiveAiMessageForGuestSession.mockResolvedValue(
      undefined,
    );
    mockMemoryService.retrieveContext.mockResolvedValue([]);
    mockMemoryService.indexOlderMessage.mockResolvedValue(undefined);
    mockMemoryExtractorService.extractOlderMessage.mockResolvedValue(undefined);
    mockMemoryRetrieverService.retrieve.mockResolvedValue({
      canonical: [],
      snippets: [],
    });
    mockConnectorToolRunner.buildForChatroom.mockResolvedValue(null);
    mockConfigService.get.mockImplementation(
      (key: string, fallback: number) => fallback,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should find message history', async () => {
    const mockResult = [{ id: 1n, content: 'Hello' }];
    mockMessageHistoryService.findHistory.mockResolvedValue(mockResult);
    mockChatroomStateRepository.findByIdAndOwner.mockResolvedValue({ id: 1n });

    const result = await service.findHistory(userScope, 1, 10, 0);
    expect(result).toEqual(mockResult);
    expect(mockMessageHistoryService.findHistory).toHaveBeenCalledWith(
      1,
      10,
      0,
    );
  });

  it('should reject findHistory when user does not own chatroom', async () => {
    mockChatroomStateRepository.findByIdAndOwner.mockResolvedValue(null);

    await expect(service.findHistory(userScope, 1)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(mockMessageHistoryService.findHistory).not.toHaveBeenCalled();
  });

  it('should send a message to AI and process background stream', async () => {
    const mockCreatedMessage = {
      id: '103',
      chatroomId: '1',
      sender: 'user',
      content: 'Tell me a joke.',
      createdAt: '2026-04-27T00:00:00.000Z',
    };
    mockMessageSendService.saveUserMessage.mockResolvedValue(
      mockCreatedMessage,
    );
    mockChatroomStateRepository.findByIdAndOwner.mockResolvedValue({ id: 1n });
    mockChatroomStateRepository.clearNextEvaluationTime.mockResolvedValue(
      undefined,
    );

    const dto = { content: 'Tell me a joke.' };

    // Let's spy on processBackgroundMessage by ignoring errors since it runs async
    const processMock = jest
      .spyOn(service as any, 'processBackgroundMessage')
      .mockResolvedValue(undefined);

    const result = await service.sendToAI(userScope, 1, dto);

    expect(result).toEqual({
      messageId: '103',
      status: 'processing',
      message: mockCreatedMessage,
    });
    expect(mockMessageSendService.saveUserMessage).toHaveBeenCalled();
    expect(
      mockChatroomStateRepository.clearNextEvaluationTime,
    ).toHaveBeenCalledWith(1n);
    expect(mockMemoryService.indexOlderMessage).toHaveBeenCalledWith(1);
    expect(mockMemoryExtractorService.extractOlderMessage).toHaveBeenCalledWith(
      1,
    );
    expect(processMock).toHaveBeenCalledWith(1, false, {});

    processMock.mockRestore();
  });

  it('should log when background processing rejects after sendToAI', async () => {
    const errSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    mockChatroomStateRepository.findByIdAndOwner.mockResolvedValue({ id: 1n });
    mockMessageSendService.saveUserMessage.mockResolvedValue({ id: 1n });
    mockChatroomStateRepository.clearNextEvaluationTime.mockResolvedValue(
      undefined,
    );
    jest
      .spyOn(service, 'processBackgroundMessage')
      .mockRejectedValue(new Error('bg fail'));

    await service.sendToAI(userScope, 1, { content: 'x' });
    await new Promise((r) => setImmediate(r));

    expect(errSpy).toHaveBeenCalledWith(
      'Background processing failed',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });

  it('should no-op processBackgroundMessage when chatroom is missing', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue(null);

    await service.processBackgroundMessage(99, false);

    expect(mockChatGenerationService.generate).not.toHaveBeenCalled();
  });

  it('should warn when proactive FCM notify fails', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: '',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 1n,
        sender: 'user',
        content: 'hi',
        createdAt: new Date(),
      },
    ]);
    mockChatGenerationService.generate.mockResolvedValue('done');
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 1n });
    mockChatroomStateRepository.resetDelay.mockResolvedValue(undefined);
    mockFcmPushService.notifyProactiveAiMessage.mockRejectedValue(
      new Error('fcm down'),
    );

    await service.processBackgroundMessage(1, true);

    expect(warnSpy).toHaveBeenCalledWith(
      'FCM proactive message notify failed',
      expect.any(Error),
    );
    warnSpy.mockRestore();
  });

  it('should notify proactive FCM for guest-owned chatroom', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: null,
      guestSessionId: 'guest-session-1',
      name: 'Guest Room',
      basePrompt: '',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 1n,
        sender: 'user',
        content: 'hi',
        createdAt: new Date(),
      },
    ]);
    mockChatGenerationService.generate.mockResolvedValue('AI reply text');
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 42n });
    mockChatroomStateRepository.resetDelay.mockResolvedValue(undefined);

    await service.processBackgroundMessage(1, true);

    expect(mockFcmPushService.notifyProactiveAiMessage).not.toHaveBeenCalled();
    expect(
      mockFcmPushService.notifyProactiveAiMessageForGuestSession,
    ).toHaveBeenCalledWith('guest-session-1', {
      chatroomId: '1',
      chatroomName: 'Guest Room',
      messagePreview: 'AI reply text',
    });
  });

  it('should stop typing and reset delay when AI generation throws', async () => {
    const errSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: '',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([]);
    mockChatGenerationService.generate.mockRejectedValue(new Error('ollama'));

    await service.processBackgroundMessage(3, false);

    expect(mockMessageStreamService.setTyping).toHaveBeenCalledWith(3, false);
    expect(mockChatroomStateRepository.resetDelay).toHaveBeenCalledWith(3n);
    expect(errSpy).toHaveBeenCalledWith(
      'Error processing AI message for room 3',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });

  it('should notify FCM after a proactive background message completes', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Proactive Room',
      basePrompt: 'be brief',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 1n,
        sender: 'user',
        content: 'hi',
        createdAt: new Date(),
      },
    ]);
    mockChatGenerationService.generate.mockResolvedValue('AI reply text');
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 42n });
    mockChatroomStateRepository.resetDelay.mockResolvedValue(undefined);

    await service.processBackgroundMessage(1, true);

    expect(mockChatGenerationService.generate).toHaveBeenCalled();
    expect(mockMessagesRepository.createMessage).toHaveBeenCalledWith(
      1n,
      'ai',
      'AI reply text',
      expect.objectContaining({
        deliveryMode: 'proactive',
        triggerReason: 'scheduler_evaluation_yes',
      }),
    );
    const genArgs = mockChatGenerationService.generate.mock.calls[0] as [
      { role: string; content: string }[],
      string,
      (chunk: string) => void,
      { proactive?: boolean } | undefined,
    ];
    expect(genArgs[0][0]).toEqual({ role: 'user', content: 'hi' });
    expect(genArgs[0][1].role).toBe('system');
    expect(genArgs[0][1].content).toContain('Proactive = short');
    expect(genArgs[0][1].content).toContain('hi');
    expect(genArgs[1]).toBe(`be brief\n\n${STABLE_VOLUNTARY_ALIGNMENT}`);
    expect(genArgs[3]).toEqual({ proactive: true });
    expect(mockFcmPushService.notifyProactiveAiMessage).toHaveBeenCalledWith(
      2n,
      expect.objectContaining({
        chatroomId: '1',
        chatroomName: 'Proactive Room',
        messagePreview: 'AI reply text',
      }),
    );
  });

  it('uses the buddy model, creativity and reply length', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: 'You are helpful.',
      chatModel: 'qwen2.5:3b',
      creativity: 0.2,
      replyLength: 'short',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 1n,
        sender: 'user',
        content: 'hey',
        createdAt: new Date(),
      },
    ]);
    mockChatGenerationService.generate.mockResolvedValue('hi');
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 9n });

    await service.processBackgroundMessage(1, false);

    const [, systemPrompt, , opts] = mockChatGenerationService.generate.mock
      .calls[0] as [unknown, string, unknown, Record<string, unknown>];
    expect(opts).toMatchObject({ model: 'qwen2.5:3b', creativity: 0.2 });
    expect(systemPrompt).toContain('Keep replies short');
    expect(mockModelCatalog.resolve).toHaveBeenCalledWith('qwen2.5:3b', 2n);
  });

  it('sends a scheduled message as the user and notifies on the reply', async () => {
    const saved = {
      id: '50',
      chatroomId: '1',
      sender: 'user',
      content: 'Daily brief',
    };
    mockMessageSendService.saveUserMessage.mockResolvedValue(saved);
    const processMock = jest
      .spyOn(service, 'processBackgroundMessage')
      .mockResolvedValue(undefined);

    await service.sendScheduled(1, 'Daily brief');

    expect(mockMessageSendService.saveUserMessage).toHaveBeenCalledWith(1, {
      content: 'Daily brief',
    });
    expect(mockMessageStreamService.userMessage).toHaveBeenCalledWith(1, '50');
    expect(processMock).toHaveBeenCalledWith(1, false, { notify: true });
    processMock.mockRestore();
  });

  it('drops a proactive message that repeats the last AI message', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: '',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 1n,
        sender: 'user',
        content: 'hi',
        createdAt: new Date(),
      },
      {
        id: 2n,
        chatroomId: 1n,
        sender: 'ai',
        content: 'Sorry, not found.',
        createdAt: new Date(),
      },
    ]);
    mockChatGenerationService.generate.mockResolvedValue(' Sorry, not found. ');
    mockChatroomStateRepository.resetDelay.mockResolvedValue(undefined);

    await service.processBackgroundMessage(1, true);

    expect(mockMessagesRepository.createMessage).not.toHaveBeenCalled();
    expect(mockMessageStreamService.discard).toHaveBeenCalledWith(1);
    expect(mockFcmPushService.notifyProactiveAiMessage).not.toHaveBeenCalled();
    expect(mockChatroomStateRepository.resetDelay).toHaveBeenCalledWith(1n);
  });

  it('should prepend normal base system prompt for non-proactive background messages', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: 'You are helpful.',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 1n,
        sender: 'user',
        content: 'hello',
        createdAt: new Date(),
      },
    ]);
    mockChatGenerationService.generate.mockResolvedValue('reply');
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 1n });
    mockChatroomStateRepository.resetDelay.mockResolvedValue(undefined);

    await service.processBackgroundMessage(1, false);

    expect(mockMessagesRepository.createMessage).toHaveBeenCalledWith(
      1n,
      'ai',
      'reply',
      expect.objectContaining({
        deliveryMode: 'reply',
        triggerReason: 'user_request',
      }),
    );
    expect(mockChatGenerationService.generate).toHaveBeenCalledWith(
      [{ role: 'user', content: 'hello' }],
      `${NORMAL_CHAT_BASE_SYSTEM}\n\nYou are helpful.`,
      expect.any(Function),
      {},
    );
  });

  it('offers connector tools on replies and records the tool calls', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: 'You are helpful.',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 1n,
        sender: 'user',
        content: 'weather in Seoul?',
        createdAt: new Date(),
      },
    ]);
    const toolkit = {
      definitions: [{ name: 'weather__get_forecast', description: 'x' }],
      connectorNames: ['Weather'],
      calls: [] as { connectorId: string; tool: string; ok: boolean }[],
      execute: jest.fn().mockResolvedValue('{"ok":true}'),
    };
    mockConnectorToolRunner.buildForChatroom.mockResolvedValue(toolkit);
    mockChatGenerationService.generate.mockImplementation(
      async (
        _history: unknown,
        _system: string,
        _onChunk: unknown,
        opts: {
          tools: {
            execute: (n: string, a: Record<string, unknown>) => Promise<string>;
          };
        },
      ) => {
        await opts.tools.execute('weather__get_forecast', {
          location: 'Seoul',
        });
        toolkit.calls.push({
          connectorId: 'weather',
          tool: 'get_forecast',
          ok: true,
        });
        return 'It is sunny.';
      },
    );
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 5n });

    await service.processBackgroundMessage(1, false);

    const [, systemPrompt, , opts] = mockChatGenerationService.generate.mock
      .calls[0] as [
      unknown,
      string,
      unknown,
      { tools: { definitions: unknown[] } },
    ];
    expect(systemPrompt).toContain('## Connected services');
    expect(systemPrompt).toContain('Weather');
    expect(opts.tools.definitions).toEqual(toolkit.definitions);
    expect(toolkit.execute).toHaveBeenCalledWith(
      'weather__get_forecast',
      { location: 'Seoul' },
      expect.any(Function),
    );
    expect(mockMessagesRepository.createMessage).toHaveBeenCalledWith(
      1n,
      'ai',
      'It is sunny.',
      expect.objectContaining({
        triggerContext: {
          toolCalls: [
            { connectorId: 'weather', tool: 'get_forecast', ok: true },
          ],
        },
      }),
    );
  });

  it('keeps a record when generation fails after a tool already ran', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: '',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 1n,
        sender: 'user',
        content: 'text Sam that I am late',
        createdAt: new Date(),
      },
    ]);
    const toolkit = {
      definitions: [{ name: 'twilio__send_sms', description: 'x' }],
      connectorNames: ['Twilio'],
      calls: [] as { connectorId: string; tool: string; ok: boolean }[],
      execute: jest.fn(),
    };
    mockConnectorToolRunner.buildForChatroom.mockResolvedValue(toolkit);
    mockChatGenerationService.generate.mockImplementation(() => {
      toolkit.calls.push({ connectorId: 'twilio', tool: 'send_sms', ok: true });
      return Promise.reject(new Error('stream timeout'));
    });
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 6n });

    await service.processBackgroundMessage(1, false);

    expect(mockMessagesRepository.createMessage).toHaveBeenCalledWith(
      1n,
      'ai',
      expect.stringContaining('twilio send_sms: done'),
      expect.objectContaining({
        triggerContext: {
          toolCalls: [{ connectorId: 'twilio', tool: 'send_sms', ok: true }],
          generationFailed: true,
        },
      }),
    );
  });

  it('does not load connector tools for proactive messages', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: '',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([]);
    mockChatGenerationService.generate.mockResolvedValue('nudge');
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 6n });

    await service.processBackgroundMessage(1, true);

    expect(mockConnectorToolRunner.buildForChatroom).not.toHaveBeenCalled();
  });

  it('adds canonical memories and semantic snippets into system prompt before generation', async () => {
    mockConfigService.get.mockImplementation(
      (key: string, fallback: number) => {
        if (key === 'RAG_TOP_K') {
          return 5;
        }
        return fallback;
      },
    );
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: 'You are helpful.',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 11n,
        chatroomId: 1n,
        sender: 'user',
        content: 'remind me about postgres migration',
        createdAt: new Date('2026-04-12T10:00:00.000Z'),
      },
    ]);
    mockMemoryRetrieverService.retrieve.mockResolvedValue({
      canonical: [
        {
          kind: 'project_state',
          key: 'current_project',
          value: 'Chatty backend refactor',
        },
      ],
      snippets: [
        {
          messageId: '7',
          content: 'You previously said to run prisma migrate deploy in CI.',
          createdAt: '2026-04-12T00:00:00.000Z',
          score: 0.91,
        },
      ],
    });
    mockChatGenerationService.generate.mockResolvedValue('reply');
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 1n });
    mockChatroomStateRepository.resetDelay.mockResolvedValue(undefined);

    await service.processBackgroundMessage(1, false);

    expect(mockMemoryRetrieverService.retrieve).toHaveBeenCalledWith(
      1,
      'remind me about postgres migration',
      { k: 5, recentMessageIds: ['11'] },
    );
    const systemPrompt = (
      mockChatGenerationService.generate.mock.calls[0] as [unknown, string]
    )[1];
    expect(systemPrompt).toContain(NORMAL_CHAT_BASE_SYSTEM);
    expect(systemPrompt).toContain(CANONICAL_MEMORY_PROMPT);
    expect(systemPrompt).toContain(
      'current_project = "Chatty backend refactor"',
    );
    expect(systemPrompt).toContain(MEMORY_SNIPPETS_PROMPT);
    expect(systemPrompt).toContain('prisma migrate deploy');
  });

  it('should use only the normal base system prompt when room basePrompt is empty', async () => {
    mockChatroomStateRepository.findById.mockResolvedValue({
      id: 1n,
      userId: 2n,
      name: 'Room',
      basePrompt: '',
    });
    mockMessagesRepository.findRecent.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 1n,
        sender: 'user',
        content: 'hey',
        createdAt: new Date(),
      },
    ]);
    mockChatGenerationService.generate.mockResolvedValue('ok');
    mockMessagesRepository.createMessage.mockResolvedValue({ id: 1n });
    mockChatroomStateRepository.resetDelay.mockResolvedValue(undefined);

    await service.processBackgroundMessage(1, false);

    expect(mockChatGenerationService.generate).toHaveBeenCalledWith(
      [{ role: 'user', content: 'hey' }],
      NORMAL_CHAT_BASE_SYSTEM,
      expect.any(Function),
      {},
    );
  });
});
