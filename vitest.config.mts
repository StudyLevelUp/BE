import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/**
 * Unit tests: pure rules, guards and serialization, no database. SWC compiles
 * the TypeScript so decorator metadata (Nest DI, class-transformer) works.
 */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
    restoreMocks: true,
  },
});
