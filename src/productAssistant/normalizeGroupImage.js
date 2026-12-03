import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fingerprintPhoto } from './nightPhotoFingerprint.js';
const execute = promisify(execFile);
const worker = fileURLToPath(new URL('./heicDecodeWorker.js', import.meta.url));

export function isHeic(bytes) {
  return bytes?.length >= 16 && bytes.toString('ascii', 4, 8) === 'ftyp' &&
    ['heic', 'heix', 'mif1'].includes(bytes.toString('ascii', 8, 12));
}

export async function normalizeGroupImage(image, { dataDir } = {}) {
  if (!isHeic(image.bytes)) return image;
  if (!dataDir || image.bytes.length > 12 * 1024 * 1024) throw new Error('Unsupported HEIC storage or size');
  const sourceSha256 = createHash('sha256').update(image.bytes).digest('hex');
  const dir = join(dataDir, 'night-content', 'originals', sourceSha256);
  await mkdir(dir, { recursive: true });
  const original = join(dir, 'original.heic');
  try { await writeFile(original, image.bytes, { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (!(await readFile(original)).equals(image.bytes)) throw new Error('Original HEIC checksum mismatch');
  const target = join(dir, 'converted-v1.jpg');
  let bytes;
  try { bytes = await readFile(target); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await execute(process.execPath, ['--max-old-space-size=384', worker, original, temporary],
        { timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 16384 });
      bytes = await readFile(temporary);
      fingerprintPhoto(bytes);
      await rename(temporary, target);
    } finally { await rm(temporary, { force: true }); }
  }
  fingerprintPhoto(bytes);
  return { ...image, bytes, contentType: 'image/jpeg',
    dataUrl: `data:image/jpeg;base64,${bytes.toString('base64')}`,
    conversion: { format: 'HEIC', sourceSha256, originalPath: original, version: 1 } };
}
