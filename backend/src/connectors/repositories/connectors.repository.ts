import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { OwnerScope } from '../../auth/utils/owner-scope.util';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class ConnectorsRepository {
  constructor(private readonly prisma: PrismaService) {}

  private ownerWhere(scope: OwnerScope) {
    return scope.kind === 'user'
      ? { userId: scope.userId }
      : { guestSessionId: scope.guestSessionId };
  }

  private chatroomOwnerWhere(scope: OwnerScope): Prisma.ChatroomWhereInput {
    return scope.kind === 'user'
      ? { userId: scope.userId }
      : { guestSessionId: scope.guestSessionId };
  }

  listConnections(scope: OwnerScope) {
    return this.prisma.connectorConnection.findMany({
      where: this.ownerWhere(scope),
      select: { connectorId: true, credentials: true, updatedAt: true },
    });
  }

  findConnection(scope: OwnerScope, connectorId: string) {
    return this.prisma.connectorConnection.findFirst({
      where: { ...this.ownerWhere(scope), connectorId },
    });
  }

  async upsertConnection(
    scope: OwnerScope,
    connectorId: string,
    credentials: string,
  ) {
    const existing = await this.findConnection(scope, connectorId);
    if (existing) {
      return this.prisma.connectorConnection.update({
        where: { id: existing.id },
        data: { credentials },
      });
    }
    try {
      return await this.prisma.connectorConnection.create({
        data: { ...this.ownerWhere(scope), connectorId, credentials },
      });
    } catch (err) {
      // A parallel request created the row first: update it instead.
      if ((err as { code?: string }).code !== 'P2002') throw err;
      const created = await this.findConnection(scope, connectorId);
      if (!created) throw err;
      return this.prisma.connectorConnection.update({
        where: { id: created.id },
        data: { credentials },
      });
    }
  }

  deleteConnection(scope: OwnerScope, connectorId: string) {
    return this.prisma.connectorConnection.deleteMany({
      where: { ...this.ownerWhere(scope), connectorId },
    });
  }

  findOwnedChatroom(scope: OwnerScope, chatroomId: bigint) {
    return this.prisma.chatroom.findFirst({
      where: { id: chatroomId, ...this.chatroomOwnerWhere(scope) },
      select: { id: true, userId: true, guestSessionId: true },
    });
  }

  findChatroom(chatroomId: bigint) {
    return this.prisma.chatroom.findUnique({
      where: { id: chatroomId },
      select: { id: true, userId: true, guestSessionId: true },
    });
  }

  listChatroomConnectors(chatroomId: bigint) {
    return this.prisma.chatroomConnector.findMany({
      where: { chatroomId },
      orderBy: { createdAt: 'asc' },
    });
  }

  replaceChatroomConnectors(
    chatroomId: bigint,
    entries: { connectorId: string; allowWrite: boolean }[],
  ) {
    return this.prisma.$transaction([
      this.prisma.chatroomConnector.deleteMany({ where: { chatroomId } }),
      this.prisma.chatroomConnector.createMany({
        data: entries.map((e) => ({ chatroomId, ...e })),
      }),
    ]);
  }
}
