import { execSync } from "node:child_process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/// Which commit this build is. Railway names it in the environment; on a developer's
/// machine ask git; otherwise say so. The footer shows it, and the API reports its own,
/// so a deploy that did not take is visible at a glance.
function commit(): string {
  const fromHost = process.env.RAILWAY_GIT_COMMIT_SHA;
  if (fromHost) return fromHost.slice(0, 7);
  try {
    return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_COMMIT__: JSON.stringify(commit()),
    __APP_BUILT_AT__: JSON.stringify(new Date().toISOString()),
  },
  server: {
    // WEB_PORT and API_PORT let a second copy run beside the usual one.
    port: Number(process.env.WEB_PORT ?? 5173),
    // In development the app talks to the API next door; in production the API
    // serves this build itself, so the same relative paths work either way.
    proxy: {
      "/api": { target: `http://localhost:${process.env.API_PORT ?? 3000}`, changeOrigin: true },
      "/docs": { target: `http://localhost:${process.env.API_PORT ?? 3000}`, changeOrigin: true },
    },
  },
});
