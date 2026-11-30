// Explicit opt-in: this script calls paid AI APIs. Never run it as a unit test.
// node tests/api-smoke.mjs http://localhost:3000 /tmp/closet-api-verification
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';

const base = process.argv[2];
const output = process.argv[3];
if (!base || !output) throw new Error('Provide a server URL and a local output directory. Paid API calls will run.');
await fs.mkdir(output, { recursive: true });
const results = [];
async function check(name, endpoint, body, validate) {
  const start = Date.now();
  const response = await fetch(new URL(endpoint, base), {
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(180_000),
  });
  const data = await response.json();
  const record = { name, status: response.status, seconds: (Date.now() - start) / 1000 };
  for (const field of ['image', 'productPhoto']) {
    if (data[field]?.startsWith('data:image/')) {
      const [, ext, bytes] = data[field].match(/^data:image\/(\w+);base64,(.*)$/s);
      const filename = `${name}-${field}.${ext}`;
      await fs.writeFile(path.join(output, filename), Buffer.from(bytes, 'base64'));
      data[field] = filename;
    }
  }
  record.response = data;
  try { validate(response.status, data); record.pass = true; }
  catch (error) { record.pass = false; record.failure = error.message; }
  results.push(record);
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(record));
  return data;
}
const items = [
  ['outer', '아우터', '패딩', '블랙', 'puffer.webp'],
  ['top', '상의', '니트', '아이보리', 'sweater.webp'],
  ['bottom', '하의', '슬랙스', '차콜', 'slacks.webp'],
  ['shoes', '신발', '스니커즈', '화이트', 'sneakers.webp'],
  ['top-alt', '상의', '맨투맨', '네이비', 'sweater.webp'],
  ['bottom-alt', '하의', '청바지', '블루', 'slacks.webp'],
].map(([id, category, kind, color, photo]) => ({ id, category, kind, color, photo, season: '겨울' }));
const recBody = { items, styles: ['미니멀'], interests: [], month: 11, occasion: '출근', weather: { temp: 3, feels: 0, min: -2, max: 8, condition: '맑음', rainChance: 0 } };
const validRec = (status, data) => {
  assert.equal(status, 200); assert.equal(data.source, 'openai');
  for (const slot of ['outer', 'top', 'bottom', 'shoes']) {
    if (data[`${slot}Id`]) assert.ok(items.some((item) => item.id === data[`${slot}Id`]));
  }
};
await check('weather', '/api/weather', undefined, (s, d) => { assert.equal(s, 200); assert.equal(typeof d.temp, 'number'); });
const rec = await check('recommend-work', '/api/recommend', recBody, validRec);
await check('recommend-exercise', '/api/recommend', { ...recBody, occasion: '운동' }, validRec);
const avoid = [rec.outerId, rec.topId, rec.bottomId, rec.shoesId].filter(Boolean);
await check('recommend-another', '/api/recommend', { ...recBody, avoid }, (s, d) => {
  validRec(s, d); assert.ok(d.topId !== rec.topId || d.bottomId !== rec.bottomId);
});
await check('recommend-reference', '/api/recommend', {
  ...recBody, reference: { name: '참고 옷장', theme: '미니멀', items: [{ category: '상의', kind: '니트', color: '아이보리' }] },
}, validRec);
for (const item of items.slice(0, 3)) {
  const bytes = await fs.readFile(new URL(`../public/looks/${item.photo}`, import.meta.url));
  await check(`analyze-${item.id}`, '/api/analyze', { image: `data:image/webp;base64,${bytes.toString('base64')}` }, (s, d) => {
    assert.equal(s, 200); assert.equal(d.source, 'openai'); assert.ok(d.productPhoto); assert.equal(d.category, item.category);
  });
}
// A blank image should be rejected as non-clothing.
function pngChunk(type, data) {
  const payload = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of payload) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
  size.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, payload, checksum]);
}
const header = Buffer.alloc(13);
header.writeUInt32BE(256, 0); header.writeUInt32BE(256, 4); header[8] = 8; header[9] = 2;
const pixels = Buffer.alloc(256 * (1 + 256 * 3), 255);
for (let row = 0; row < 256; row++) pixels[row * (1 + 256 * 3)] = 0;
const blank = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
  pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0)),
]).toString('base64');
await check('non-clothing', '/api/analyze', { image: `data:image/png;base64,${blank}` }, (s) => assert.equal(s, 422));
const parts = items.slice(0, 4).map((i) => ({ slot: i.category, name: `${i.color} ${i.kind}`, photo: `/looks/${i.photo}` }));
for (const weight of [50, 80, 110]) {
  await check(`tryon-${weight}kg`, '/api/tryon', { parts, body: { height: 170, weight, build: '보통' } }, (s, d) => {
    assert.equal(s, 200); assert.ok(d.image);
  });
}
if (results.some((r) => !r.pass)) process.exitCode = 1;
