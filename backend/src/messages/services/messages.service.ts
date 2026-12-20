import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { scriptLanguageName } from '../../common/utils/script-language';
import { toolCallsFromContext } from '../../connectors/services/tool-call-view';
import type { OwnerScope } from '../../auth/utils/owner-scope.util';
import { FcmPushService } from '../../notifications/services/fcm-push.service';
import { SendMessageDto } from '../dto/send-message.dto';
import { MessageHistoryService } from './message-history.service';
import { MessageSendService } from './message-send.service';
import { MessageStreamService } from './message-stream.service';
import { MessagesRepository } from '../repositories/messages.repository';
import { ChatroomStateRepository } from '../repositories/chatroom-state.repository';
import {
  buildConnectorToolsPrompt,
  buildReplyLanguageInstruction,
  buildToolResultReminder,
  buildProactiveLastInstruction,
  NORMAL_CHAT_BASE_SYSTEM,
  STABLE_VOLUNTARY_ALIGNMENT,
} from '../../inference/prompts/chat-system.prompt';
import { toChatHistory } from '../../inference/shared/chat-history.util';
import { ChatGenerationService } from '../../inference/tasks/chat-generation.service';
import { ModelCatalogService } from '../../inference/services/model-catalog.service';
import { replyLengthInstruction } from '../../inference/shared/buddy-settings';
import { MemoryService } from '../memory/services/memory.service';
import { MemoryExtractorService } from '../memory/services/memory-extractor.service';
import { MemoryRetrieverService } from '../memory/services/memory-retriever.service';
import {
  formatCanonicalMemories,
  formatMemorySnippets,
} from '../memory/formatters/memory.formatter';
import { ConfigService } from '@nestjs/config';
import { parseConfigInt } from '../../common/utils/parse-config-number.util';
import { ConnectorToolRunnerService } from '../../connectors/services/connector-tool-runner.service';

const PROACTIVE_HISTORY_WINDOW_SIZE = 5;
const DEFAULT_HISTORY_WINDOW_SIZE = 8;

@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);

  constructor(
    private readonly messageHistoryService: MessageHistoryService,
    private readonly messageSendService: MessageSendService,
    private readonly messageStreamService: MessageStreamService,
    private readonly chatGenerationService: ChatGenerationService,
    private readonly messagesRepository: MessagesRepository,
    private readonly chatroomStateRepository: ChatroomStateRepository,
    private readonly fcmPushService: FcmPushService,
    private readonly memoryService: MemoryService,
    private readonly memoryExtractorService: MemoryExtractorService,
    private readonly memoryRetrieverService: MemoryRetrieverService,
    private readonly configService: ConfigService,
    private readonly connectorToolRunner: ConnectorToolRunnerService,
    private readonly modelCatalog: ModelCatalogService,
  ) {}

  async findHistory(
    scope: OwnerScope,
    chatroomId: number,
    limit = 50,
    offset = 0,
  ) {
    await this.ensureRoomOwnership(scope, chatroomId);
    return this.messageHistoryService.findHistory(chatroomId, limit, offset);
  }

  async sendToAI(scope: OwnerScope, chatroomId: number, dto: SendMessageDto) {
    await this.ensureRoomOwnership(scope, chatroomId);
    return this.deliverUserMessage(chatroomId, dto.content);
  }

  /**
   * Sends a scheduled message as the user: shows it in open chats and pushes
   * a notification when the buddy has answered.
   */
  async sendScheduled(chatroomId: number, content: string) {
    const result = await this.deliverUserMessage(chatroomId, content, {
      notify: true,
    });
    this.messageStreamService.userMessage(
      chatroomId,
      String(result.message.id),
    );
    return result;
  }

  private async deliverUserMessage(
    chatroomId: number,
    content: string,
    opts: { notify?: boolean } = {},
  ) {
    const message = await this.messageSendService.saveUserMessage(chatroomId, {
      content,
    });
    await this.chatroomStateRepository.clearNextEvaluationTime(
      BigInt(chatroomId),
    );
    this.memoryService.indexOlderMessage(chatroomId).catch((err) => {
      this.logger.warn('Memory indexing failed', err);
    });
    this.memoryExtractorService.extractOlderMessage(chatroomId).catch((err) => {
      this.logger.warn('Memory extraction failed', err);
    });

    this.processBackgroundMessage(chatroomId, false, opts).catch((err) => {
      this.logger.error('Background processing failed', err);
    });

    return {
      messageId: message.id,
      status: 'processing',
      message,
    };
  }

  /** Rooms whose buddy is writing a reply right now. */
  private readonly generating = new Set<number>();

  isGenerating(chatroomId: number) {
    return this.generating.has(chatroomId);
  }

  public async processBackgroundMessage(
    chatroomId: number,
    proactive = false,
    opts: { notify?: boolean } = {},
  ) {
    this.generating.add(chatroomId);
    try {
      await this.generateReply(chatroomId, proactive, opts);
    } finally {
      this.generating.delete(chatroomId);
    }
  }

  private async generateReply(
    chatroomId: number,
    proactive: boolean,
    opts: { notify?: boolean },
  ) {
    const notify = proactive || opts.notify === true;
    try {
      const ragTopK = parseConfigInt(
        this.configService.get('RAG_TOP_K', 5),
        5,
        { min: 1, max: 100 },
      );
      const chatRoomIdBigInt = BigInt(chatroomId);
      const room =
        await this.chatroomStateRepository.findById(chatRoomIdBigInt);

      if (!room) return;

      const basePrompt = room.basePrompt || '';
      const systemPrompt = proactive
        ? (basePrompt ? `${basePrompt}\n\n` : '') + STABLE_VOLUNTARY_ALIGNMENT
        : [NORMAL_CHAT_BASE_SYSTEM, basePrompt]
            .filter((s) => s.trim())
            .join('\n\n');

      this.logger.debug(
        `Processing background message for chatroom ${chatroomId} with base prompt: ${basePrompt}`,
      );

      const historyRaw = await this.messagesRepository.findRecent(
        chatRoomIdBigInt,
        proactive ? PROACTIVE_HISTORY_WINDOW_SIZE : DEFAULT_HISTORY_WINDOW_SIZE,
      );
      this.logger.debug(
        `Loaded ${historyRaw.length} recent messages for chatroom=${chatroomId} (proactive=${proactive})`,
      );
      const history = toChatHistory(historyRaw);
      const recentMessageIds = historyRaw.map((message) =>
        message.id.toString(),
      );
      const queryMessage = [...history]
        .reverse()
        .find((message) => message.role === 'user');
      const { canonical, snippets } = queryMessage
        ? await this.memoryRetrieverService.retrieve(
            chatroomId,
            queryMessage.content,
            {
              k: ragTopK,
              recentMessageIds,
            },
          )
        : { canonical: [], snippets: [] };
      this.logger.debug(
        `Retrieved memory for chatroom=${chatroomId}: canonical=${canonical.length}, snippets=${snippets.length}`,
      );
      const canonicalBlock = formatCanonicalMemories(canonical);
      const snippetsBlock = formatMemorySnippets(snippets);
      // Connectors are offered only on replies, never on proactive messages.
      const toolkit = proactive
        ? null
        : await this.connectorToolRunner
            .buildForChatroom(chatroomId)
            .catch((err) => {
              this.logger.warn('Loading connector tools failed', err);
              return null;
            });
      const toolsBlock = toolkit
        ? buildConnectorToolsPrompt(toolkit.connectorNames)
        : '';
      const model = await this.modelCatalog.resolve(
        room.chatModel,
        room.userId,
      );
      const buddyOptions = {
        ...(model ? { model } : {}),
        ...(model && room.userId
          ? { billing: { userId: room.userId, chatroomId: chatRoomIdBigInt } }
          : {}),
        ...(room.creativity !== null && room.creativity !== undefined
          ? { creativity: room.creativity }
          : {}),
      };
      const replyLanguage = queryMessage
        ? scriptLanguageName(queryMessage.content)
        : undefined;
      const resolvedSystemPrompt = [
        systemPrompt,
        toolsBlock,
        canonicalBlock,
        snippetsBlock,
        proactive ? '' : replyLengthInstruction(room.replyLength),
        replyLanguage ? buildReplyLanguageInstruction(replyLanguage) : '',
      ]
        .filter((s) => s.length > 0)
        .join('\n\n');

      if (proactive) {
        const lastContent = history[history.length - 1]?.content ?? '';
        history.push({
          role: 'system',
          content: buildProactiveLastInstruction(lastContent),
        });
      }

      this.messageStreamService.setTyping(chatroomId, true);
      let fullContent: string;
      let generationFailed = false;
      try {
        fullContent = await this.chatGenerationService.generate(
          history,
          resolvedSystemPrompt,
          (chunk) => this.messageStreamService.streamChunk(chatroomId, chunk),
          {
            ...buddyOptions,
            ...(proactive
              ? { proactive: true }
              : toolkit
                ? {
                    tools: {
                      definitions: toolkit.definitions,
                      execute: (name, args) =>
                        toolkit.execute(name, args, (call) =>
                          this.messageStreamService.toolCall(chatroomId, call),
                        ),
                    },
                    toolResultReminder: buildToolResultReminder(replyLanguage),
                  }
                : {}),
          },
        );
      } catch (err) {
        // Tools may already have sent or changed something: keep a record of
        // them in the chat instead of failing silently.
        if (!toolkit?.calls.length) throw err;
        this.logger.error(
          `Reply generation failed after tool calls in room ${chatroomId}`,
          err,
        );
        generationFailed = true;
        fullContent = buildToolFailureNote(toolkit.calls);
      }

      this.messageStreamService.setTyping(chatroomId, false);
      // A follow-up that repeats the last AI message word for word adds
      // nothing; small models do this often after a failed lookup.
      const lastAi = [...historyRaw].reverse().find((m) => m.sender === 'ai');
      if (proactive && lastAi && lastAi.content.trim() === fullContent.trim()) {
        this.logger.debug(
          `Skipped repeated proactive message in room ${chatroomId}`,
        );
        this.messageStreamService.discard(chatroomId);
        await this.chatroomStateRepository.resetDelay(chatRoomIdBigInt);
        return;
      }
      const aiDbMessage = await this.messagesRepository.createMessage(
        chatRoomIdBigInt,
        'ai',
        fullContent,
        {
          deliveryMode: proactive ? 'proactive' : 'reply',
          triggerReason: proactive
            ? 'scheduler_evaluation_yes'
            : 'user_request',
          triggerContext: proactive
            ? { source: 'scheduler' }
            : toolkit?.calls.length
              ? generationFailed
                ? { toolCalls: toolkit.calls, generationFailed: true }
                : { toolCalls: toolkit.calls }
              : null,
        },
      );
      await this.chatroomStateRepository.resetDelay(chatRoomIdBigInt);
      this.messageStreamService.streamComplete(
        chatroomId,
        fullContent,
        aiDbMessage.id.toString(),
        toolCallsFromContext(toolkit ? { toolCalls: toolkit.calls } : null),
      );

      if (notify && room.userId !== null) {
        await this.fcmPushService
          .notifyProactiveAiMessage(room.userId, {
            chatroomId: chatroomId.toString(),
            chatroomName: room.name,
            messagePreview: fullContent,
          })
          .catch((err) => {
            this.logger.warn('FCM proactive message notify failed', err);
          });
      } else if (notify && room.guestSessionId !== null) {
        await this.fcmPushService
          .notifyProactiveAiMessageForGuestSession(room.guestSessionId, {
            chatroomId: chatroomId.toString(),
            chatroomName: room.name,
            messagePreview: fullContent,
          })
          .catch((err) => {
            this.logger.warn('FCM proactive message notify failed', err);
          });
      }
    } catch (e) {
      this.logger.error(
        `Error processing AI message for room ${chatroomId}`,
        e,
      );
      this.messageStreamService.setTyping(chatroomId, false);
      await this.chatroomStateRepository.resetDelay(BigInt(chatroomId));
    }
  }

  async ensureRoomOwnership(scope: OwnerScope, chatroomId: number) {
    const room = await this.chatroomStateRepository.findByIdAndOwner(
      BigInt(chatroomId),
      scope,
    );
    if (!room) {
      throw new ForbiddenException('You do not own this chatroom.');
    }
  }
}

function buildToolFailureNote(
  calls: { connectorId: string; tool: string; ok: boolean }[],
): string {
  const lines = calls.map(
    (c) => `- ${c.connectorId} ${c.tool}: ${c.ok ? 'done' : 'failed'}`,
  );
  return [
    'I could not finish my reply, but I already used these tools:',
    ...lines,
    'Please check them before asking me again.',
  ].join('\n');
}
