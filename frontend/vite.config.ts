import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  envDir: fileURLToPath(new URL("../", import.meta.url)),
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@clipforge/shared": fileURLToPath(new URL("./src/shared/index.ts", import.meta.url))
    }
  },
  server: {
    port: 5173
  }
});
