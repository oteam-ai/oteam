import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
export const API_DIR = join(PKG_ROOT, 'apps', 'api');
export const WEB_DIR = join(PKG_ROOT, 'apps', 'web');
export const API_PORT = 5081;
export const DEFAULT_WEB_PORT = 5080;

export function pkgVersion() {
  try {
    return JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

export function layoutReady() {
  return (
    existsSync(join(API_DIR, 'dist', 'main.js')) &&
    existsSync(join(WEB_DIR, '.next', 'BUILD_ID'))
  );
}
