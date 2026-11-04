/** Default browser-facing API port; the backend listens on 0.0.0.0:5081. */
const API_PORT = '5081';

/**
 * Derive the API origin from the page hostname so the same build works on
 * localhost and when the web UI is opened from another LAN device.
 */
export function browserApiBase(): string {
  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
    return `${protocol}//${window.location.hostname}:${API_PORT}`;
  }
  return `http://localhost:${API_PORT}`;
}

export function browserWsBase(): string {
  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.hostname}:${API_PORT}`;
  }
  return `ws://localhost:${API_PORT}`;
}
