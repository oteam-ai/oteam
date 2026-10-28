import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { ChatWsEvent } from '@oteam/shared';
import type { Server, Socket } from 'socket.io';
import { getWebOrigins } from '../config/web-origins';

@WebSocketGateway({
  path: '/ws',
  cors: {
    origin: getWebOrigins(),
    credentials: true,
  },
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  handleConnection(_client: Socket): void {
    // Optional: authenticate via handshake.auth.token in a future iteration.
  }

  handleDisconnect(_client: Socket): void {
    // no-op
  }

  @SubscribeMessage('subscribe:conversation')
  handleSubscribe(client: Socket, conversationId: string): void {
    void client.join(`conversation:${conversationId}`);
  }

  @SubscribeMessage('unsubscribe:conversation')
  handleUnsubscribe(client: Socket, conversationId: string): void {
    void client.leave(`conversation:${conversationId}`);
  }

  emit(conversationId: string, event: ChatWsEvent): void {
    this.server?.to(`conversation:${conversationId}`).emit('chat:event', event);
  }
}
