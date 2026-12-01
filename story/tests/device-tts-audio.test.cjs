const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const source = readFileSync(path.join(__dirname, "../assets/device-tts.js"), "utf8");
const window = { location: { href: "http://localhost/story/" } };
vm.runInNewContext(source, { window, URL, Blob });
const { joinAudio } = window.ATO_STORY_DEVICE_TTS;

function pcm(samples, rate = 4) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.length * 2, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length * 2, 40);
  const payload = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => payload.writeInt16LE(sample, index * 2));
  return new Blob([header, payload], { type: "audio/wav" });
}

test("整段音轨保留音频顺序、连续采样和高亮起始时间", async () => {
  const { audio, starts } = await joinAudio([pcm([-6, 3]), pcm([23]), pcm([4, 5])]);
  assert.deepEqual(Array.from(starts), [0, 0.5, 0.75]);
  const track = Buffer.from(await audio.arrayBuffer());
  assert.equal(track.length, 54);
  assert.equal(track.readUInt32LE(4), 46);
  assert.equal(track.readUInt32LE(40), 10);
  assert.deepEqual([44, 46, 48, 50, 52].map(offset => track.readInt16LE(offset)), [-6, 3, 23, 4, 5]);
});

test("拒绝混合采样率与不完整音段", async () => {
  await assert.rejects(joinAudio([pcm([2], 4), pcm([3], 5)]), /格式不一致/);
  await assert.rejects(joinAudio([new Blob(["bad"])]), /格式不完整/);
});
