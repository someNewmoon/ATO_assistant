(function (root) {
  const pack = new URL('./model-packs/kokoro-zh-int8-v1/', root.location.href);
  const workerUrl = new URL('./assets/device-tts-worker.js?v=2', root.location.href);
  const requests = new Map();
  const guides = new Map();
  let worker;
  let generation = 0;
  let counter = 0;
  let progress;
  let packUsed = false;

  function getWorker() {
    if (worker) return worker;
    if (!root.Worker || !root.WebAssembly) throw new Error('此浏览器不支持本机语音合成');
    worker = new Worker(workerUrl, { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        progress?.(data);
        return;
      }
      const request = requests.get(data.id);
      if (!request) return;
      requests.delete(data.id);
      if (data.error) request.reject(new Error(data.error));
      else {
        packUsed = true;
        request.resolve(data.audio);
      }
    };
    worker.onerror = () => {
      worker?.terminate();
      worker = null;
      for (const request of requests.values()) request.reject(new Error('语音工作线程无法启动'));
      requests.clear();
    };
    return worker;
  }

  function synthesize(text, slot, onProgress) {
    return new Promise((resolve, reject) => {
      const target = getWorker();
      const id = ++counter;
      requests.set(id, { resolve, reject });
      progress = onProgress;
      target.postMessage({ type: 'synthesize', text, slot, generation, id });
    });
  }

  function cancel() {
    generation += 1;
    worker?.postMessage({ type: 'cancel', generation });
    for (const request of requests.values()) request.resolve(null);
    requests.clear();
    progress = null;
  }

  function guide(cycle) {
    if (!/^c[1-5]$/.test(cycle)) return Promise.resolve(null);
    if (!guides.has(cycle)) {
      const abort = new AbortController();
      const timeout = root.setTimeout(() => abort.abort(), 6000);
      guides.set(cycle, fetch(new URL('roles-' + cycle + '.json', pack), { redirect: 'error', signal: abort.signal })
        .then(response => response.ok ? response.json() : null)
        .catch(() => null)
        .finally(() => root.clearTimeout(timeout)));
    }
    return guides.get(cycle);
  }

  async function hasCachedModel() {
    if (packUsed) return true;
    try {
      return Boolean(await root.caches?.match(new URL('model/onnx/model_int8.onnx', pack), {
        cacheName: 'ato-story-kokoro-zh-int8-v1',
      }));
    } catch {
      return false;
    }
  }

  function segments(text, spans, excerpt) {
    const [from, to] = excerpt || [0, text.length];
    const result = [];
    let position = from;
    for (const [start, end, slot] of spans) {
      if (!Number.isInteger(start) || !Number.isInteger(end) || !Number.isInteger(slot)
          || start < position || end > to || end <= start || slot < 1 || slot > 3) continue;
      if (start > position) result.push({ text: text.slice(position, start), slot: 0 });
      result.push({ text: text.slice(start + 1, end - 1), slot });
      position = end;
    }
    if (position < to) result.push({ text: text.slice(position, to), slot: 0 });
    return result;
  }

  async function joinAudio(clips) {
    // The Worker emits canonical 44-byte PCM16 mono WAV headers.
    const headerSize = 44;
    const headers = await Promise.all(clips.map(clip => clip.slice(0, headerSize).arrayBuffer()));
    const starts = [];
    let header, sampleRate, dataSize = 0;
    for (const [index, bytes] of headers.entries()) {
      if (bytes.byteLength !== headerSize) throw new Error('本机音频格式不完整');
      const view = new DataView(bytes);
      const rate = view.getUint32(24, true);
      const length = clips[index].size - headerSize;
      if (!rate || (sampleRate && sampleRate !== rate) || length <= 0 || length % 2
          || view.getUint32(36) !== 0x64617461 || view.getUint32(40, true) !== length
          || view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1 || view.getUint16(34, true) !== 16) {
        throw new Error('本机音频格式不一致');
      }
      header ||= view;
      sampleRate ||= rate;
      starts.push(dataSize / (sampleRate * 2));
      dataSize += length;
    }
    if (!header || dataSize > 0xffffffff - 36) throw new Error('本机音轨长度无效');
    header.setUint32(4, dataSize + 36, true);
    header.setUint32(40, dataSize, true);
    const audio = new Blob([header.buffer, ...clips.map(clip => clip.slice(headerSize))], { type: 'audio/wav' });
    return { audio, starts };
  }

  root.ATO_STORY_DEVICE_TTS = { synthesize, cancel, guide, segments, hasCachedModel, joinAudio };
})(window);
