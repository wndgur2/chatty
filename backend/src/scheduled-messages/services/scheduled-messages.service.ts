import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { ScheduledMessage } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MessagesService } from '../../messages/services/messages.service';
import type { OwnerScope } from '../../auth/utils/owner-scope.util';
import { CreateScheduledMessageDto } from '../dto/create-scheduled-message.dto';
import { firstSendAt, isValidTimeZone, nextSendAt } from './schedule-time';

export const MAX_SCHEDULED_PER_CHATROOM = 20;
const MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;
/** A little slack so "now" picked in the browser is not rejected. */
const PAST_GRACE_MS = 60 * 1000;
const DUE_BATCH = 20;
/** A one-off that failed to send is retried after this long. */
const RETRY_MS = 60 * 1000;

export function serializeScheduledMessage(m: ScheduledMessage) {
  return {
    id: m.id.toString(),
    chatroomId: m.chatroomId.toString(),
    content: m.content,
    sendAt: m.sendAt.toISOString(),
    repeat: m.repeat,
    timezone: m.timezone,
    createdAt: m.createdAt.toISOString(),
  };
}

@Injectable()
export class ScheduledMessagesService {
  private readonly logger = new Logger(ScheduledMessagesService.name);
  private sending = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: MessagesService,
  ) {}

  async list(scope: OwnerScope, chatroomId: number) {
    await this.messages.ensureRoomOwnership(scope, chatroomId);
    const rows = await this.prisma.scheduledMessage.findMany({
      where: { chatroomId: BigInt(chatroomId) },
      orderBy: { sendAt: 'asc' },
    });
    return rows.map(serializeScheduledMessage);
  }

  async create(
    scope: OwnerScope,
    chatroomId: number,
    dto: CreateScheduledMessageDto,
    now = new Date(),
  ) {
    await this.messages.ensureRoomOwnership(scope, chatroomId);
    const sendAt = new Date(dto.sendAt);
    if (sendAt.getTime() < now.getTime() - PAST_GRACE_MS)
      throw new BadRequestException('Pick a time in the future.');
    if (sendAt.getTime() > now.getTime() + MAX_AHEAD_MS)
      throw new BadRequestException('Pick a time within a year.');
    const timezone = dto.timezone ?? 'UTC';
    if (!isValidTimeZone(timezone))
      throw new BadRequestException(`Unknown time zone "${timezone}".`);
    const repeat = dto.repeat ?? 'none';
    const count = await this.prisma.scheduledMessage.count({
      where: { chatroomId: BigInt(chatroomId) },
    });
    if (count >= MAX_SCHEDULED_PER_CHATROOM)
      throw new BadRequestException(
        `A chat can have up to ${MAX_SCHEDULED_PER_CHATROOM} scheduled messages.`,
      );
    const created = await this.prisma.scheduledMessage.create({
      data: {
        chatroomId: BigInt(chatroomId),
        content: dto.content.trim(),
        sendAt: firstSendAt(sendAt, repeat, timezone),
        repeat,
        timezone,
      },
    });
    return serializeScheduledMessage(created);
  }

  async remove(scope: OwnerScope, chatroomId: number, id: number) {
    await this.messages.ensureRoomOwnership(scope, chatroomId);
    const { count } = await this.prisma.scheduledMessage.deleteMany({
      where: { id: BigInt(id), chatroomId: BigInt(chatroomId) },
    });
    if (count === 0)
      throw new NotFoundException('Scheduled message not found.');
  }

  @Cron(CronExpression.EVERY_10_SECONDS)
  async sendDue(now = new Date()) {
    if (this.sending) return;
    this.sending = true;
    try {
      const due = await this.prisma.scheduledMessage.findMany({
        where: { sendAt: { lte: now } },
        orderBy: { sendAt: 'asc' },
        take: DUE_BATCH,
      });
      for (const item of due) {
        const chatroomId = Number(item.chatroomId);
        // Wait for the buddy to finish its current reply; the row stays due.
        if (this.messages.isGenerating(chatroomId)) continue;
        try {
          const claim = await this.claim(item, now);
          if (!claim) continue;
          await this.messages.sendScheduled(chatroomId, item.content);
          if (claim.oneOff)
            await this.prisma.scheduledMessage.deleteMany({
              where: { id: item.id, sendAt: claim.sendAt },
            });
        } catch (err) {
          this.logger.error(
            `Failed to send scheduled message ${item.id.toString()}`,
            err as Error,
          );
        }
      }
    } catch (err) {
      this.logger.error('Scheduled message tick failed', err as Error);
    } finally {
      this.sending = false;
    }
  }

  /**
   * Moves a repeating message to its next time. A one-off one moves a minute
   * ahead and is deleted only once sent, so a failed send is retried. The
   * write only succeeds if the row is unchanged, so a message is sent once
   * even if two ticks overlap.
   */
  private async claim(
    item: ScheduledMessage,
    now: Date,
  ): Promise<{ sendAt: Date; oneOff: boolean } | null> {
    const next = nextSendAt(item.sendAt, item.repeat, item.timezone, now);
    const sendAt = next ?? new Date(now.getTime() + RETRY_MS);
    const { count } = await this.prisma.scheduledMessage.updateMany({
      where: { id: item.id, sendAt: item.sendAt },
      data: { sendAt },
    });
    return count === 1 ? { sendAt, oneOff: !next } : null;
  }
}
