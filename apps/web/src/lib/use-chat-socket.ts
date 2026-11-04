'use client';

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ChatWsEvent } from '@oteam/shared';
import { browserWsBase } from './api-base';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || browserWsBase();

export function useChatSocket(conversationId: string | null) {
  const socketRef = useRef<Socket | null>(null);
  const roomRef = useRef<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [events, setEvents] = useState<ChatWsEvent[]>([]);

  useEffect(() => {
    const socket = io(WS_URL, {
      path: '/ws',
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('chat:event', (event: ChatWsEvent) =>
      setEvents((prev) => [...prev, event]),
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return;
    if (roomRef.current) {
      socket.emit('unsubscribe:conversation', roomRef.current);
    }
    if (conversationId) {
      socket.emit('subscribe:conversation', conversationId);
    }
    roomRef.current = conversationId;
  }, [conversationId]);

  return { connected, events };
}
