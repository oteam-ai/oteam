import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep builds reproducible in monorepos / npm installs: tracing starts at the
// repository root (dev) or package root (published), avoiding lockfile probing
// outside the project.
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@oteam/shared'],
  outputFileTracingRoot: projectRoot,
  // The chat route passes an undici Agent to fetch() to raise the SSE idle
  // timeout; keep it as a Node external instead of bundling it.
  serverExternalPackages: ['undici'],
  // Allow LAN browsers to load dev assets/HMR while the dev server binds 0.0.0.0.
  allowedDevOrigins: ['127.0.0.1', 'localhost', '192.168.10.111'],
};

export default nextConfig;
