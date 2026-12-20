import { Message } from '@prisma/client';
import {
  toolCallsFromContext,
  type ToolCallView,
} from '../../connectors/services/tool-call-view';

type MessageWithMetadata = Message & {
  aiMessageMetadata?: { triggerContext: unknown } | null;
};

export function serializeMessage(message: MessageWithMetadata): Omit<
  Message,
  'id' | 'chatroomId'
> & {
  id: string;
  chatroomId: string;
  toolCalls?: ToolCallView[];
} {
  const { aiMessageMetadata, ...rest } = message;
  const toolCalls = toolCallsFromContext(aiMessageMetadata?.triggerContext);
  return {
    ...rest,
    id: message.id.toString(),
    chatroomId: message.chatroomId.toString(),
    ...(toolCalls.length ? { toolCalls } : {}),
  };
}
