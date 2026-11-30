import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(apiRoot, 'resources', 'pageindex');
const target = join(apiRoot, 'dist', 'resources', 'pageindex');
mkdirSync(target, { recursive: true });
for (const name of ['worker.py', 'requirements.txt', 'requirements.lock']) {
  const path = join(source, name);
  if (existsSync(path)) copyFileSync(path, join(target, name));
}
