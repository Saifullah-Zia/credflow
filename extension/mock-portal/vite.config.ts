import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// Synthetic test portal for the extension. Every page here is made up and holds no real data.
// Served at http://localhost:5179 (the "CredFlow test portal" in Portals, which exists only outside production).
const page = (n: string) => resolve(import.meta.dirname, n);
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  server: { port: 5179, strictPort: true, host: "localhost" },
  preview: { port: 5179, strictPort: true, host: "localhost" },
  build: {
    outDir: resolve(import.meta.dirname, "../dist-mock"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: page("index.html"), classic: page("classic.html"), wizard: page("wizard.html"),
        dynamic: page("dynamic.html"), dropdowns: page("dropdowns.html"), malicious: page("malicious.html"), attest: page("attest.html"),
      },
    },
  },
});
