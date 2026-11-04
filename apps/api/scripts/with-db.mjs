#!/usr/bin/env node
// Runs a command (e.g. `prisma db push`) with DATABASE_URL defaulted to
// $OTEAM_HOME/oteam.db so the Prisma CLI works without manual env setup.
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const home = process.env.OTEAM_HOME ?? join(homedir(), '.oteam');
mkdirSync(home, { recursive: true });
process.env.DATABASE_URL ??= `file:${join(home, 'oteam.db').replace(/\\/g, '/')}`;

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error('usage: node scripts/with-db.mjs <command> [args...]');
  process.exit(1);
}
const result = spawnSync(command, args, { stdio: 'inherit' });
process.exit(result.status ?? 1);
