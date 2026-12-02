const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ai-card-cues.js'), 'utf8'), { window });
const cue = window.ATO_AI_CARD_CUE;

test('each regular Cycle I front and signature has a title and ordered conditions, backs stay concealed', () => {
  for (const boss of ['HEKATON', 'LABYRINTHAUROS', 'HERMESIAN_PURSUER', 'ALPHA_TEMENOS']) {
    for (const tier of ['I', 'II', 'III']) {
      for (let i = 1; i <= 6; i++) {
        const card = cue('ps/' + boss + '/' + boss + '_AI_' + tier + '_00' + i + '.jpg');
        assert.ok(card.name && card.conditions.length);
      }
      assert.equal(cue(boss + '_AI_' + tier + '_BACK.jpg'), null);
    }
    assert.ok(cue(boss + '_SIGNATURE_X_001.jpg'));
    assert.equal(cue(boss + '_SIGNATURE_X_001_BACK.jpg'), null);
    assert.equal(cue(boss + '_BP_I_001.jpg'), null);
  }
});

test('Pincer Thrust retains both printed target choices, even when the priority token points elsewhere', () => {
  const card = cue('ps/HERMESIAN_PURSUER/HERMESIAN_PURSUER_AI_I_002.jpg');
  assert.equal(card.name, '尖螯穿刺');
  assert.deepEqual(Array.from(card.conditions), ['前方范围内最近的泰坦', '视线内范围内最近的泰坦']);
});
