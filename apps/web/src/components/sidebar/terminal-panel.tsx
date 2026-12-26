'use client';

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { Loader2 } from 'lucide-react';
import type { TerminalSessionInfo, TerminalShellOption } from '@oteam/shared';
import { browserWsBase } from '@/lib/api-base';
import { getToken } from '@/lib/auth';
import { useI18n } from '@/i18n';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || browserWsBase();

interface ScreenState {
  lines: string[];
  row: number;
  col: number;
}

interface TerminalDataPayload {
  id?: string;
  data?: string;
}

interface TerminalExitPayload {
  id?: string;
  exitCode?: number | null;
}

interface TerminalErrorPayload {
  id?: string;
  message?: string;
}

function newTerminalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `term-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function decodeBase64(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function ensureLine(screen: ScreenState, row: number): string {
  while (screen.lines.length <= row) screen.lines.push('');
  return screen.lines[row];
}

function applyCsi(screen: ScreenState, params: string, final: string): void {
  const cleaned = params.replace(/^[?>=]/, '');
  const parts = cleaned === '' ? [] : cleaned.split(';').map((part) => Number.parseInt(part, 10));
  const first = Number.isFinite(parts[0]) ? parts[0] : undefined;
  const second = Number.isFinite(parts[1]) ? parts[1] : undefined;
  switch (final) {
    case 'K': {
      const line = ensureLine(screen, screen.row);
      if (params === '2' || params === '3') {
        screen.lines[screen.row] = '';
      } else if (params === '1') {
        const prefix = ' '.repeat(Math.min(screen.col, line.length));
        screen.lines[screen.row] = prefix + line.slice(screen.col);
      } else {
        screen.lines[screen.row] = line.slice(0, screen.col);
      }
      break;
    }
    case 'D':
      screen.col = Math.max(0, screen.col - (first ?? 1));
      break;
    case 'C': {
      const line = ensureLine(screen, screen.row);
      screen.col = Math.min(line.length, screen.col + (first ?? 1));
      break;
    }
    case 'G':
      screen.col = Math.max(0, (first ?? 1) - 1);
      break;
    case 'A':
      screen.row = Math.max(0, screen.row - (first ?? 1));
      break;
    case 'B': {
      screen.row += Math.max(1, first ?? 1);
      ensureLine(screen, screen.row);
      break;
    }
    case 'J': {
      if (params === '2' || params === '3') {
        screen.lines = [''];
        screen.row = 0;
        screen.col = 0;
      } else if (params === '1') {
        for (let i = 0; i <= screen.row; i += 1) screen.lines[i] = '';
        const line = ensureLine(screen, screen.row);
        screen.lines[screen.row] = line.slice(screen.col);
      } else {
        const line = ensureLine(screen, screen.row);
        screen.lines[screen.row] = line.slice(0, screen.col);
        screen.lines.length = screen.row + 1;
      }
      break;
    }
    case 'H':
    case 'f':
      screen.row = Math.max(0, (first ?? 1) - 1);
      screen.col = Math.max(0, (second ?? 1) - 1);
      ensureLine(screen, screen.row);
      break;
    case 'P': {
      const line = ensureLine(screen, screen.row);
      const count = first ?? 1;
      screen.lines[screen.row] = line.slice(0, screen.col) + line.slice(screen.col + count);
      break;
    }
    case '@': {
      const line = ensureLine(screen, screen.row);
      screen.lines[screen.row] =
        line.slice(0, screen.col) + ' '.repeat(first ?? 1) + line.slice(screen.col);
      break;
    }
    default:
      break;
  }
}

function keyToInput(event: ReactKeyboardEvent<HTMLDivElement>): string | null {
  if (event.nativeEvent.isComposing) return null;
  const { key, ctrlKey, altKey, metaKey } = event;
  if (metaKey) return null;
  if (ctrlKey && !altKey) {
    if (key.length === 1) {
      const code = key.toUpperCase().charCodeAt(0);
      if (code >= 64 && code <= 95) return String.fromCharCode(code - 64);
      if (key === ' ') return '\u0000';
      if (key === '?') return '\u007f';
    }
    if (key === 'ArrowLeft') return '\u001b[1;5D';
    if (key === 'ArrowRight') return '\u001b[1;5C';
    return null;
  }
  if (altKey) {
    if (key.length === 1) return `\u001b${key}`;
    if (key === 'Backspace') return '\u001b\u007f';
    return null;
  }
  switch (key) {
    case 'Enter':
      return '\r';
    case 'Backspace':
      return '\u007f';
    case 'Tab':
      return '\t';
    case 'Escape':
      return '\u001b';
    case 'ArrowUp':
      return '\u001b[A';
    case 'ArrowDown':
      return '\u001b[B';
    case 'ArrowRight':
      return '\u001b[C';
    case 'ArrowLeft':
      return '\u001b[D';
    case 'Home':
      return '\u001b[H';
    case 'End':
      return '\u001b[F';
    case 'Delete':
      return '\u001b[3~';
    case 'PageUp':
      return '\u001b[5~';
    case 'PageDown':
      return '\u001b[6~';
    default:
      return key.length === 1 ? key : null;
  }
}

/** Real-time interactive terminal tab; commands execute inside the configured sandbox. */
export function TerminalPanel({
  shell,
  workspaceId,
  active = true,
}: {
  shell: TerminalShellOption;
  workspaceId: string | null;
  active?: boolean;
}) {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const terminalIdRef = useRef('');
  const socketRef = useRef<Socket | null>(null);
  const decoderRef = useRef<TextDecoder | null>(null);
  const pendingRef = useRef('');
  const screenRef = useRef<ScreenState>({ lines: [''], row: 0, col: 0 });
  const renderTimerRef = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const openedRef = useRef(false);
  const [screen, setScreen] = useState<ScreenState>({ lines: [''], row: 0, col: 0 });
  const [session, setSession] = useState<TerminalSessionInfo | null>(null);
  const [startingError, setStartingError] = useState<string | null>(null);
  const [exitedCode, setExitedCode] = useState<number | null | undefined>(undefined);
  const [focused, setFocused] = useState(false);

  function scheduleRender(): void {
    if (renderTimerRef.current !== null) return;
    renderTimerRef.current = window.setTimeout(() => {
      renderTimerRef.current = null;
      const current = screenRef.current;
      setScreen({ lines: [...current.lines], row: current.row, col: current.col });
    }, 16);
  }

  function processOutput(text: string): void {
    const current = screenRef.current;
    const input = pendingRef.current + text;
    pendingRef.current = '';
    let index = 0;
    while (index < input.length) {
      const code = input.charCodeAt(index);
      if (code === 0x1b) {
        if (index + 1 >= input.length) {
          pendingRef.current = input.slice(index);
          break;
        }
        const next = input[index + 1];
        if (next === '[') {
          let end = index + 2;
          while (end < input.length) {
            const c = input.charCodeAt(end);
            if (c >= 0x40 && c <= 0x7e) break;
            end += 1;
          }
          if (end >= input.length) {
            pendingRef.current = input.slice(index);
            break;
          }
          applyCsi(current, input.slice(index + 2, end), input[end]);
          index = end + 1;
          continue;
        }
        if (next === ']') {
          let end = index + 2;
          let found = -1;
          while (end < input.length) {
            if (input.charCodeAt(end) === 0x07) {
              found = end + 1;
              break;
            }
            if (input[end] === '\u001b' && input[end + 1] === '\\') {
              found = end + 2;
              break;
            }
            end += 1;
          }
          if (found < 0) {
            pendingRef.current = input.slice(index);
            break;
          }
          index = found;
          continue;
        }
        if ('()*+#%'.includes(next)) {
          if (index + 2 >= input.length) {
            pendingRef.current = input.slice(index);
            break;
          }
          index += 3;
          continue;
        }
        if (next === 'M') {
          if (current.row > 0) current.row -= 1;
          index += 2;
          continue;
        }
        index += 2;
        continue;
      }
      if (code === 0x0d) {
        current.col = 0;
        index += 1;
        continue;
      }
      if (code === 0x0a) {
        current.row += 1;
        current.col = 0;
        ensureLine(current, current.row);
        index += 1;
        continue;
      }
      if (code === 0x08) {
        if (current.col > 0) current.col -= 1;
        index += 1;
        continue;
      }
      if (code === 0x09) {
        const line = ensureLine(current, current.row);
        const nextTab = Math.floor(current.col / 8) * 8 + 8;
        if (nextTab > line.length) {
          current.lines[current.row] = line + ' '.repeat(nextTab - line.length);
        }
        current.col = nextTab;
        index += 1;
        continue;
      }
      if (code < 0x20 || code === 0x7f) {
        index += 1;
        continue;
      }
      const codePoint = input.codePointAt(index) ?? code;
      const char = String.fromCodePoint(codePoint);
      let line = ensureLine(current, current.row);
      if (current.col > line.length) line += ' '.repeat(current.col - line.length);
      current.lines[current.row] =
        line.slice(0, current.col) + char + line.slice(current.col + char.length);
      current.col += char.length;
      index += char.length;
    }
    if (current.lines.length > 4000) {
      const drop = current.lines.length - 3000;
      current.lines.splice(0, drop);
      current.row = Math.max(0, current.row - drop);
    }
    scheduleRender();
  }

  function appendNotice(text: string): void {
    const current = screenRef.current;
    if (current.col > 0 || current.lines[current.row] !== '') {
      current.row += 1;
      current.col = 0;
      ensureLine(current, current.row);
    }
    processOutput(`${text}\r\n`);
  }

  useEffect(() => {
    let disposed = false;
    const terminalId = newTerminalId();
    terminalIdRef.current = terminalId;
    openedRef.current = false;
    setSession(null);
    setStartingError(null);
    setExitedCode(undefined);
    screenRef.current = { lines: [''], row: 0, col: 0 };
    setScreen({ lines: [''], row: 0, col: 0 });
    pendingRef.current = '';
    decoderRef.current = new TextDecoder('utf-8');

    const socket = io(WS_URL, {
      path: '/ws',
      transports: ['websocket', 'polling'],
      auth: { token: getToken() },
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('terminal:open', {
        id: terminalId,
        shellId: shell.id,
        workspaceId: workspaceId ?? undefined,
      });
    });
    socket.on('terminal:opened', (info: TerminalSessionInfo) => {
      if (disposed || info.id !== terminalId) return;
      openedRef.current = true;
      setSession(info);
      setStartingError(null);
      window.requestAnimationFrame(() => {
        if (activeRef.current) containerRef.current?.focus();
      });
    });
    socket.on('terminal:data', (payload: TerminalDataPayload) => {
      if (disposed || payload?.id !== terminalId || typeof payload.data !== 'string') {
        return;
      }
      const decoder = decoderRef.current;
      if (decoder === null) return;
      const text = decoder.decode(decodeBase64(payload.data), { stream: true });
      if (text !== '') processOutput(text);
    });
    socket.on('terminal:exit', (payload: TerminalExitPayload) => {
      if (disposed || payload?.id !== terminalId) return;
      setExitedCode(payload.exitCode ?? null);
    });
    socket.on('terminal:error', (payload: TerminalErrorPayload) => {
      if (disposed) return;
      if (payload?.id !== undefined && payload.id !== terminalId) return;
      const message =
        typeof payload?.message === 'string' && payload.message !== ''
          ? payload.message
          : tRef.current('chat.sidebar.terminalFailed');
      if (openedRef.current) appendNotice(message);
      else setStartingError(message);
    });
    socket.on('connect_error', (error) => {
      if (disposed || openedRef.current) return;
      setStartingError(error.message);
    });

    return () => {
      disposed = true;
      if (renderTimerRef.current !== null) window.clearTimeout(renderTimerRef.current);
      renderTimerRef.current = null;
      socket.emit('terminal:close', { id: terminalId });
      socket.disconnect();
      socketRef.current = null;
      decoderRef.current = null;
    };
  }, [shell.id, workspaceId]);

  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    if (active && session !== null) containerRef.current?.focus();
  }, [active, session]);

  useEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    element.scrollTop = element.scrollHeight;
  }, [screen, exitedCode]);

  function sendInput(data: string): void {
    if (data === '') return;
    socketRef.current?.emit('terminal:input', { id: terminalIdRef.current, data });
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    const data = keyToInput(event);
    if (data === null) return;
    event.preventDefault();
    sendInput(data);
  }

  function onPaste(event: ReactClipboardEvent<HTMLDivElement>): void {
    event.preventDefault();
    sendInput(event.clipboardData.getData('text'));
  }

  const activeLine = screen.lines[screen.row] ?? '';
  const cursorCol = Math.min(screen.col, activeLine.length);
  const beforeCursor = activeLine.slice(0, cursorCol);
  const cursorChar = cursorCol < activeLine.length ? activeLine[cursorCol] : ' ';
  const afterCursor = activeLine.slice(cursorCol + 1);

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      role="application"
      aria-label={t('chat.sidebar.terminal')}
      onClick={() => containerRef.current?.focus()}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className="flex h-full min-h-0 min-w-0 flex-col bg-[#F7F8F9] text-[#0F1115] outline-none dark:bg-[#0F1115] dark:text-[#E6E8EB]"
    >
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 select-text overflow-y-auto px-3 py-2 font-mono text-[12px] leading-5"
      >
        {session !== null ? (
          <div className="mb-1 select-none text-[#81858C] dark:text-[#8B949E]">
            {shell.name} ·{' '}
            {session.sandboxed
              ? t('chat.sidebar.terminalSandboxed', { backend: session.backend })
              : t('chat.sidebar.terminalHost')}
          </div>
        ) : startingError === null ? (
          <div className="flex items-center gap-2 text-[#81858C] dark:text-[#8B949E]">
            <Loader2 className="size-3.5 animate-spin" />
            {t('chat.sidebar.terminalStarting')}
          </div>
        ) : null}

        {startingError !== null ? (
          <div className="whitespace-pre-wrap break-words text-[#E5484D] dark:text-[#FF7A7A]">
            {startingError}
          </div>
        ) : null}

        <div className="whitespace-pre-wrap break-words">
          {screen.lines.slice(0, screen.row).map((line, index) => (
            <div key={index} className="min-h-[20px]">
              {line}
            </div>
          ))}
          <div className="min-h-[20px]">
            {beforeCursor}
            {exitedCode === undefined ? (
              <span
                className={
                  focused
                    ? 'bg-[#4176E6] text-white dark:bg-[#7AAAFF] dark:text-[#0F1115]'
                    : 'bg-[#4176E6]/40 text-transparent dark:bg-[#7AAAFF]/50'
                }
              >
                {cursorChar}
              </span>
            ) : (
              cursorChar === ' '
            )}
            {afterCursor}
          </div>
        </div>

        {exitedCode !== undefined ? (
          <div className="mt-1 text-[#81858C] dark:text-[#8B949E]">
            {exitedCode === null
              ? t('chat.sidebar.terminalExitedUnknown')
              : t('chat.sidebar.terminalExited', { code: exitedCode })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
