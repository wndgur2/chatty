import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import type { ToolCallView } from '../../connectors/services/tool-call-view';

@WebSocketGateway({
  cors: {
    origin: process.env.CORS_ORIGIN ?? '*',
  },
})
export class MessagesGateway {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(MessagesGateway.name);

  @SubscribeMessage('joinRoom')
  async handleJoinRoom(
    @MessageBody() data: { chatroomId: number },
    @ConnectedSocket() client: Socket,
  ) {
    const roomName = `chatroom_${data.chatroomId}`;
    await client.join(roomName);
    this.logger.debug(`Client ${client.id} joined room ${roomName}`);
    return { event: 'joined', data: { room: data.chatroomId } };
  }

  @SubscribeMessage('leaveRoom')
  async handleLeaveRoom(
    @MessageBody() data: { chatroomId: number },
    @ConnectedSocket() client: Socket,
  ) {
    const roomName = `chatroom_${data.chatroomId}`;
    await client.leave(roomName);
    this.logger.debug(`Client ${client.id} left room ${roomName}`);
    return { event: 'left', data: { room: data.chatroomId } };
  }

  streamChunkToRoom(chatroomId: number, chunk: string) {
    this.server.to(`chatroom_${chatroomId}`).emit('ai_message_chunk', {
      chatroomId,
      chunk,
    });
  }

  streamEndToRoom(
    chatroomId: number,
    content: string,
    messageId: number,
    toolCalls: ToolCallView[] = [],
  ) {
    this.server.to(`chatroom_${chatroomId}`).emit('ai_message_complete', {
      chatroomId,
      content,
      messageId,
      toolCalls,
    });
  }

  /** A user message the server sent on the user's behalf. */
  emitUserMessage(chatroomId: number, messageId: string) {
    this.server
      .to(`chatroom_${chatroomId}`)
      .emit('user_message_created', { chatroomId, messageId });
  }

  /** The streamed AI message was dropped and will not be saved. */
  discardToRoom(chatroomId: number) {
    this.server
      .to(`chatroom_${chatroomId}`)
      .emit('ai_message_discarded', { chatroomId });
  }

  /** A connector tool started or finished while the AI is replying. */
  emitToolCall(chatroomId: number, call: ToolCallView) {
    this.server.to(`chatroom_${chatroomId}`).emit('ai_tool_call', {
      chatroomId,
      call,
    });
  }

  emitTypingState(chatroomId: number, isTyping: boolean) {
    this.server.to(`chatroom_${chatroomId}`).emit('ai_typing_state', {
      chatroomId,
      isTyping,
    });
  }
}
