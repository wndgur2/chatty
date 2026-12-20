import { BadRequestException } from '@nestjs/common';
import {
  MAX_SCHEDULED_PER_CHATROOM,
  ScheduledMessagesService,
} from '../services/scheduled-messages.service';

const scope = { kind: 'user' as const, userId: 1n };
const now = new Date('2026-12-20T12:00:00Z');

function setup() {
  const prisma = {
    scheduledMessage: {
      findMany: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: 7n, createdAt: now, ...args.data }),
      ),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const messages = {
    ensureRoomOwnership: jest.fn().mockResolvedValue(undefined),
    sendScheduled: jest.fn().mockResolvedValue(undefined),
    isGenerating: jest.fn().mockReturnValue(false),
  };
  const service = new ScheduledMessagesService(
    prisma as never,
    messages as never,
  );
  return { prisma, messages, service };
}

describe('ScheduledMessagesService', () => {
  it('creates a schedule after checking the chat is the user’s', async () => {
    const { service, prisma, messages } = setup();
    const result = await service.create(
      scope,
      3,
      {
        content: ' Morning brief ',
        sendAt: '2026-12-21T00:00:00Z',
        repeat: 'weekdays',
        timezone: 'Asia/Seoul',
      },
      now,
    );
    expect(messages.ensureRoomOwnership).toHaveBeenCalledWith(scope, 3);
    expect(prisma.scheduledMessage.create).toHaveBeenCalledWith({
      data: {
        chatroomId: 3n,
        content: 'Morning brief',
        sendAt: new Date('2026-12-21T00:00:00Z'),
        repeat: 'weekdays',
        timezone: 'Asia/Seoul',
      },
    });
    expect(result).toMatchObject({
      id: '7',
      chatroomId: '3',
      repeat: 'weekdays',
    });
  });

  it.each([
    ['a past time', { sendAt: '2026-12-20T11:00:00Z' }, 'future'],
    [
      'a time over a year ahead',
      { sendAt: '2028-01-01T00:00:00Z' },
      'within a year',
    ],
    [
      'an unknown zone',
      { sendAt: '2026-12-21T00:00:00Z', timezone: 'Mars/Base' },
      'time zone',
    ],
  ])('rejects %s', async (_, extra, message) => {
    const { service } = setup();
    await expect(
      service.create(scope, 3, { content: 'x', ...extra }, now),
    ).rejects.toThrow(message);
  });

  it('caps schedules per chat', async () => {
    const { service, prisma } = setup();
    prisma.scheduledMessage.count.mockResolvedValue(MAX_SCHEDULED_PER_CHATROOM);
    await expect(
      service.create(
        scope,
        3,
        { content: 'x', sendAt: '2026-12-21T00:00:00Z' },
        now,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('starts a weekday schedule picked for a weekend on Monday', async () => {
    const { service, prisma } = setup();
    // Saturday 2026-12-26 09:00 in Seoul
    await service.create(
      scope,
      3,
      {
        content: 'Brief',
        sendAt: '2026-12-26T00:00:00Z',
        repeat: 'weekdays',
        timezone: 'Asia/Seoul',
      },
      now,
    );
    expect(prisma.scheduledMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sendAt: new Date('2026-12-28T00:00:00Z'),
      }) as unknown,
    });
  });

  it('sends a due one-off message once and removes it', async () => {
    const { service, prisma, messages } = setup();
    const sendAt = new Date('2026-12-20T11:59:55Z');
    prisma.scheduledMessage.findMany.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 3n,
        content: 'Hi',
        sendAt,
        repeat: 'none',
        timezone: 'UTC',
      },
    ]);

    await service.sendDue(now);

    const lease = new Date(now.getTime() + 60_000);
    expect(prisma.scheduledMessage.updateMany).toHaveBeenCalledWith({
      where: { id: 1n, sendAt },
      data: { sendAt: lease },
    });
    expect(messages.sendScheduled).toHaveBeenCalledWith(3, 'Hi');
    expect(prisma.scheduledMessage.deleteMany).toHaveBeenCalledWith({
      where: { id: 1n, sendAt: lease },
    });
  });

  it('keeps a one-off message for a retry when sending fails', async () => {
    const { service, prisma, messages } = setup();
    prisma.scheduledMessage.findMany.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 3n,
        content: 'Hi',
        sendAt: now,
        repeat: 'none',
        timezone: 'UTC',
      },
    ]);
    messages.sendScheduled.mockRejectedValueOnce(new Error('db blip'));

    await service.sendDue(now);

    expect(prisma.scheduledMessage.deleteMany).not.toHaveBeenCalled();
  });

  it('waits while the buddy is still replying in that chat', async () => {
    const { service, prisma, messages } = setup();
    prisma.scheduledMessage.findMany.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 3n,
        content: 'Hi',
        sendAt: now,
        repeat: 'none',
        timezone: 'UTC',
      },
    ]);
    messages.isGenerating.mockReturnValue(true);

    await service.sendDue(now);

    expect(prisma.scheduledMessage.updateMany).not.toHaveBeenCalled();
    expect(messages.sendScheduled).not.toHaveBeenCalled();
  });

  it('moves a repeating message to its next time before sending', async () => {
    const { service, prisma, messages } = setup();
    const sendAt = new Date('2026-12-20T12:00:00Z');
    prisma.scheduledMessage.findMany.mockResolvedValue([
      {
        id: 2n,
        chatroomId: 3n,
        content: 'Daily',
        sendAt,
        repeat: 'daily',
        timezone: 'UTC',
      },
    ]);

    await service.sendDue(now);

    expect(prisma.scheduledMessage.updateMany).toHaveBeenCalledWith({
      where: { id: 2n, sendAt },
      data: { sendAt: new Date('2026-12-21T12:00:00Z') },
    });
    expect(messages.sendScheduled).toHaveBeenCalledWith(3, 'Daily');
  });

  it('skips a message another tick already claimed', async () => {
    const { service, prisma, messages } = setup();
    prisma.scheduledMessage.findMany.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 3n,
        content: 'Hi',
        sendAt: now,
        repeat: 'none',
        timezone: 'UTC',
      },
    ]);
    prisma.scheduledMessage.updateMany.mockResolvedValue({ count: 0 });

    await service.sendDue(now);

    expect(messages.sendScheduled).not.toHaveBeenCalled();
  });

  it('keeps going when one send fails', async () => {
    const { service, prisma, messages } = setup();
    prisma.scheduledMessage.findMany.mockResolvedValue([
      {
        id: 1n,
        chatroomId: 3n,
        content: 'A',
        sendAt: now,
        repeat: 'none',
        timezone: 'UTC',
      },
      {
        id: 2n,
        chatroomId: 4n,
        content: 'B',
        sendAt: now,
        repeat: 'none',
        timezone: 'UTC',
      },
    ]);
    messages.sendScheduled.mockRejectedValueOnce(new Error('boom'));

    await service.sendDue(now);

    expect(messages.sendScheduled).toHaveBeenCalledTimes(2);
  });

  it('only deletes a schedule in the given chat', async () => {
    const { service, prisma } = setup();
    prisma.scheduledMessage.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.remove(scope, 3, 99)).rejects.toThrow('not found');
    expect(prisma.scheduledMessage.deleteMany).toHaveBeenCalledWith({
      where: { id: 99n, chatroomId: 3n },
    });
  });
});
