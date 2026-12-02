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
        const stats = cue.evasion(boss + '_AI_' + tier + '_00' + i + '.jpg');
        assert.ok(stats.dice >= 2 && stats.dice <= 5 && stats.difficulty >= 6 && stats.difficulty <= 11);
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

test('current card evasion uses the printed pips and only applicable battle markers', () => {
  const src = 'ps/HERMESIAN_PURSUER/HERMESIAN_PURSUER_AI_I_005.jpg';
  const { condition, ...stats } = cue.evasion(src);
  assert.match(condition, /命运 Ψ 达到 3.*额外加 1 枚/);
  assert.deepEqual(stats, { baseDice: 3, baseDifficulty: 8, dice: 3, difficulty: 8 });
  const tokens = [
    { file: 'ED+.png', count: 2 }, { file: 'ED-.png', count: 1 }, { file: 'ps-.png', count: 2 },
    { file: 'ps+.png', count: 1 }, { file: 'HT+.png', count: 3 }, { file: 'ED+.png', count: 5, perHit: true },
  ];
  assert.deepEqual({ ...cue.evasion(src, tokens) }, { baseDice: 3, baseDifficulty: 8, dice: 4, difficulty: 7, condition });
  assert.equal(cue.evasion(src, [{ file: 'ED-.png', count: 4 }]).dice, 1);
  assert.equal(cue.evasion('HERMESIAN_PURSUER_AI_III_003.jpg').difficulty, 11);
  assert.equal(cue.evasion('LABYRINTHAUROS_SIGNATURE_X_001.jpg').dice, 2);
  for (const card of ['HERMESIAN_PURSUER_AI_I_BACK.jpg', 'MIDASCORE_AI_III_001.jpg', 'HEKATON_BP_I_001.jpg']) {
    assert.equal(cue.evasion(card), null);
  }
});

test('Ichor Eruption displays both furthest-target clauses from AR0589', () => {
  const card = cue('ps/HERMESIAN_PURSUER/HERMESIAN_PURSUER_AI_II_005.jpg');
  assert.deepEqual(Array.from(card.conditions), ['前方范围内最远的泰坦', '视线内范围内最远的泰坦']);
});
