import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@oteam/shared'],
  // Allow LAN browsers to load dev assets/HMR while the dev server binds 0.0.0.0.
  allowedDevOrigins: ['127.0.0.1', 'localhost', '192.168.10.111'],
};

export default nextConfig;
