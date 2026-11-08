import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In development the app talks to the API next door; in production the API
    // serves this build itself, so the same relative paths work either way.
    proxy: {
      "/api": { target: "http://localhost:3000", changeOrigin: true },
      "/docs": { target: "http://localhost:3000", changeOrigin: true },
    },
  },
});
