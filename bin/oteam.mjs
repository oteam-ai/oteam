#!/usr/bin/env node
import { main } from './lib/cli.mjs';

for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (err) => {
    if (err?.code === 'EPIPE') process.exit(0);
    throw err;
  });
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`[oteam] ${err instanceof Error ? err.message : String(err)}`);
  if (process.env.OTEAM_DEBUG) console.error(err);
  process.exit(1);
});
