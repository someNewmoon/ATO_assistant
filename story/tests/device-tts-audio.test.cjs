const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const source = readFileSync(path.join(__dirname, "../assets/device-tts.js"), "utf8");

function setup(rate = 1) {
  const starts = [], active = new Set(), frames = new Map(), heard = [], states = [];
  let context, id = 0;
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
    AudioContext, location: { href: "http://localhost/story/" },
    requestAnimationFrame(callback) { frames.set(++id, callback); return id; },
    cancelAnimationFrame(frame) { frames.delete(frame); },
  };
  vm.runInNewContext(source, { window, URL });
  const player = window.ATO_STORY_DEVICE_TTS.createPlayback({ rate, onClip: i => heard.push(i), onState: state => states.push(state) });
  return {
    player, starts, active, heard, states,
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
  await append(10);
  await append(10);
  assert.equal(starts.length, 0);
  await append(10);
  assert.deepEqual(starts.map(clip => clip.when), [0.04, 10.04, 20.04]);
  advance(1);
  assert.deepEqual(heard, [0]);
  await append(3);
  player.end();
  assert.equal(starts[3].when, 30.04);
  advance(11);
  advance(21);
  advance(31);
  advance(34);
  assert.deepEqual(heard, [0, 1, 2, 3]);
  assert.deepEqual(states, []);
  assert.equal(await player.done, true);
});

test("短音频只需缓冲到话语结束，缓冲见底后也能播放最后一句", async () => {
  const { player, append, starts, advance, states } = setup();
  for (let i = 0; i < 6; i += 1) await append(1);
  advance(6.1);
  assert.deepEqual(states, ["buffering"]);
  await append(1);
  assert.equal(starts.length, 6);
  player.end();
  assert.equal(starts.length, 7);
  assert.equal(starts.at(-1).offset, 0);
  advance(8);
  assert.equal(await player.done, true);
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
  assert.deepEqual(starts[3], { when: 5.04, offset: 2, duration: 10, rate: 2 });
  assert.equal(starts[4].when, 9.04);
  player.stop();
  assert.equal(active.size, 0);
  assert.equal(await player.done, false);
});
