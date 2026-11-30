'use client';

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { browserWsBase } from './api-base';
import { getToken } from './auth';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || browserWsBase();

export function useChatSocket(conversationId: string | null) {
  const socketRef = useRef<Socket | null>(null);
  const roomRef = useRef<string | null>(null);
  const countRef = useRef(0);
  const [connected, setConnected] = useState(false);
  const [eventCount, setEventCount] = useState(0);

  useEffect(() => {
    const socket = io(WS_URL, {
      path: '/ws',
      transports: ['websocket', 'polling'],
      auth: { token: getToken() },
    });
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    // Only the count is displayed; accumulate in a ref and flush once a
    // second so high-frequency events never re-render the chat panel.
    socket.on('chat:event', () => {
      countRef.current += 1;
    });
    const timer = window.setInterval(() => {
      setEventCount((current) =>
        current === countRef.current ? current : countRef.current,
      );
    }, 1000);

    return () => {
      window.clearInterval(timer);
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
    countRef.current = 0;
    setEventCount(0);
  }, [conversationId]);

  return { connected, eventCount };
}