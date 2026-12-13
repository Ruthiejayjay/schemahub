import { createRequire } from 'node:module';
import ts from 'typescript';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);

export default defineConfig({
  esbuild: false,
  resolve: {
    alias: {
      graphql: require.resolve('graphql'),
    },
  },
  plugins: [
    {
      name: 'ts-decorator-metadata',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('.ts') || id.includes('node_modules')) {
          return null;
        }
        const result = ts.transpileModule(code, {
          fileName: id,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            experimentalDecorators: true,
            emitDecoratorMetadata: true,
            sourceMap: true,
            inlineSources: true,
          },
        });
        return {
          code: result.outputText,
          map: result.sourceMapText ? JSON.parse(result.sourceMapText) : null,
        };
      },
    },
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
  },
});
