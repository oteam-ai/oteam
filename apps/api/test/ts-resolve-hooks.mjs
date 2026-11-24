// Resolution hook for running .ts sources directly under Node type-stripping.
// The API compiles to CommonJS with extensionless relative imports; Node ESM
// requires explicit extensions. This hook appends .ts (or maps a compiled-style
// .js specifier back to .ts) for relative imports from test-loaded modules.
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const parentPath = fileURLToPath(context.parentURL);
    if (/\.(ts|mjs|mts)$/.test(parentPath)) {
      const target = fileURLToPath(new URL(specifier, context.parentURL));
      if (!existsSync(target)) {
        for (const candidate of [`${target}.ts`, `${target}.mjs`]) {
          if (existsSync(candidate)) {
            return nextResolve(pathToFileURL(candidate).href, context);
          }
        }
        if (target.endsWith('.js')) {
          const tsSource = `${target.slice(0, -3)}.ts`;
          if (existsSync(tsSource)) {
            return nextResolve(pathToFileURL(tsSource).href, context);
          }
        }
      }
    }
  }
  return nextResolve(specifier, context);
}