import {
  HttpException,
  Injectable,
} from '@nestjs/common';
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
import { TerminalService } from '../terminals/terminal.service';

function describeError(err: unknown): string {
  if (err instanceof HttpException) {
    const response = err.getResponse();
    if (typeof response === 'string') return response;
    if (response !== null && typeof response === 'object' && 'message' in response) {
      const message = (response as { message?: unknown }).message;
      if (typeof message === 'string') return message;
      if (Array.isArray(message)) return message.join('; ');
    }
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

@Injectable()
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
    private readonly terminals: TerminalService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const token = client.handshake.auth?.token;
    if (typeof token !== 'string' || token === '') {
      client.disconnect(true);
      return;
    }
    const pending = this.auth
      .resolveToken(token)
      .then((user) => {
        if (!user) {
          client.disconnect(true);
          return undefined;
        }
        client.data.userId = user.id;
        return user.id as string | undefined;
      })
      .catch(() => {
        client.disconnect(true);
        return undefined;
      });
    client.data.authPending = pending;
    await pending;
  }

  private async resolveUserId(client: Socket): Promise<string | undefined> {
    const existing = client.data.userId as string | undefined;
    if (typeof existing === 'string') return existing;
    const pending = client.data.authPending as Promise<string | undefined> | undefined;
    if (pending === undefined) return undefined;
    const userId = await pending;
    return typeof userId === 'string' ? userId : undefined;
  }

  handleDisconnect(client: Socket): void {
    const userId = client.data.userId as string | undefined;
    const ids = client.data.terminalIds as Set<string> | undefined;
    if (userId !== undefined && ids !== undefined) {
      for (const id of ids) {
        void this.terminals.closeSession(userId, id).catch(() => undefined);
      }
    }
  }

  @SubscribeMessage('terminal:open')
  async handleTerminalOpen(
    client: Socket,
    payload: { id?: unknown; shellId?: unknown; workspaceId?: unknown },
  ): Promise<void> {
    const userId = await this.resolveUserId(client);
    const id = typeof payload?.id === 'string' ? payload.id : '';
    if (!userId) {
      client.emit('terminal:error', { id, message: 'Unauthorized' });
      return;
    }
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(id) ||
      typeof payload?.shellId !== 'string' ||
      payload.shellId === ''
    ) {
      client.emit('terminal:error', { id, message: 'Invalid terminal request' });
      return;
    }
    const workspaceId =
      typeof payload.workspaceId === 'string' && payload.workspaceId !== ''
        ? payload.workspaceId
        : undefined;
    try {
      const info = await this.terminals.openTerminal(userId, id, payload.shellId, workspaceId, {
        onData: (chunk) => {
          if (client.connected) {
            client.emit('terminal:data', { id, data: chunk.toString('base64') });
          }
        },
        onExit: (exitCode) => {
          const ids = client.data.terminalIds as Set<string> | undefined;
          ids?.delete(id);
          if (client.connected) client.emit('terminal:exit', { id, exitCode });
        },
      });
      if (!client.connected) {
        await this.terminals.closeSession(userId, id).catch(() => undefined);
        return;
      }
      const ids =
        (client.data.terminalIds as Set<string> | undefined) ?? new Set<string>();
      ids.add(id);
      client.data.terminalIds = ids;
      client.emit('terminal:opened', info);
    } catch (err) {
      client.emit('terminal:error', { id, message: describeError(err) });
    }
  }

  @SubscribeMessage('terminal:input')
  async handleTerminalInput(
    client: Socket,
    payload: { id?: unknown; data?: unknown },
  ): Promise<void> {
    const userId = await this.resolveUserId(client);
    const id = typeof payload?.id === 'string' ? payload.id : '';
    const data = typeof payload?.data === 'string' ? payload.data : '';
    if (!userId || id === '' || data === '') return;
    this.terminals.writeInput(userId, id, data);
  }

  @SubscribeMessage('terminal:close')
  async handleTerminalClose(
    client: Socket,
    payload: { id?: unknown },
  ): Promise<void> {
    const userId = await this.resolveUserId(client);
    const id = typeof payload?.id === 'string' ? payload.id : '';
    if (!userId || id === '') return;
    const ids = client.data.terminalIds as Set<string> | undefined;
    ids?.delete(id);
    await this.terminals.closeSession(userId, id).catch(() => undefined);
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
