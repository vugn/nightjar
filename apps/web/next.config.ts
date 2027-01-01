import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.join(here, '../../')

// React needs eval for its development error overlay, never in a build.
const devEval = process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''
const csp = [
  "default-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  `script-src 'self' 'unsafe-inline'${devEval} https://challenges.cloudflare.com`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.twilio.com wss://*.twilio.com https://challenges.cloudflare.com",
  "media-src 'self' blob: data: https://*.twilio.com",
  'frame-src https://challenges.cloudflare.com',
].join('; ')

const nextConfig: NextConfig = {
  output: 'standalone',
  allowedDevOrigins: ['127.0.0.1'],
  outputFileTracingRoot: repoRoot,
  outputFileTracingIncludes: {
    '/**': ['../../config/*.yaml', '../../packages/db/migrations/*.sql'],
  },
  serverExternalPackages: ['pg', 'twilio', 'openai', 'twilio-agent-connect'],
  turbopack: {
    root: repoRoot,
  },
  experimental: {
    externalDir: true,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Content-Security-Policy', value: csp },
          { key: 'Permissions-Policy', value: 'microphone=(self), camera=()' },
        ],
      },
      {
        source: '/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'no-store' }],
      },
    ]
  },
}

export default nextConfig
