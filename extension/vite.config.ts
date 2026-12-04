import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Extension pages (side panel) and the background service worker. The content script is built separately
// as one self-contained file (see scripts/build.mjs), because Chrome does not load content scripts as modules.
export default defineConfig({
  plugins: [react()],
  base: "",
  build: {
    sourcemap: false,
    target: "chrome120",
    rollupOptions: {
      input: { sidepanel: "sidepanel.html", background: "src/background/index.ts" },
      output: {
        entryFileNames: (c) => (c.name === "background" ? "background.js" : "assets/[name]-[hash].js"),
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
