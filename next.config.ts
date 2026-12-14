import type { NextConfig } from "next";

/**
 * Everything AEGIS shows comes from its own address: no outside script, font, frame or form target (NF-01, NF-05).
 * Scripts keep 'unsafe-inline' because the framework writes its page data as small inline scripts; the development
 * server also needs 'unsafe-eval' for live reload, so that is added only outside production.
 */
function securityHeaders(production: boolean) {
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${production ? "" : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${production ? "" : " ws: wss:"}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  return [
    { key: "Content-Security-Policy", value: policy },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "same-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "X-Robots-Tag", value: "noindex, nofollow" },
  ];
}

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // A stored file may be up to 25 MB (src/lib/files.ts); the form around it adds a little.
  experimental: { serverActions: { bodySizeLimit: "26mb" } },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders(process.env.NODE_ENV === "production") }];
  },
};

export default config;
