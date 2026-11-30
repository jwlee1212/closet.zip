import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const testDirectory = path.dirname(fileURLToPath(import.meta.url));

function load(file, stubs = {}) {
  const filename = path.resolve(testDirectory, '../src', file);
  const js = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const result = { exports: {} };
  const localRequire = (id) => (id in stubs ? stubs[id] : require(id));
  new Function('require', 'module', 'exports', js)(localRequire, result, result.exports);
  return result.exports;
}

const { ruleRecommend } = load('server/recommend.ts', {
  'openai/helpers/zod': { zodTextFormat: () => ({}) },
  './openai': { TEXT_MODEL: 'test', getClient: () => ({}), isBusy: () => false, toAiError: (e) => e, seasonOf: () => '겨울' },
});
const { stylePool, PUBLIC_CLOSETS } = load('data/mock.ts');

const weather = { temp: 3, feels: 0, min: -2, max: 8, condition: '맑음', rainChance: 0 };
const toRec = (i) => {
  const c = PUBLIC_CLOSETS.find((x) => x.id === i.closetId);
  return { id: i.id, category: i.category, kind: i.kind, color: i.color, season: i.season, closet: c.name, theme: c.theme };
};

test('the style pool only holds wearable items from public, non-ad closets', () => {
  const pool = stylePool(['스트릿'], ['상의']);
  assert.ok(pool.items.length > 0 && pool.items.length <= 80);
  for (const it of pool.items) {
    const c = PUBLIC_CLOSETS.find((x) => x.id === it.closetId);
    assert.ok(c, `출처 옷장이 남아 있어야 해요: ${it.id}`);
    assert.notEqual(c.type, '광고');
    assert.ok(['아우터', '상의', '하의', '신발'].includes(it.category));
  }
  assert.ok(pool.items.some((it) => PUBLIC_CLOSETS.find((c) => c.id === it.closetId).theme === '스트릿'));
});

test('style mode prefers items from closets whose theme matches the user style', () => {
  const pool = stylePool(['스트릿'], []);
  const rec = ruleRecommend({ mode: 'style', items: pool.items.map(toRec), styles: ['스트릿'], interests: [], month: 12, weather });
  const themeOf = (id) => PUBLIC_CLOSETS.find((c) => c.items.some((i) => i.id === id)).theme;
  assert.equal(themeOf(rec.topId), '스트릿');
  assert.match(rec.basis, /추구미 스트릿/);
  assert.match(rec.reason, /공개 옷장/);
});

test('closet mode keeps the original basis and wording', () => {
  const pool = stylePool(['미니멀'], []);
  const rec = ruleRecommend({ items: pool.items.map(toRec), styles: ['미니멀'], interests: [], month: 12, weather, occasion: '출근' });
  assert.equal(rec.basis, '3°C 맑음 · 출근');
  assert.doesNotMatch(rec.reason, /공개 옷장/);
});
