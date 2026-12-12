#!/usr/bin/env node
import { layoutReady } from './lib/constants.mjs';
import { ensurePrismaClient } from './lib/prisma.mjs';

try {
  if (layoutReady()) {
    ensurePrismaClient({ env: process.env, quiet: true });
  }
} catch (err) {
  console.warn(
    `[oteam] Prisma client 预生成失败（首次启动时会重试）：${
      err instanceof Error ? err.message : String(err)
    }`,
  );
}
process.exit(0);
