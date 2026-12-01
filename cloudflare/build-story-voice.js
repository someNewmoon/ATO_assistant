import { copyFile, lstat, mkdir, open, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const version = 'kokoro-zh-int8-v1';
const model = 'model/onnx/model_int8.onnx';
const partSize = 20 * 1024 * 1024;

export async function buildStoryVoice(staging, source) {
  const dest = join(staging, 'story/model-packs', version);
  const files = [
    'engine.mjs', 'model/config.json', 'model/tokenizer.json', 'model/tokenizer_config.json',
    'ort/ort-wasm-simd-threaded.jsep.mjs', 'ort/ort-wasm-simd-threaded.jsep.wasm',
    ...['zf_001', 'zm_009', 'zm_010', 'zm_029'].map(name => 'voices/' + name + '.bin'),
    ...[1, 2, 3, 4, 5].map(cycle => 'roles-c' + cycle + '.json'),
    ...['kokoro-js', 'onnxruntime', 'phonemizer', 'pinyin-pro', 'transformers-js'].map(name => 'LICENSE-' + name + '.txt'),
    'NOTICE-kokoro-model.md',
  ];
  for (const path of files) {
    const from = join(source, path);
    const info = await lstat(from);
    if (!info.isFile() || !info.size || info.size > 25 * 1024 * 1024) {
      throw new Error('Invalid story voice asset: ' + path);
    }
    const to = join(dest, path);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
  }
  const path = join(dest, model);
  await mkdir(dirname(path), { recursive: true });
  const file = await open(join(source, model), 'r');
  let bytes;
  let parts = 0;
  try {
    const metadata = await file.stat();
    bytes = metadata.size;
    if (!metadata.isFile() || !bytes || bytes > 256 * 1024 * 1024) throw new Error('Invalid story voice model');
    for (let offset = 0; offset < bytes; offset += partSize) {
      const chunk = Buffer.alloc(Math.min(partSize, bytes - offset));
      let read = 0;
      while (read < chunk.length) {
        const result = await file.read(chunk, read, chunk.length - read, offset + read);
        if (!result.bytesRead) throw new Error('Incomplete story voice model');
        read += result.bytesRead;
      }
      await writeFile(path + '.' + parts++ + '.bin', chunk);
    }
  } finally {
    await file.close();
  }
  await writeFile(path + '.json', JSON.stringify({ bytes, parts }));
  return files.length + parts + 1;
}
