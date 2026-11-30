import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const testDirectory = path.dirname(fileURLToPath(import.meta.url));

// Load the app's TypeScript without adding a test runtime dependency.
function load(file, stubs = {}) {
  const filename = path.resolve(testDirectory, '../src', file);
  const js = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const result = { exports: {} };
  const localRequire = (id) => {
    if (id in stubs) return stubs[id];
    if (id.startsWith('@/')) return load(`${id.slice(2)}.ts`, stubs);
    return require(id);
  };
  new Function('require', 'module', 'exports', js)(localRequire, result, result.exports);
  return result.exports;
}

test('a heavier weight changes the preview width at the same height and build', () => {
  const { Mannequin } = load('components/Mannequin.tsx');
  const preview = (weight) => Mannequin({ body: { height: 170, weight, build: '보통' } })
    .props.children.props.children.props.style.transform;
  const width = (weight) => Number(preview(weight).match(/scale\(([^,]+)/)[1]);
  assert.ok(width(100) > width(50));
  assert.ok(Number.isFinite(width(undefined)));
});

test('weight and preferred fit changes invalidate a cached AI image', () => {
  const { cachedTryOn } = load('lib/ai.ts');
  const keys = [];
  global.sessionStorage = { getItem: (key) => { keys.push(key); return null; } };
  const parts = [{ slot: '상의', name: '니트' }];
  cachedTryOn(parts, { height: 170, weight: 50, fit: '슬림핏' });
  cachedTryOn(parts, { height: 170, weight: 100, fit: '슬림핏' });
  cachedTryOn(parts, { height: 170, weight: 100, fit: '오버핏' });
  assert.equal(new Set(keys).size, 3);
  delete global.sessionStorage;
});

test('the try-on endpoint forwards valid weight and rejects out-of-range weight', async () => {
  const bodies = [];
  const { POST } = load('app/api/tryon/route.ts', {
    '@/server/openai': { isAiConfigured: () => true, rateLimited: () => false },
    '@/server/tryon': { generateTryOn: async (_, body) => { bodies.push(body); return 'image'; } },
  });
  for (const weight of [100, -10, 999]) {
    const response = await POST(new Request('http://localhost/api/tryon', {
      method: 'POST', body: JSON.stringify({ parts: [{ slot: '상의', name: '니트' }], body: { weight } }),
    }));
    assert.equal(response.status, 200);
  }
  assert.equal(bodies[0].weight, 100);
  assert.equal(bodies[1].weight, undefined);
  assert.equal(bodies[2].weight, undefined);
});

test('the image generation prompt includes the supplied height and weight', async () => {
  let prompt;
  const { generateTryOn } = load('server/tryon.ts', {
    './openai': {
      IMAGE_MODEL: 'test', IMAGE_QUALITY: 'low', toUpload: async () => ({}),
      getClient: () => ({ images: { edit: async (input) => { prompt = input.prompt; return {}; } } }),
      firstImage: () => 'image',
    },
  });
  await generateTryOn([{ slot: '상의', name: '니트' }], { height: 170, weight: 100 }, 'http://localhost');
  assert.match(prompt, /170 cm/);
  assert.match(prompt, /100 kg/);
  assert.match(prompt, /Preserve existing logos/);
});
