const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const source = readFileSync(path.join(__dirname, "../assets/device-tts.js"), "utf8");

function setup(rate = 1, lengths = [10, 10, 10, 10]) {
  const starts = [], active = new Set(), frames = new Map(), heard = [], states = [];
  let context, id = 0;
  let worker;
  let request;
  class Worker {
    constructor() { worker = this; }
    postMessage(message) { request = message; }
  }
  class AudioContext {
    constructor() {
      context = this;
      this.currentTime = 0;
    }
    async resume() {}
    async close() {}
    async decodeAudioData(duration) { return { duration }; }
    createBufferSource() {
      return {
        playbackRate: { value: 1 },
        connect() {},
        disconnect() {},
        stop() { active.delete(this); },
        start(when, offset) {
          active.add(this);
          starts.push({ when, offset, duration: this.buffer.duration, rate: this.playbackRate.value });
        },
      };
    }
  }
  const window = {
    ATO_STORY_DEVICE_DSP: { stretchBuffer: (_context, buffer, speed) => ({ duration: buffer.duration / speed }) },
    AudioContext, Worker, WebAssembly, location: { href: "http://localhost/story/" },
    requestAnimationFrame(callback) { frames.set(++id, callback); return id; },
    cancelAnimationFrame(frame) { frames.delete(frame); },
  };
  vm.runInNewContext(source, { window, URL, Worker });
  const device = window.ATO_STORY_DEVICE_TTS;
  const player = device.createPlayback({ rate, onClip: i => heard.push(i), onState: state => states.push(state) });
  player.setPlan(lengths.map(length => ({ text: "字".repeat(length), slot: 0 })));
  return {
    player, starts, active, heard, states,
    async measure(synthesisSeconds, audioSeconds) {
      const result = device.synthesize("字".repeat(10), 0);
      worker.onmessage({ data: { id: request.id, synthesisSeconds, audioSeconds } });
      await result;
    },
    append: duration => player.append({ async arrayBuffer() { return duration; } }),
    advance(time) {
      context.currentTime = time;
      const scheduled = Array.from(frames.values());
      frames.clear();
      scheduled.forEach(callback => callback());
    },
  };
}

test("先缓冲多句，再按同一个音频时钟无缝接入后台合成的下一句", async () => {
  const { player, append, starts, advance, heard, states } = setup();
  await append(2);
  await append(2);
  assert.equal(starts.length, 0);
  await append(2);
  assert.deepEqual(starts.map(clip => clip.when), [0.04, 2.04, 4.04]);
  advance(1);
  assert.deepEqual(heard, [0]);
  await append(3);
  player.end();
  assert.equal(starts[3].when, 6.04);
  advance(3);
  advance(5);
  advance(7);
  advance(10);
  assert.deepEqual(heard, [0, 1, 2, 3]);
  assert.deepEqual(states, []);
  assert.equal(await player.done, true);
});

test("缓冲见底后，最后一小段合成完成即可播完", async () => {
  const { player, append, starts, advance, states } = setup(2, [8, 15]);
  await append(11);
  assert.equal(starts.length, 1);
  advance(6);
  assert.deepEqual(states, ["buffering"]);
  await append(1);
  assert.equal(starts.length, 2);
  player.end();
  assert.equal(starts.at(-1).offset, 0);
  advance(7);
  assert.equal(await player.done, true);
});

test("实测合成跟得上时一段即播，长文合成偏慢时会多缓冲", async () => {
  const fast = setup(1, Array(8).fill(10));
  await fast.measure(0.5, 3);
  await fast.append(3);
  assert.equal(fast.starts.length, 1);
  fast.player.stop();

  const slow = setup(1.25, Array(8).fill(10));
  await slow.measure(4, 3);
  for (let i = 0; i < 2; i++) await slow.append(3);
  assert.equal(slow.starts.length, 0);
  await slow.append(3);
  assert.equal(slow.starts.length, 3);
  slow.player.stop();
});

test("首句足够覆盖紧接的短句时，后续长段不拖延起播", async () => {
  const sample = setup(1, [12, 4, 48]);
  await sample.measure(3, 3);
  await sample.append(3.5);
  assert.equal(sample.starts.length, 1);
  sample.player.stop();
});

test("合成持续慢于播放时，缓冲有上限并保留后台续合成", async () => {
  const slow = setup(1, Array(40).fill(10));
  await slow.measure(8, 3);
  for (let i = 0; i < 1; i++) await slow.append(3);
  assert.equal(slow.starts.length, 0);
  await slow.append(3);
  assert.equal(slow.starts.length, 2);
  slow.player.stop();
});

test("剩余文字与播放倍速都影响起播所需的音频时长", async () => {
  const long = setup(1, [10, 40]);
  const short = setup(1, [10, 4]);
  await long.measure(1.6, 3);
  await short.measure(1.6, 3);
  await long.append(3);
  await short.append(3);
  assert.equal(long.starts.length, 0);
  assert.equal(short.starts.length, 1);
  long.player.stop();
  short.player.stop();

  const fast = setup(2, Array(5).fill(10));
  await fast.measure(2, 3);
  await fast.append(3);
  await fast.append(3);
  assert.equal(fast.starts.length, 0);
  fast.player.setRate(1);
  assert.equal(fast.starts.length, 2);
  fast.player.stop();
});

test("暂停和切倍速保留已读位置，停止取消已经排程的音频", async () => {
  const { player, append, starts, advance, active } = setup();
  for (let i = 0; i < 3; i += 1) await append(10);
  advance(2.04);
  player.setPaused(true);
  assert.equal(active.size, 0);
  player.setRate(2);
  advance(5);
  assert.equal(starts.length, 3);
  player.setPaused(false);
  assert.deepEqual(starts[3], { when: 5.04, offset: 1, duration: 5, rate: 1 });
  assert.equal(starts[4].when, 9.04);
  player.stop();
  assert.equal(active.size, 0);
  assert.equal(await player.done, false);
});

test("所有倍速缩短 PCM 时间，同时保持原始声波基频", () => {
  const window = {};
  vm.runInNewContext(readFileSync(path.join(__dirname, "../assets/device-tts-dsp.js"), "utf8"), { window });
  const sampleRate = 48000;
  const frequency = 196;
  const input = {
    numberOfChannels: 1, length: sampleRate * 3, sampleRate,
    getChannelData: () => Float32Array.from({ length: sampleRate * 3 }, (_, index) =>
      Math.sin(2 * Math.PI * frequency * index / sampleRate)),
  };
  const context = {
    createBuffer: (_channels, length) => ({
      length,
      copyToChannel(samples) { this.samples = samples; },
    }),
  };
  const { stretchBuffer } = window.ATO_STORY_DEVICE_DSP;
  assert.equal(stretchBuffer(context, input, 1), input);
  for (const rate of [1.25, 1.5, 1.75, 2]) {
    const output = stretchBuffer(context, input, rate);
    assert.equal(output.length, Math.round(input.length / rate));
    const from = Math.round(0.15 * sampleRate);
    const to = output.length - from;
    let periods = 0;
    for (let index = from; index < to; index++) {
      if (output.samples[index - 1] < 0 && output.samples[index] >= 0) periods++;
    }
    assert.ok(Math.abs(periods * sampleRate / (to - from) - frequency) < 2);
  }
});

test("预热与朗读共享音频，同文不同声区分，跳转取消后仍可用已完成音频", async () => {
  const window = { location: { href: "http://localhost/story/" } };
  vm.runInNewContext(source, { window, URL });
  const device = window.ATO_STORY_DEVICE_TTS;
  const jobs = [];
  device.synthesize = (text, slot) => new Promise(resolve => jobs.push({ text, slot, resolve }));
  const warm = device.synthesizeCached("甲", 1);
  assert.equal(device.synthesizeCached("甲", 1), warm);
  const firstClip = {};
  jobs[0].resolve(firstClip);
  assert.equal(await warm, firstClip);
  assert.equal(device.hasCachedClip("甲", 1), true);
  assert.equal(device.hasCachedClip("甲", 2), false);
  const abandoned = device.synthesizeCached("甲", 2);
  device.cancel();
  const fresh = device.synthesizeCached("甲", 2);
  assert.notEqual(abandoned, fresh);
  jobs[1].resolve({});
  const secondClip = {};
  jobs[2].resolve(secondClip);
  assert.equal(await abandoned, null);
  assert.equal(await fresh, secondClip);
  assert.equal(await device.synthesizeCached("甲", 1), firstClip);
  assert.equal(await device.synthesizeCached("甲", 2), secondClip);
  assert.equal(jobs.length, 3);
});
