import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  transpilePackages: ['@schemahub/schema-engine'],
};

export default nextConfig;
