import type { NextConfig } from "next";

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "frame-src https://www.youtube.com https://open.spotify.com",
      "connect-src 'self' https:",
      "font-src 'self'",
    ].join("; "),
  },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Don't let `next dev` / `next build` generate or rewrite AGENTS.md.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  // Scope file tracing for the two routes that read markdown at request time
  // (the /docs page for the initial render, /api/docs for client navigation).
  // src/lib/docs.ts uses dynamic fs operations (readdirSync, readFileSync),
  // which would otherwise make the tracer include the entire project; this
  // limits each trace to the docs/ folder and root .md files.
  // If /docs ever renders empty on Vercel, page-route tracing has regressed
  // (see vercel/next.js#55228); check the preview deploy before shipping.
  outputFileTracingIncludes: {
    "/docs": ["./docs/**/*", "./README.md", "./CHANGELOG.md"],
    "/api/docs": ["./docs/**/*", "./README.md", "./CHANGELOG.md"],
  },
  outputFileTracingExcludes: {
    "/docs": ["./src/**/*", "./.git/**/*", "./tests/**/*"],
    "/api/docs": ["./src/**/*", "./.git/**/*", "./tests/**/*"],
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  images: {
    remotePatterns: [
      // Meta CDN wildcards — Instagram uses many subdomains (scontent-*.cdninstagram.com)
      {
        protocol: "https",
        hostname: "*.cdninstagram.com",
      },
      {
        protocol: "https",
        hostname: "*.fbcdn.net",
      },
      {
        protocol: "https",
        hostname: "i.ytimg.com",
      },
      {
        protocol: "https",
        hostname: "cdn.bsky.app",
      },
      {
        protocol: "https",
        hostname: "i.scdn.co",
      },
      {
        protocol: "https",
        hostname: "avatars.githubusercontent.com",
      },
    ],
  },
};

export default nextConfig;
