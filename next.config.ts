import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Sharp is a native module (libvips bindings) and cannot be bundled by
  // Next.js the way pure-JS packages can. Marking it here keeps it in
  // node_modules at runtime instead of being pulled into the server bundle,
  // which would fail to load the native `.node` addon. Documented in
  // core/pipeline/compositor.ts (gotcha #6).
  serverExternalPackages: ["sharp"],
};

export default nextConfig;
