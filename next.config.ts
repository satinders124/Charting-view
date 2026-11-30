import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Allow hot-reload connections from sandbox/preview hosts during `next dev`.
  allowedDevOrigins: ['*.e2b.app'],
};

export default nextConfig;
