const DEFAULT_WEB_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

export function getWebOrigins(): string[] {
  const configured = process.env.WEB_ORIGIN;
  if (!configured) {
    return DEFAULT_WEB_ORIGINS;
  }
  return configured
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}
