import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const operations = JSON.parse(readFileSync(join(root, 'operations.json'), 'utf8')) as {
  definition: string;
  operations: Record<string, string>;
};

describe('operations.json', () => {
  it('points every route at a method that exists', () => {
    for (const [route, target] of Object.entries(operations.operations)) {
      const [file, method] = target.split('#') as [string, string];
      const source = readFileSync(join(root, file), 'utf8');
      const pattern = new RegExp(operations.definition.replace('{method}', method), 'm');
      expect(pattern.test(source), `${route} -> ${target}`).toBe(true);
    }
  });

  it('covers every route in the Laravel routes file, when this package sits in the monorepo', () => {
    const routesFile = join(root, '..', '..', 'routes', 'api.php');
    if (!existsSync(routesFile)) return;
    const php = readFileSync(routesFile, 'utf8');
    const found = [...php.matchAll(/Route::(get|post|put|delete)\('([^']+)'/g)].map((m) => `${m[1]!.toUpperCase()} /api/v1${m[2]}`);
    expect(found.length).toBeGreaterThan(0);
    expect(Object.keys(operations.operations).sort()).toEqual([...found].sort());
  });
});
