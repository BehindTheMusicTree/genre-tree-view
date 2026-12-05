import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./browser/android/physical",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  outputDir: "android-physical-results",
  webServer: {
    command: "pnpm --filter genre-tree-view-playground exec vite preview --host 127.0.0.1 --port 4174 --strictPort",
    url: "http://127.0.0.1:4174",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
