import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { isHeic, normalizeGroupImage } from '../src/productAssistant/normalizeGroupImage.js';
const broken = Buffer.from('0000ftypheic0000invalid');
test('HEIC detection uses bytes, not an extension or MIME label', async () => {
  assert.equal(isHeic(broken), true);
  assert.equal(isHeic(Buffer.from('0000ftypqt  0000')), false);
  const jpg = { bytes: Buffer.from([255,216,255]), contentType:'image/jpeg', sourceFilePath:'renamed.heic' };
  assert.equal(await normalizeGroupImage(jpg), jpg);
});
test('invalid HEIC preserves original and fails before returning a usable photo', async t => {
  const dataDir=await mkdtemp(join(tmpdir(),'heic-test-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  await assert.rejects(normalizeGroupImage({bytes:broken},{dataDir}));
  const hash=createHash('sha256').update(broken).digest('hex');
  assert.deepEqual(await readFile(join(dataDir,'night-content','originals',hash,'original.heic')),broken);
});
test('oversized HEIC and missing storage fail closed',async()=>{
  await assert.rejects(normalizeGroupImage({bytes:broken}),/storage or size/);
  const bytes=Buffer.alloc(12*1024*1024+1); broken.copy(bytes);
  await assert.rejects(normalizeGroupImage({bytes},{dataDir:'/unused'}),/storage or size/);
});
