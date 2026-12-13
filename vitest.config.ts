import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  define: { __VERSION__: JSON.stringify(version) },
  test: {
    environment: 'happy-dom',
    environmentOptions: {
      happyDOM: { url: 'https://example.test/page', settings: { disableIframePageLoading: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true } },
    },
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    restoreMocks: true,
    // happy-dom logs every iframe it was told not to load.
    onConsoleLog: (log) => (log.includes('Iframe page loading is disabled') ? false : undefined),
  },
});
