const DEFAULT_WEB_PORT = process.env.WEB_PORT ?? '5080';
const DEFAULT_WEB_ORIGINS = [
  `http://localhost:${DEFAULT_WEB_PORT}`,
  `http://127.0.0.1:${DEFAULT_WEB_PORT}`,
];

/** Additional origins from the comma-separated WEB_ORIGIN env var. */
export function getWebOrigins(): string[] {
  const configured = process.env.WEB_ORIGIN;
  if (!configured) return DEFAULT_WEB_ORIGINS;
  return configured
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/** Loopback and RFC1918 hosts are treated as trusted LAN clients. */
function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '::1' || host === '[::1]') return true;
  if (/^127\./.test(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  return false;
}

/**
 * Accept configured origins plus LAN browsers that open the web app through a
 * loopback/private-network hostname on the web port. This keeps the API usable
 * from other devices without hard-coding this machine's IP address.
 */
export function isAllowedWebOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === '') return true;
  const configured = getWebOrigins();
  if (configured.includes(origin)) return true;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    return isPrivateHostname(url.hostname) && port === DEFAULT_WEB_PORT;
  } catch {
    return false;
  }
}

/** CORS callback shared by HTTP (Nest) and WebSocket (Socket.IO) handlers. */
export function webOriginCors(
  origin: string | undefined,
  callback: (error: Error | null, allow?: boolean) => void,
): void {
  if (isAllowedWebOrigin(origin)) {
    callback(null, true);
    return;
  }
  callback(new Error(`Origin ${origin ?? '(none)'} is not allowed`));
}
