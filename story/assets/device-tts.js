(function (root) {
  const pack = new URL('./model-packs/kokoro-zh-int8-v1/', root.location.href);
  const workerUrl = new URL('./assets/device-tts-worker.js?v=6', root.location.href);
  if (root.ATO_STORY_PARTS?.deviceVoice) workerUrl.searchParams.set('pack', 'parts');
  const requests = new Map();
  const guides = new Map();
  const clipCache = new Map();
  const pendingClips = new Map();
  const recentClips = [];
  const fixedSynthesisSeconds = 0.2;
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
        if (data.synthesisSeconds > 0 && data.audioSeconds > 0) {
          recentClips.push({ units: request.units, synthesis: data.synthesisSeconds, audio: data.audioSeconds });
          if (recentClips.length > 10) recentClips.shift();
        }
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
      requests.set(id, { resolve, reject, units: speechUnits(text) });
      progress = onProgress;
      target.postMessage({ type: 'synthesize', text, slot, generation, id });
    });
  }

  function speechClipKey(text, slot) {
    return JSON.stringify([slot, text]);
  }

  function hasCachedClip(text, slot) {
    return clipCache.has(speechClipKey(text, slot));
  }

  function speechUnits(text) {
    const ideographs = text.match(/[\p{Script=Han}]/gu)?.length || 0;
    const letters = text.match(/[\p{L}\p{N}]/gu)?.length || 0;
    const pauses = text.match(/[，。！？；：、,.!?;:…]/gu)?.length || 0;
    return Math.max(1, ideographs + (letters - ideographs) * 0.55 + pauses * 1.2);
  }

  function reserveSeconds(plan, next, rate, rebuffered) {
    const observed = recentClips.reduce((sum, clip) => ({
      units: sum.units + clip.units,
      synthesis: sum.synthesis + Math.max(0.01, clip.synthesis - fixedSynthesisSeconds),
      audio: sum.audio + clip.audio,
    }), { units: 0, synthesis: 0, audio: 0 });
    const secondsPerUnit = observed.units ? observed.synthesis / observed.units : 0.24;
    const audioPerUnit = observed.units ? observed.audio / observed.units : 0.23;
    let synthTime = 0;
    let playTime = 0;
    let lead = 0;
    for (let index = next; index < plan.length; index++) {
      const { text, slot, units } = plan[index];
      if (!hasCachedClip(text, slot)) {
        synthTime += (fixedSynthesisSeconds + units * secondsPerUnit) * 1.05;
        // Each future clip must be ready before the end of the one before it.
        lead = Math.max(lead, synthTime - playTime);
      }
      playTime += units * audioPerUnit / rate;
    }
    if (!synthTime) return 0;
    // Start from the first clip when it can cover the next synthesis.
    // Keep a larger reserve for subsequent refills on slower devices.
    if (next === 1 && !rebuffered && observed.audio > 0 && plan[next]) {
      const following = plan[next];
      if (hasCachedClip(following.text, following.slot)) return 0;
      return Math.min(6, (fixedSynthesisSeconds + following.units * secondsPerUnit) * 1.05);
    }
    // If the device is far below real time, use a bounded lead and refill as needed.
    return Math.min(lead + (rebuffered ? 3 : 1), rebuffered ? 40 : 6);
  }

  function synthesizeCached(text, slot, onProgress) {
    const key = speechClipKey(text, slot);
    if (clipCache.has(key)) {
      const clip = clipCache.get(key);
      clipCache.delete(key);
      clipCache.set(key, clip);
      return Promise.resolve(clip);
    }
    const pending = pendingClips.get(key);
    if (pending) {
      if (onProgress) pending.onProgress = onProgress;
      return pending.promise;
    }

    const requestedGeneration = generation;
    const job = { onProgress };
    job.promise = root.ATO_STORY_DEVICE_TTS.synthesize(text, slot, data => job.onProgress?.(data))
      .then(clip => {
        if (!clip || requestedGeneration !== generation) return null;
        clipCache.set(key, clip);
        if (clipCache.size > 36) clipCache.delete(clipCache.keys().next().value);
        return clip;
      }).finally(() => {
        if (pendingClips.get(key) === job) pendingClips.delete(key);
      });
    pendingClips.set(key, job);
    return job.promise;
  }

  function cancel() {
    generation += 1;
    worker?.postMessage({ type: 'cancel', generation });
    for (const request of requests.values()) request.resolve(null);
    requests.clear();
    pendingClips.clear();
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

  function createPlayback({ rate: initialRate, onClip, onState }) {
    const Context = root.AudioContext || root.webkitAudioContext;
    if (!Context) throw new Error('此浏览器不支持连续音频播放');
    const context = new Context();
    // Unlock audio during the Read gesture, before waiting for any synthesis.
    const unlocked = context.resume();
    void unlocked.catch(() => {});
    const clips = [];
    const scheduled = new Set();
    let duration = 0;
    let offset = 0;
    let clock = null;
    let rate = initialRate;
    let playingClip = 0;
    let highlighted = -1;
    let nextToSchedule = 0;
    let needsReserve = true;
    let rebuffered = false;
    let plan = [];
    let paused = false;
    let complete = false;
    let closed = false;
    let frame = 0;
    let finish;
    const done = new Promise(resolve => { finish = resolve; });

    const position = () => clock === null ? offset : offset + Math.max(0, context.currentTime - clock) * rate;

    function halt(at) {
      offset = at;
      clock = null;
      root.cancelAnimationFrame(frame);
      frame = 0;
      for (const node of scheduled) {
        node.onended = null;
        node.stop();
        node.disconnect();
      }
      scheduled.clear();
      nextToSchedule = playingClip;
    }

    function stop(played = false) {
      if (closed) return;
      closed = true;
      halt(0);
      clips.length = 0;
      void context.close().catch(() => {});
      finish(played);
    }

    function update() {
      if (closed || clock === null || context.currentTime < clock) return;
      const current = position();
      while (playingClip < clips.length && current >= clips[playingClip].end) {
        clips[playingClip].buffer = null;
        clips[playingClip].rendered = null;
        playingClip += 1;
      }
      if (playingClip === clips.length) {
        if (complete) return stop(true);
        halt(duration);
        needsReserve = true;
        rebuffered = true;
        onState('buffering');
        return;
      }
      if (highlighted !== playingClip) {
        highlighted = playingClip;
        onClip(playingClip);
      }
    }

    function tick() {
      frame = 0;
      update();
      if (clock !== null) frame = root.requestAnimationFrame(tick);
    }

    function renderPending() {
      for (let index = nextToSchedule; index < clips.length; index++) {
        const clip = clips[index];
        if (clip.rendered?.rate !== rate) {
          clip.rendered = { rate, buffer: root.ATO_STORY_DEVICE_DSP.stretchBuffer(context, clip.buffer, rate) };
        }
      }
    }

    function schedule() {
      for (; nextToSchedule < clips.length; nextToSchedule += 1) {
        const clip = clips[nextToSchedule];
        const node = context.createBufferSource();
        node.buffer = clip.rendered.buffer;
        node.connect(context.destination);
        scheduled.add(node);
        node.onended = () => {
          scheduled.delete(node);
          node.disconnect();
          update();
        };
        node.start(clock + Math.max(0, clip.start - offset) / rate, Math.max(0, offset - clip.start) / rate);
      }
    }

    function play() {
      if (paused || closed) return;
      if (clock === null) {
        const remaining = duration - offset;
        if (remaining <= 0) {
          if (complete) stop(true);
          return;
        }
        if (needsReserve && !complete && remaining / rate < reserveSeconds(plan, clips.length, rate, rebuffered)) return;
        needsReserve = false;
        renderPending();
        clock = context.currentTime + 0.04;
        schedule();
        frame = root.requestAnimationFrame(tick);
      } else {
        renderPending();
        schedule();
      }
    }

    function setPlan(chunks) {
      plan = chunks.map(({ text, slot }) => ({ text, slot, units: speechUnits(text) }));
    }

    async function append(blob) {
      await unlocked;
      if (closed) return;
      const buffer = await context.decodeAudioData(await blob.arrayBuffer());
      if (closed) return;
      // Check the old end before increasing duration so a real underrun can rebuffer.
      update();
      const start = duration;
      duration += buffer.duration;
      clips.push({ buffer, start, end: duration });
      play();
    }

    function end() {
      complete = true;
      update();
      play();
    }

    function setPaused(value) {
      paused = value;
      if (value) {
        update();
        if (clock !== null) halt(Math.min(position(), duration));
      } else {
        play();
        if (clock === null) {
          if (!closed) onState('buffering');
        } else if (highlighted === playingClip) {
          onClip(playingClip);
        }
      }
    }

    function setRate(value) {
      update();
      if (clock !== null) halt(Math.min(position(), duration));
      rate = value;
      play();
    }

    return { append, end, setPlan, setPaused, setRate, stop, done };
  }

  root.ATO_STORY_DEVICE_TTS = { synthesize, synthesizeCached, cancel, guide, segments, hasCachedModel,
    isWarm: () => packUsed, hasCachedClip, createPlayback };
})(window);
