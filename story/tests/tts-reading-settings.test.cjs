const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "../..");
const html = fs.readFileSync(path.join(root, "story/index.html"), "utf8");
const app = fs.readFileSync(path.join(root, "story/assets/app.js"), "utf8");

test("阅读设置集中提供朗读方式、引擎配置和折叠的朗读记录", () => {
  const options = html.match(/id="storyReadingSettings"[\s\S]+?class="tts-diagnostics"[\s\S]+?<\/details>/)?.[0];
  assert.match(options, /id="ttsQuickConfig"/);
  assert.match(options, /id="ttsConfigButton"/);
  assert.match(options, /<details class="tts-diagnostics">\s*<summary>朗读记录<\/summary>/);
  assert.match(options, /id="ttsStatusBody"/);
  assert.match(app, /ttsUi\.configButton\.addEventListener\("click", openTtsConfigModal\)/);
  assert.doesNotMatch(app, /ttsStatusBox|ttsStatusToggle/);
});
