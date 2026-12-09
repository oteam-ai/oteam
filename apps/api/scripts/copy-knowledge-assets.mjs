import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(apiRoot, 'resources', 'pageindex');
const target = join(apiRoot, 'dist', 'resources', 'pageindex');
mkdirSync(target, { recursive: true });
for (const name of ['worker.py', 'document_converter.py', 'requirements.txt', 'requirements.lock']) {
  const path = join(source, name);
  if (existsSync(path)) copyFileSync(path, join(target, name));
}
const fontTarget = join(target, 'fonts');
mkdirSync(fontTarget, { recursive: true });
for (const name of ['WenQuanYiMicroHei.ttc', 'LICENSE.txt']) {
  copyFileSync(join(source, 'fonts', name), join(fontTarget, name));
}

const marketDb = join(apiRoot, 'resources', 'mcp-market.db');
if (existsSync(marketDb)) {
  const marketTarget = join(apiRoot, 'dist', 'resources', 'mcp-market.db');
  mkdirSync(dirname(marketTarget), { recursive: true });
  copyFileSync(marketDb, marketTarget);
}
