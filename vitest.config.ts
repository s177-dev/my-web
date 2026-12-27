import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^node:sqlite$/,
        replacement: fileURLToPath(new URL('./tests/nodeSqliteShim.ts', import.meta.url)),
      },
    ],
  },
  test: {
    environment: 'node',
    pool: 'forks',
  },
});
