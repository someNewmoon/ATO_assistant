const pack = new URL('../model-packs/kokoro-zh-int8-v1/', self.location.href);
const splitModel = new URL(self.location.href).searchParams.get('pack') === 'parts';
const model = new URL('model/onnx/model_int8.onnx', pack);
const voices = ['zm_009', 'zf_001', 'zm_029', 'zm_010'];
const fetchResource = self.fetch.bind(self);
const cacheStorage = self.caches?.open('ato-story-kokoro-zh-int8-v1').catch(() => null);
let engine;
let generation = 0;
let queue = Promise.resolve();

// Only the versioned model directory is reachable from inference.
self.fetch = async (input, options) => {
  let request = new Request(input, options);
  const path = new URL(request.url);
  if (path.origin === pack.origin && /^\/kokoro\/voices\/[a-z0-9_]+\.bin$/.test(path.pathname)) {
    request = new Request(new URL('voices/' + path.pathname.split('/').at(-1), pack), request);
  }
  if (!request.url.startsWith(pack.href) || request.method !== 'GET') throw new Error('Unexpected model request');
  const cache = await cacheStorage;
  const saved = await cache?.match(request).catch(() => null);
  if (saved) {
    if (request.url.endsWith('.onnx')) self.postMessage({ type: 'progress', status: 'cached' });
    return saved;
  }
  const response = splitModel && request.url === model.href
    ? await fetchModelParts(request.signal)
    : await fetchResource(request, { redirect: 'error' });
  if (response.ok && cache) void cache.put(request, response.clone()).catch(() => {});
  return response;
};

async function fetchModelParts(signal) {
  const options = { redirect: 'error', signal };
  const manifest = await fetchResource(model.href + '.json', options);
  if (!manifest.ok) throw new Error('音色包索引无法下载');
  const { parts, bytes } = await manifest.json();
  const partSize = 20 * 1024 * 1024;
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 256 * 1024 * 1024
      || parts !== Math.ceil(bytes / partSize)) {
    throw new Error('音色包索引无效');
  }

  let index = 0;
  let reader;
  let read = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      while (index < parts) {
        if (!reader) {
          const part = await fetchResource(model.href + '.' + index + '.bin', options);
          if (!part.ok || !part.body) throw new Error('音色包分片无法下载');
          reader = part.body.getReader();
          read = 0;
        }
        const { value, done } = await reader.read();
        if (!done) {
          read += value.byteLength;
          controller.enqueue(value);
          return;
        }
        if (read !== Math.min(partSize, bytes - index * partSize)) throw new Error('音色包分片大小有误');
        reader.releaseLock();
        reader = null;
        index += 1;
      }
      controller.close();
    },
    cancel(reason) {
      return reader?.cancel(reason);
    },
  });
  return new Response(stream, { headers: {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(bytes),
  } });
}

function loadModel() {
  engine ||= (async () => {
    const { KokoroTTS, env, PreTrainedTokenizer, StyleTextToSpeech2Model } = await import(new URL('engine.mjs', pack));
    env.allowLocalModels = true;
    env.localModelPath = pack.href;
    env.allowRemoteModels = false;
    env.useBrowserCache = false;
    const cores = navigator.hardwareConcurrency || 1;
    // Keep some CPU capacity available for the page and audio render thread.
    env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? (cores >= 12 ? 8 : Math.min(4, cores)) : 1;
    env.backends.onnx.wasm.wasmPaths = {
      mjs: new URL('ort/ort-wasm-simd-threaded.jsep.mjs', pack).href,
      wasm: new URL('ort/ort-wasm-simd-threaded.jsep.wasm', pack).href,
    };

    // The pack has no Hub file-list endpoint. Load its two tokenizer files explicitly.
    async function tokenizerFile(file) {
      const response = await fetch(new URL('model/' + file, pack));
      if (!response.ok) throw new Error('音色包缺少分词文件');
      return response.json();
    }
    const [model, tokenizer, config] = await Promise.all([
      StyleTextToSpeech2Model.from_pretrained('model', {
        dtype: 'int8',
        device: 'wasm',
        progress_callback: ({ status, file, loaded, total }) => {
          if (file?.endsWith('.onnx')) self.postMessage({ type: 'progress', status, loaded, total });
        },
      }),
      tokenizerFile('tokenizer.json'),
      tokenizerFile('tokenizer_config.json'),
    ]);
    return new KokoroTTS(model, new PreTrainedTokenizer(tokenizer, config));
  })().catch(error => {
    engine = null;
    throw error;
  });
  return engine;
}

function pcm16Wave({ audio, sampling_rate: rate }) {
  const samples = new ArrayBuffer(44 + audio.length * 2);
  const bytes = new Uint8Array(samples);
  const view = new DataView(samples);
  bytes.set([82, 73, 70, 70], 0); // RIFF
  view.setUint32(4, samples.byteLength - 8, true);
  bytes.set([87, 65, 86, 69, 102, 109, 116, 32], 8); // WAVEfmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // Linear PCM, mono
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set([100, 97, 116, 97], 36); // data
  view.setUint32(40, audio.length * 2, true);
  for (let i = 0; i < audio.length; i += 1) {
    view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, audio[i])) * 32767), true);
  }
  return new Blob([samples], { type: 'audio/wav' });
}

// Keep only locally generated clips. Keys are scoped to this model and voice revision.
const audioCache = self.caches?.open('ato-kokoro-zh-audio-v1').catch(() => null);
async function clipRequest(text, voice) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([voice, text])));
  const key = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return new Request(new URL('audio/' + key, pack));
}

async function rememberClip(cache, request, audio) {
  await cache.put(request, new Response(audio));
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - 96)).map(key => cache.delete(key)));
}

self.addEventListener('message', ({ data }) => {
  if (data.type === 'cancel') {
    generation = Math.max(generation, data.generation);
    return;
  }
  if (data.type !== 'synthesize') return;
  generation = Math.max(generation, data.generation);
  queue = queue.then(async () => {
    if (data.generation !== generation) return;
    try {
      const voice = voices[data.slot] || voices[0];
      const cache = await audioCache;
      const key = cache && await clipRequest(data.text, voice);
      const saved = key && await cache.match(key).then(response => response?.blob()).catch(() => null);
      if (data.generation !== generation) return;
      if (saved?.size > 44) {
        self.postMessage({ id: data.id, audio: saved, voice });
        return;
      }
      const synth = await loadModel();
      if (data.generation !== generation) return;
      // Exclude model download, initialization and time waiting behind a canceled request.
      const started = performance.now();
      const audio = await synth.generate(data.text, { voice });
      const synthesisSeconds = (performance.now() - started) / 1000;
      if (data.generation !== generation) return;
      const wav = pcm16Wave(audio);
      self.postMessage({
        id: data.id, audio: wav, voice, synthesisSeconds,
        audioSeconds: audio.audio.length / audio.sampling_rate,
      });
      if (key) await rememberClip(cache, key, wav).catch(() => {});
    } catch (error) {
      if (data.generation === generation) self.postMessage({ id: data.id, error: String(error?.message || error) });
    }
  });
});
