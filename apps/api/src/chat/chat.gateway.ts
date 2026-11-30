import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { ChatWsEvent } from '@oteam/shared';
import type { Server, Socket } from 'socket.io';
import { webOriginCors } from '../config/web-origins';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';

@WebSocketGateway({
  path: '/ws',
  cors: {
    origin: webOriginCors,
    credentials: true,
  },
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const token = client.handshake.auth?.token;
    if (typeof token !== 'string' || token === '') {
      client.disconnect(true);
      return;
    }
    const user = await this.auth.resolveToken(token);
    if (!user) {
      client.disconnect(true);
      return;
    }
    client.data.userId = user.id;
  }

  handleDisconnect(_client: Socket): void {
    // Socket.IO removes all room memberships on disconnect.
  }

  @SubscribeMessage('subscribe:conversation')
  async handleSubscribe(client: Socket, conversationId: string): Promise<void> {
    const userId = client.data.userId as string | undefined;
    if (!userId || typeof conversationId !== 'string') {
      client.emit('chat:subscription-error', { message: 'Unauthorized' });
      return;
    }
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, userId },
      select: { id: true },
    });
    if (!conversation) {
      client.emit('chat:subscription-error', { message: 'Conversation not found' });
      return;
    }
    await client.join(`conversation:${conversationId}`);
  }

  @SubscribeMessage('unsubscribe:conversation')
  async handleUnsubscribe(client: Socket, conversationId: string): Promise<void> {
    if (typeof conversationId === 'string') {
      await client.leave(`conversation:${conversationId}`);
    }
  }

  emit(conversationId: string, event: ChatWsEvent): void {
    this.server?.to(`conversation:${conversationId}`).emit('chat:event', event);
  }
}
