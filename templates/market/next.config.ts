import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ['@surf-ai/sdk'],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
