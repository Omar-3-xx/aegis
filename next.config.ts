import type { NextConfig } from "next";

/**
 * Everything AEGIS shows comes from its own address: no outside script, font, frame or form target (NF-01, NF-05).
 * Scripts keep 'unsafe-inline' because the framework writes its page data as small inline scripts; the development
 * server also needs 'unsafe-eval' for live reload, so that is added only outside production. In production the
 * browser is also told to use HTTPS only for two years (NF-01), so a later visit never starts over plain HTTP.
 */
export function securityHeaders(production: boolean, framedHere = false) {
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
    // NV-03: only a document's own file may be shown inside a page, and only inside a page of AEGIS.
    `frame-ancestors ${framedHere ? "'self'" : "'none'"}`,
  ].join("; ");
  return [
    { key: "Content-Security-Policy", value: policy },
    { key: "X-Frame-Options", value: framedHere ? "SAMEORIGIN" : "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "same-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ...(production ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
  ];
}

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  // Reads the words of the PDFs for the search (NV-06); it loads its own parts as it runs.
  serverExternalPackages: ["unpdf"],
  // A stored file may be up to 25 MB (src/lib/files.ts); the form around it adds a little.
  experimental: { serverActions: { bodySizeLimit: "26mb" } },
  async headers() {
    const production = process.env.NODE_ENV === "production";
    // The last rule that matches an address wins for each header.
    return [
      { source: "/:path*", headers: securityHeaders(production) },
      { source: "/files/:path*", headers: securityHeaders(production, true) },
    ];
  },
};

export default config;
