const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'aibp/index.html'), 'utf8').replace(/\r\n/g, '\n');
function harness(apostle = 'HEKATON') {
  const element = () => {
    const selectors = new Map();
    return {
      style: {}, dataset: {}, children: [], listeners: {}, innerHTML: '', value: '',
      classList: { contains: () => false },
      appendChild(child) { this.children.push(child); },
      addEventListener(type, listener) { this.listeners[type] = listener; },
      querySelector(selector) {
        if (!selectors.has(selector)) selectors.set(selector, element());
        return selectors.get(selector);
      },
      querySelectorAll: () => [],
      insertAdjacentHTML(position, text) { this.innerHTML += text; },
      showModal() { this.open = true; }, close() { this.open = false; },
    };
  };
  const ctx = vm.createContext({
    console, currentApostle: apostle, apostleLevelOverrides: {}, recordApostleLevels: {},
    roomBattleLevel: null, theatreBattle: null,
    fixedLevelOneApostles: new Set(), maxApostleLevel: 9,
    piles: { [apostle]: { BP: {
      deck: [{ type: 'BP', level: 'III', index: 1 }], discard: [],
      damage: [{ type: 'BP', level: 'I', index: 1 }], damage1: [], damage2: [],
    } } },
    document: {
      readyState: 'complete', head: element(), body: element(), createElement: element,
      getElementById: () => null, querySelector: () => element(),
    },
    localStorage: { getItem: () => ctx.localRecord ? JSON.stringify(ctx.localRecord) : null },
    cardSrc: () => '', alerts: [], alert: message => ctx.alerts.push(message),
  });
  ctx.window = ctx;
  for (const name of ['apostleLevelFor', 'currentApostleLevel']) {
    vm.runInContext(html.match(new RegExp('^    function ' + name + '\\([^]*?^    }', 'm'))[0], ctx);
  }
  for (const file of ['aibp/ps/other/resouce/bp_resource_map.js', 'aibp/ps/other/resouce/bp_resource_map_c1_c3.js',
    'aibp/ps/other/resouce/bp_resource_map_c4_c5.js', 'aibp/bp_loot_calculator_addon.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), ctx);
  }
  return ctx;
}

test('record level controls automatic loot despite a different battle level and BP tier', () => {
  const ctx = harness();
  ctx.apostleLevelOverrides.HEKATON = 1;
  ctx.recordApostleLevels.HEKATON = 3;
  const result = ctx.AIBP_calculateBpLoot({ recordMultiplier: 3 });
  assert.equal(result.multiplier, 3);
  assert.equal(result.multiplierSource, 'record');
  assert.equal(result.totals.RA, 6);
  assert.equal(result.details.levelBonus[0].resource.RA, 3);
});

test('loot can use the cached record level without reading the battle override', () => {
  const ctx = harness();
  ctx.apostleLevelOverrides.HEKATON = 1;
  ctx.recordApostleLevels.HEKATON = 4;
  const result = ctx.AIBP_calculateBpLoot();
  assert.equal(result.multiplier, 4);
  assert.equal(result.totals.RA, 16, 'BP resource 1 × level 4, plus the printed 12 ambrosia');
  assert.equal(result.details.levelBonus[0].resource.RA, 12);
  assert.equal(result.multiplierSource, 'record');
});

test('an explicit loot multiplier overrides the record and battle levels', () => {
  const ctx = harness();
  ctx.apostleLevelOverrides.HEKATON = 1;
  const result = ctx.AIBP_calculateBpLoot({ multiplier: 2, recordMultiplier: 3 });
  assert.equal(result.multiplier, 2);
  assert.equal(result.multiplierSource, 'manual');
  assert.equal(result.totals.RA, 2);
});

test('missing record levels default to 1 without inferring from battle levels or BP tiers', () => {
  const ctx = harness();
  ctx.apostleLevelOverrides.HEKATON = 9;
  assert.equal(ctx.AIBP_calculateBpLoot({ recordMultiplier: 2 }).multiplier, 2);
  const result = ctx.AIBP_calculateBpLoot();
  assert.equal(result.multiplier, 1);
  assert.equal(result.multiplierSource, 'default');
  assert.equal(result.totals.RA, 1);
});

// Panel resource columns, independently checked against all ten ordinary Boss
// cards. P55 awards the fixed bonus only at III/IV; V–IX print no such column.
const panelAmbrosia = [
  ['HEKATON', 'RA'], ['LABYRINTHAUROS', 'RA'],
  ['CHIMERA_METASTASIOS', 'UA'], ['CYCLONUS', 'UA'],
  ['HYPERTIME_ORACLE', 'FA'], ['ICARIAN_HARPY', 'FA'],
  ['MIDASCORE', 'mutableAmbrosia'], ['DEMIDJINN', 'mutableAmbrosia'],
  ['DRAGON_OF_PHOBOS', 'oxidizedAmbrosia'], ['MEDUKETOS', 'oxidizedAmbrosia'],
];
for (const [apostle, resource] of panelAmbrosia) {
  test(`${apostle}: the record level adds its printed ambrosia once, without inheriting another level`, () => {
    const ctx = harness(apostle);
    const cardResource = ctx.AIBP_BP_RESOURCE_MAP[apostle][`${apostle}_BP_I_001.jpg`];
    for (let level = 1; level <= 9; level++) {
      ctx.recordApostleLevels[apostle] = level;
      ctx.apostleLevelOverrides[apostle] = level === 1 ? 9 : 1;
      const extra = level === 3 ? 3 : level === 4 ? 12 : 0;
      const result = ctx.AIBP_calculateBpLoot();
      assert.equal(result.multiplier, level);
      assert.equal(result.multiplierSource, 'record');
      assert.equal(result.totals[resource] || 0, (cardResource[resource] || 0) * level + extra, `level ${level}`);
      assert.equal(result.details.levelBonus.length, extra ? 1 : 0, `level ${level}`);
      if (extra) {
        assert.equal(result.details.levelBonus[0].resource[resource], extra);
        assert.equal(result.details.levelBonus[0].multiplier, 1, 'the panel bonus is not multiplied again');
      }
    }
  });
}

function recordResponse(record) {
  return { status: 200, ok: true, json: async () => ({ ok: true, user: { id: 'owner' }, campaign: {
    sections: { dashboard: { activeProfileId: 'A', profiles: { A: { activeCycleId: 'c1' } } },
      record: { users: { A: record } } }, sectionRevisions: { record: 1 },
  } }) };
}
function lootDialog(ctx) {
  return ctx.document.body.children.find(child => child.id === 'bpLootDialog');
}

test('opening and reopening loot fetches the latest record level; manual edits still control recalculation', async () => {
  const ctx = harness();
  ctx.apostleLevelOverrides.HEKATON = 1;
  ctx.recordApostleLevels.HEKATON = 4;
  let reads = 0, stage = '2c';
  ctx.fetch = async () => { reads++; return recordResponse({ cycle: 'c1', enemies: { [`c1:hekaton:${stage}`]: true } }); };
  await ctx.AIBP_showBpLootDialog();
  const dialog = lootDialog(ctx), input = dialog.querySelector('.loot-multiplier-input');
  assert.deepEqual(ctx.alerts, []);
  assert.equal(reads, 1, 'the battle override must not bypass the record read');
  assert.equal(dialog.open, true);
  assert.equal(input.value, '3', 'use the real record stage 2c = III rather than the cached IV');
  assert.match(dialog.querySelector('.loot-summary').innerHTML, /倍率来源：记录表/);
  assert.match(dialog.querySelector('.loot-details').innerHTML, /始徒等级奖励/);

  input.value = '2';
  dialog.querySelector('.loot-toolbar').listeners.change({ target: input });
  assert.equal(input.value, '2');
  assert.match(dialog.querySelector('.loot-summary').innerHTML, /倍率来源：手动输入/);
  assert.doesNotMatch(dialog.querySelector('.loot-details').innerHTML, /始徒等级奖励/);

  stage = '4a';
  ctx.apostleLevelOverrides.HEKATON = 9;
  await ctx.AIBP_showBpLootDialog();
  assert.equal(reads, 2);
  assert.equal(input.value, '4');
  assert.match(dialog.querySelector('.loot-summary').innerHTML, /倍率来源：记录表/);
});

test('loot preserves the correct legacy or partially migrated profile when updating resources', async () => {
  const original = { enemies: { 'c1:hekaton:2c': true }, resources: { untouched: 9 },
    lootSettlements: { previous: { added: ['old reward'], skipped: [], cycle: 'c1' } } };
  const other = { resources: { unrelated: 4 } };
  for (const section of [{ accounts: { A: original, B: other } },
    { accounts: { A: original }, users: { B: other } },
    { accounts: { A: other }, users: { A: original } }]) {
    const ctx = harness();
    let write;
    ctx.fetch = async (_, options) => {
      if (options.method === 'POST') {
        write = JSON.parse(options.body);
        return { ok: true, json: async () => ({ ok: true, revision: 2 }) };
      }
      const payload = await recordResponse({}).json();
      payload.campaign.sections.record = section;
      return { ok: true, json: async () => payload };
    };
    await ctx.AIBP_showBpLootDialog();
    const dialog = lootDialog(ctx);
    assert.equal(dialog.querySelector('.loot-multiplier-input').value, '3');
    await dialog.querySelector('.loot-record-button').listeners.click();
    assert.equal(write?.userId, 'A');
    assert.equal(write.state.resources.untouched, 9);
    assert.deepEqual(write.state.lootSettlements.previous, original.lootSettlements.previous);
    assert.equal(write.state.resources.unrelated, undefined);
    assert.equal(write.state.accounts, undefined);
  }
});

test('offline automatic loot uses the locally saved record level', async () => {
  const ctx = harness();
  ctx.apostleLevelOverrides.HEKATON = 9;
  ctx.recordApostleLevels.HEKATON = 4;
  ctx.localRecord = { cycle: 'c1', enemies: { 'c1:hekaton:2c': true } };
  ctx.fetch = async () => { throw new Error('offline'); };
  await ctx.AIBP_showBpLootDialog();
  assert.deepEqual(ctx.alerts, []);
  assert.equal(lootDialog(ctx).querySelector('.loot-multiplier-input').value, '3');
});

test('an empty current server record does not reuse a stale local or cached level', async () => {
  const ctx = harness();
  ctx.apostleLevelOverrides.HEKATON = 9;
  ctx.recordApostleLevels.HEKATON = 4;
  ctx.localRecord = { enemies: { 'c1:hekaton:2c': true } };
  ctx.fetch = async () => recordResponse({});
  await ctx.AIBP_showBpLootDialog();
  assert.deepEqual(ctx.alerts, []);
  assert.equal(lootDialog(ctx).querySelector('.loot-multiplier-input').value, '1');
  assert.match(lootDialog(ctx).querySelector('.loot-summary').innerHTML, /倍率来源：默认等级 1/);
});

test('changing Boss while its record is loading does not open loot with the previous Boss level', async () => {
  const ctx = harness();
  let finishRead;
  ctx.fetch = () => new Promise(resolve => { finishRead = resolve; });
  const opening = ctx.AIBP_showBpLootDialog();
  ctx.currentApostle = 'LABYRINTHAUROS';
  ctx.piles.LABYRINTHAUROS = ctx.piles.HEKATON;
  if (finishRead) finishRead(recordResponse({ enemies: { 'c1:hekaton:4a': true } }));
  await opening;
  assert.deepEqual(ctx.alerts, []);
  assert.notEqual(lootDialog(ctx)?.open, true);
});

test('Pursuer loot uses the battle panel rather than checked encounter boxes', async () => {
  const ctx = harness('HERMESIAN_PURSUER');
  ctx.fixedLevelOneApostles.add('HERMESIAN_PURSUER');
  ctx.recordApostleLevels.HERMESIAN_PURSUER = 4;
  let recordReads = 0;
  ctx.fetch = async () => {
    recordReads++;
    return recordResponse({ cycle: 'c1', enemies: { 'nemesis:pursuer:4-3': true } });
  };
  assert.equal(ctx.AIBP_calculateBpLoot({ recordMultiplier: 4 }).multiplier, 1);

  await ctx.AIBP_showBpLootDialog();
  const dialog = lootDialog(ctx), input = dialog.querySelector('.loot-multiplier-input');
  assert.deepEqual(ctx.alerts, []);
  assert.equal(recordReads, 0);
  assert.equal(input.value, '1');
  assert.match(dialog.querySelector('.loot-summary').innerHTML, /本场骇物等级/);

  ctx.roomBattleLevel = { apostle: 'HERMESIAN_PURSUER', level: 2 };
  await ctx.AIBP_showBpLootDialog();
  assert.equal(input.value, '2');
  assert.equal(ctx.AIBP_calculateBpLoot().resourceMultiplier, 1);
  input.value = '3';
  dialog.querySelector('.loot-toolbar').listeners.change({ target: input });
  assert.equal(input.value, '3');
  assert.match(dialog.querySelector('.loot-summary').innerHTML, /手动输入/);
});

test('an actual battle waits for its outcome and scene changes require a fresh choice', async () => {
  const ctx = harness('HERMESIAN_PURSUER');
  ctx.location = { href: 'https://example.test/aibp/?battle=first' };
  let recap = 'Battle 1';
  ctx.getAibpBattleRecap = () => recap;
  await ctx.AIBP_showBpLootDialog();
  const dialog = lootDialog(ctx);
  const record = dialog.querySelector('.loot-record-button');
  const outcome = dialog.querySelector('.loot-outcome-input');
  const scene = dialog.querySelector('.loot-scene-input');
  const change = target => dialog.querySelector('.loot-toolbar').listeners.change({ target });
  assert.equal(outcome.value, '');
  assert.equal(record.disabled, true);
  assert.match(outcome.innerHTML, /value="kill"/);
  await record.listeners.click();
  assert.deepEqual(ctx.alerts, []);

  outcome.value = 'kill';
  change(outcome);
  assert.equal(dialog.dataset.lootGate, undefined);
  assert.equal(dialog.querySelector('.loot-first-victory-label').hidden, false);
  scene.classList.contains = name => name === 'loot-scene-input';
  scene.value = 'pursuers-end';
  change(scene);
  assert.equal(outcome.value, '');
  assert.doesNotMatch(outcome.innerHTML, /value="kill"/);
  assert.equal(record.disabled, true);
  outcome.value = 'defeat';
  change(outcome);
  assert.equal(record.disabled, false);
  dialog.close();
  await ctx.AIBP_showBpLootDialog();
  assert.equal(scene.value, 'pursuers-end');
  assert.equal(outcome.value, 'defeat');
  recap = 'Battle 2';
  await ctx.AIBP_showBpLootDialog();
  assert.equal(outcome.value, '');
  assert.equal(record.disabled, true);
  assert.deepEqual(ctx.alerts, []);
});

test('a voyage receipt opens directly without a new outcome, roll, or record write', async () => {
  for (const receipt of [
    { added: ['怪异喙片 +1'], skipped: [], cycle: 'c1' },
    { added: ['怪异喙片 +1'], skipped: [], cycle: 'c1', outcome: 'defeat', sceneId: 'pursuers-end' },
  ]) {
    const ctx = harness('HERMESIAN_PURSUER');
    ctx.location = { href: 'https://example.test/aibp/?battle=first' };
    ctx.getAibpBattleRecap = () => 'Battle 1';
    ctx.getAibpVoyageSettlement = () => ({ id: 'battle1', userId: 'A', accountId: 'owner', activeCycle: 'c1' });
    const acknowledged = [];
    ctx.beginAibpSquadLoot = operation => { acknowledged.push(['recording', operation.id]); };
    ctx.finishAibpVoyageLoot = operation => { acknowledged.push(['loot', operation.id]); };
    ctx.fetch = async (_, options) => {
      assert.equal(options.method, undefined);
      return recordResponse({ lootSettlements: { battle1: receipt } });
    };
    await ctx.AIBP_showBpLootDialog();
    const dialog = lootDialog(ctx), record = dialog.querySelector('.loot-record-button');
    assert.equal(dialog.dataset.lootGate, 'receipt');
    assert.equal(record.disabled, true);
    const summary = dialog.querySelector('.loot-summary').textContent;
    assert.match(summary, /怪异喙片 \+1/);
    if (receipt.outcome) assert.match(summary, /失败/);
    else assert.doesNotMatch(summary, /胜利|失败/);
    await record.listeners.click();
    assert.deepEqual(acknowledged, [['recording', 'battle1'], ['loot', 'battle1']]);
    assert.deepEqual(ctx.alerts, []);
  }
});

test('an unsigned table may review its actual outcome offline', async () => {
  const ctx = harness('HEKATON');
  ctx.location = { href: 'https://example.test/aibp/?tableBattle=first' };
  ctx.AIBP_TABLE_BATTLE = {
    damageRecap: () => 'Table 1',
    settlement() { throw Error('未登录'); },
  };
  ctx.fetch = async () => { throw Error('offline'); };
  await ctx.AIBP_showBpLootDialog();
  const dialog = lootDialog(ctx);
  const outcome = dialog.querySelector('.loot-outcome-input');
  assert.equal(dialog.dataset.lootGate, 'outcome');
  outcome.value = 'retreat';
  dialog.querySelector('.loot-toolbar').listeners.change({ target: outcome });
  assert.equal(outcome.value, 'retreat');
  assert.equal(dialog.dataset.lootGate, undefined);
  assert.deepEqual(ctx.alerts, []);
});

test('ordinary room preview cannot book while loading or during battle', async () => {
  const ctx = harness('HERMESIAN_PURSUER');
  ctx.location = new URL('https://example.test/aibp/?battle=room-a');
  ctx.URLSearchParams = URLSearchParams;
  ctx.getAibpVoyageSettlement = () => null;
  await ctx.AIBP_showBpLootDialog();
  const dialog = lootDialog(ctx), button = dialog.querySelector('.loot-record-button');
  assert.equal(button.disabled, true);
  assert.match(button.textContent, /战后复盘/);
  button.disabled = false;
  await button.listeners.click();
  assert.match(ctx.alerts.join(' '), /战后复盘/);
});

test('historical squad receipts are recovered before offering any new booking', async () => {
  const ctx = harness('HERMESIAN_PURSUER');
  ctx.location = new URL('https://example.test/aibp/?battle=room-b');
  ctx.URLSearchParams = URLSearchParams;
  ctx.getAibpBattleRecap = () => 'Historical battle 1';
  let review = true, status;
  const id = 'online-room-b-1';
  ctx.getAibpVoyageSettlement = () => ({ id, userId: 'A', accountId: 'owner', activeCycle: 'c1', legacyReview: review, status });
  let data = {}, offline = true;
  ctx.fetch = async (_, options) => {
    assert.equal(options.method, undefined);
    if (offline) throw Error('offline');
    return recordResponse(data);
  };
  ctx.reviewAibpSquadLoot = (operation, choice) => {
    assert.equal(operation.id, id);
    review = false;
    status = choice === 'legacy-receipt' ? 'loot' : choice === 'legacy-posted' ? choice : undefined;
  };
  await ctx.AIBP_showBpLootDialog();
  const dialog = lootDialog(ctx), panel = dialog.querySelector('.loot-legacy-review'), record = dialog.querySelector('.loot-record-button');
  assert.equal(panel.hidden, true);
  assert.match(dialog.querySelector('.loot-summary').textContent, /恢复连接/);
  offline = false;
  await ctx.AIBP_showBpLootDialog();
  assert.equal(panel.hidden, false);
  assert.equal(record.disabled, true);
  await panel.listeners.click({ target: { dataset: { legacy: 'legacy-posted' } } });
  assert.equal(panel.hidden, true);
  assert.match(dialog.querySelector('.loot-summary').textContent, /已确认旧账/);
  assert.equal(record.disabled, true);
  review = true; status = undefined;
  await ctx.AIBP_showBpLootDialog();
  await panel.listeners.click({ target: { dataset: { legacy: 'legacy-unposted' } } });
  assert.equal(dialog.dataset.lootGate, 'outcome');
  review = true;
  data = { lootSettlements: { [id]: { added: ['怪异喙片 +1'], skipped: [], cycle: 'c1' } } };
  await ctx.AIBP_showBpLootDialog();
  assert.equal(status, 'loot');
  assert.equal(panel.hidden, true);
  assert.match(dialog.querySelector('.loot-summary').textContent, /怪异喙片/);
  data = {};
  await ctx.AIBP_showBpLootDialog();
  assert.match(dialog.querySelector('.loot-summary').textContent, /此场已入账，当前存档没有明细/);
  assert.equal(record.disabled, true);
  ctx.getAibpVoyageSettlement = () => { throw Error('无法确认本场所属的账号、存档或循环'); };
  await ctx.AIBP_showBpLootDialog();
  assert.equal(panel.hidden, true);
  assert.match(dialog.querySelector('.loot-summary').textContent, /账号、存档或循环/);
});
