import { defineConfig } from 'vitest/config';

// Real model calls that cost money. Never part of "npm run check".
export default defineConfig({
  test: { include: ['test/live/**/*.live.ts'], hookTimeout: 15 * 60 * 1000, silent: false },
});
