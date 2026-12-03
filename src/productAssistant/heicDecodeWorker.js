import { readFile, writeFile } from 'node:fs/promises';
import decode from 'heic-decode';
import jpeg from 'jpeg-js';

// Run in a bounded child process, never in the Telegram polling event loop.
try {
  const images = await decode.all({ buffer: await readFile(process.argv[2]) });
  try {
    if (images.length !== 1) throw new Error('HEIC needs single-image selection');
    const image = images[0];
    if (image.width < 32 || image.height < 32 || image.width * image.height > 16000000) {
      throw new Error('Unsupported HEIC resolution');
    }
    const decoded = await image.decode();
    const bytes = jpeg.encode(decoded, 95).data;
    if (bytes.length > 12 * 1024 * 1024) throw new Error('Converted JPEG too large');
    await writeFile(process.argv[3], bytes, { flag: 'wx', mode: 0o600 });
  } finally { images.dispose(); }
} catch {
  console.error('HEIC conversion failed; manual review required');
  process.exitCode = 1;
}
