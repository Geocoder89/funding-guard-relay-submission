import { expect, test } from 'vitest';

test('loads all four workspace entry points without starting services', async () => {
  const modules = await Promise.all([
    import('@funding-guard/api'),
    import('@funding-guard/web'),
    import('@funding-guard/domain'),
    import('@funding-guard/contracts'),
  ]);

  expect(modules).toHaveLength(4);
  for (const module of modules) {
    expect(module).toBeTypeOf('object');
  }
});
