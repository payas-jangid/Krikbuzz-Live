import type { PrismaClient } from '@prisma/client';
import type { ChatRepository } from '../../application/ports/chat.port.js';
import type { ChatMessage } from '../../domain/chat.js';

export class PrismaChatRepository implements ChatRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(input: { matchId: string; userId: string; text: string }): Promise<ChatMessage> {
    const row = await this.prisma.chatMessage.create({
      data: {
        matchId: input.matchId,
        userId: input.userId,
        text: input.text,
      },
      include: { user: { select: { name: true } } },
    });

    return {
      id: row.id,
      matchId: row.matchId,
      userId: row.userId,
      userName: row.user.name,
      text: row.text,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listRecent(matchId: string, limit = 50): Promise<ChatMessage[]> {
    // Query newest N descending, then reverse so UI renders oldest -> newest.
    const rows = await this.prisma.chatMessage.findMany({
      where: { matchId },
      include: { user: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return rows.reverse().map((row) => ({
      id: row.id,
      matchId: row.matchId,
      userId: row.userId,
      userName: row.user.name,
      text: row.text,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
