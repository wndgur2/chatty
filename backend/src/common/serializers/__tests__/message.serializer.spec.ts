import type { Message } from '@prisma/client';
import { serializeMessage } from '../message.serializer';

const base: Message = {
  id: 5n,
  chatroomId: 1n,
  sender: 'ai',
  content: 'It is sunny.',
  createdAt: new Date('2026-12-20T00:00:00Z'),
};

describe('serializeMessage', () => {
  it('adds the tool calls a reply used, named from the catalog', () => {
    const out = serializeMessage({
      ...base,
      aiMessageMetadata: {
        triggerContext: {
          toolCalls: [
            { connectorId: 'weather', tool: 'get_forecast', ok: true },
            { id: '2', connectorId: 'github', tool: 'create_issue', ok: false },
            { connectorId: 42, tool: 'x' },
          ],
        },
      },
    });

    expect(out).toEqual({
      id: '5',
      chatroomId: '1',
      sender: 'ai',
      content: 'It is sunny.',
      createdAt: base.createdAt,
      toolCalls: [
        {
          id: '0',
          connectorId: 'weather',
          connectorName: 'Weather',
          title: 'Get forecast',
          access: 'read',
          status: 'done',
        },
        {
          id: '2',
          connectorId: 'github',
          connectorName: 'GitHub',
          title: 'Create issue',
          access: 'write',
          status: 'failed',
        },
      ],
    });
  });

  it('leaves plain messages unchanged', () => {
    expect(serializeMessage({ ...base, aiMessageMetadata: null })).toEqual({
      ...base,
      id: '5',
      chatroomId: '1',
    });
  });
});
