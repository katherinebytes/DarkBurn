import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  resolve: {
    alias: [{ find: /^paper$/, replacement: "paper/dist/paper-core.js" }],
  },
  plugins: [react()],
  server: { strictPort: true },
  build: { target: "es2022", chunkSizeWarningLimit: 1800 },
});
