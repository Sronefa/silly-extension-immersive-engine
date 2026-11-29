import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __IEE_VERSION__: JSON.stringify('test') },
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environment: 'node',
    // Several tests simulate weeks of hourly world ticks, each a fully validated patch apply; with the life and
    // living-world tickers (W5) the slowest take about 3 s locally and twice that on a loaded CI runner.
    testTimeout: 20_000,
  },
});
