import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  css: { postcss: {} }, // styles aren't tested
  test: {
    environment: "jsdom",
    setupFiles: "./tests/setup.ts",
    restoreMocks: true,
    coverage: { include: ["app/**/*.{ts,tsx}"], exclude: ["app/layout.tsx"] },
  },
});
