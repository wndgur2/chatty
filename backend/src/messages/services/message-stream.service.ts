import { Injectable } from '@nestjs/common';
import { MessagesGateway } from '../gateways/messages.gateway';
import type { ToolCallView } from '../../connectors/services/tool-call-view';

@Injectable()
export class MessageStreamService {
  constructor(private readonly gateway: MessagesGateway) {}

  setTyping(chatroomId: number, isTyping: boolean) {
    this.gateway.emitTypingState(chatroomId, isTyping);
  }

  streamChunk(chatroomId: number, chunk: string) {
    this.gateway.streamChunkToRoom(chatroomId, chunk);
  }

  streamComplete(
    chatroomId: number,
    content: string,
    messageId: string,
    toolCalls: ToolCallView[] = [],
  ) {
    this.gateway.streamEndToRoom(
      chatroomId,
      content,
      Number(messageId),
      toolCalls,
    );
  }

  /** A user message the server sent (e.g. a scheduled one). */
  userMessage(chatroomId: number, message: unknown) {
    this.gateway.emitUserMessage(chatroomId, message);
  }

  discard(chatroomId: number) {
    this.gateway.discardToRoom(chatroomId);
  }

  toolCall(chatroomId: number, call: ToolCallView) {
    this.gateway.emitToolCall(chatroomId, call);
  }
}
