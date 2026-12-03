import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import dice from '../aibp/room-dice.js';
import gearRolls from '../aibp/gear-roll-profiles.js';
import titanPanels from '../assets/titan-panel-reference.js';
import titanInventory from '../technology/gear-inventory.js';
import guide from '../aibp/ai-turn-guide.js';
import los from '../aibp/battle_los.js';
import terrain from '../ss/terrain-data.js';
import forced from '../aibp/forced-movement.js';

// Exercise the real Worker reducers; only the Cloudflare base class is replaced.
// Run: cd cloudflare && node --test battle-rules.test.mjs
const bundled = await build({
  stdin: { contents: `export { BattleRoom, createBattleRoom } from './worker/battle-room.js';
    export { createTrauma, applyTrauma, traumaView } from './worker/room-trauma.js';
    export { applySquad, syncCampaignStock, squadView } from './worker/room-squad.js';
    export { setupRoomBoard } from './worker/board.js';
    export { captureTurnUndo, canUndoTurn, undoTurn } from './worker/room-turn.js';
    export { prepareRoomDeck, roomDeckProjection } from './worker/room-deck.js';`, resolveDir: import.meta.dirname },
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'cloudflare-test-base', setup(builder) {
    builder.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'workers', namespace: 'test' }));
    builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export class DurableObject {}' }));
  } }],
});
const temporary = await mkdtemp(join(tmpdir(), 'ato-battle-rules-'));
let api;
try {
  const target = join(temporary, 'worker.mjs');
  await writeFile(target, bundled.outputFiles[0].text);
  api = await import(pathToFileURL(target));
} finally { await rm(temporary, { recursive: true, force: true }); }
const { BattleRoom, createTrauma, applyTrauma, traumaView, applySquad, syncCampaignStock, squadView } = api;
const host = { role: 'host' }, player = { role: 'player', seat: 0 };
const random = max => max - 1;
const room = (danger = 0) => ({
  heroes: [0, 1].map(i => ({ id: 'h' + i, name: '英雄' + i, player: '',
    titan: { typeId: 'dreamwalker' }, stats: { danger, rage: 0, fate: 0 },
    condition: 'standing', gear: [], mnemos: [] })),
  trauma: createTrauma('c1', false, random), round: 1, pool: { opening: 0 }, rolls: [],
});
function draw(r, fields = {}) {
  return applyTrauma(r, player, { id: crypto.randomUUID(), type: 'trauma-draw',
    seat: 0, mode: 'draw', deck: 'auto', ...fields }, random);
}
function resolve(r, operation = 'bottom') {
  applyTrauma(r, player, { type: 'trauma-resolve', seat: 0, draw: r.trauma.drawn.at(-1).id, operation }, random);
}
const reducer = Object.create(BattleRoom.prototype);

test('桌战新开远程席位取所选英雄当前存档的初始三曲盘', async () => {
  const campaign = { sections: {
    dashboard: { activeProfileId: 'current', profiles: { current: { activeCycleId: 'c1' } } },
    heroes: { users: {
      current: { heroes: [{ id: 'h1', triskelion: { fury: '4', fate: 2, danger: 6 } }, { id: 'h2' }] },
      other: { heroes: [{ id: 'h1', triskelion: { rage: 9, fate: 9, danger: 9 } }] },
    } },
  } };
  const env = { BATTLE_ROOMS: { getByName: () => ({ fetch: (_, options) => JSON.parse(options.body) }) } };
  const table = { tableRemote: true, projection: { apostle: 'HEKATON' } };
  const open = (hero, config) => api.createBattleRoom(env, campaign, { heroIds: [hero], ...config });
  assert.deepEqual((await open('h1', table)).heroes[0].stats, { rage: 4, fate: 2, danger: 6 });
  assert.deepEqual((await open('h2', table)).heroes[0].stats, { rage: 0, fate: 0, danger: 0 });
  assert.deepEqual((await open('h1', {})).heroes[0].stats, { rage: 4, fate: 2, danger: 6 });
  const squad = await open('h1', { squad: true });
  assert.deepEqual(squad.heroes[0].stats, { rage: 0, fate: 0, danger: 0 });
  assert.deepEqual(squad.heroes[0].storyStats, { rage: 4, fate: 2, danger: 6 });
});

test('实体桌战远程席位由队员掷骰和改状态，房主只能同步牌面及关闭', () => {
  const r = room();
  r.tableBoss = 'HEKATON';
  r.heroes.length = 1;
  const act = (actor, type, data = {}) => reducer.apply(r, actor, { id: crypto.randomUUID(), type, ...data });
  assert.throws(() => act(host, 'stat', { seat: 0, key: 'rage', delta: 1 }), /不适用/);
  assert.throws(() => act(player, 'room-projection', { projection: { apostle: 'HEKATON' } }), /不适用/);
  assert.throws(() => act(host, 'room-projection', { projection: { apostle: 'ALPHA_TEMENOS' } }), /不一致/);
  assert.throws(() => act(host, 'room-projection', { projection: { apostle: 'HEKATON' }, deck: {} }), /不适用/);
  act(host, 'room-projection', { projection: { apostle: 'HEKATON', bp: { src: 'ps/HEKATON/bp.jpg' }, bpPending: true } });
  act(player, 'stat', { seat: 0, key: 'rage', delta: 1 });
  act(player, 'roll', { seat: 0, mode: 'attack', counts: { d10: 1 } });
  act(player, 'roll', { seat: 0, mode: 'power', counts: { red: 1 } });
  assert.equal(r.rolls[0].mode, 'power');
  assert.equal(r.projection.bp.src, 'ps/HEKATON/bp.jpg');
  const card = { key: 'AJ0185', seat: 0, slot: 0, value: 'exhausted' };
  r.heroes[0].gear.push({ id: card.key, count: 1, used: 0 });
  assert.throws(() => act(host, 'gear-card', card), /不适用/);
  act(player, 'gear-card', card);
  assert.equal(r.heroes[0].gear[0].used, 1);
  act(player, 'gear-ready-all', { seat: 0 });
  assert.equal(r.heroes[0].gear[0].used, 0);
  act(host, 'end');
  assert.equal(r.closed, true);
  assert.equal(r.heroes[0].stats.rage, 1);
});

test('第二能力时段按生效克拉托斯表放标，每档只选一次，组合标记一起写入', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  const attack = { roll: 'attack-roll', stage: 'first' };
  r.turn = { phase: 'titans', seat: 0, finished: [], actions: { attack } };
  const hero = r.heroes[0];
  hero.titan = { typeId: 'tt_mazerunner', patternIds: ['AW0286'] };
  hero.stats.rage = 3;
  const place = (threshold, option = 0, fields = {}, actor = player) => reducer.apply(r, actor,
    { type: 'attack-kratos', seat: 0, roll: attack.roll, threshold, option, ...fields });
  assert.throws(() => place(1), /作战步骤/);
  attack.stage = 'second';
  assert.throws(() => place(1, 0, { roll: 'previous' }), /作战步骤/);
  assert.throws(() => place(1, 0, {}, { role: 'player', seat: 1 }), /自己的英雄/);
  assert.throws(() => place(2), /按牌面处理/);
  assert.throws(() => place(6), /尚未解锁/);
  for (const hatred of ['hatred', 'frenzy']) {
    hero.statusCards = { hatred };
    assert.throws(() => place(1), /泰坦状态/);
    assert.equal(attack.kratosChoices, undefined);
    assert.equal(r.pool.break, undefined);
  }
  delete hero.statusCards;
  assert.throws(() => place(1, 0, { table: 'tt_mazerunner' }), /表已变化/);
  assert.equal(r.pool.break, undefined);
  place(1, 0, { table: 'AW0286' });
  assert.equal(attack.kratosTables[1], 'AW0286');
  assert.equal(r.pool.break, 1);
  assert.throws(() => place(1, 1), /已经选择过/);
  place(3, 1);
  assert.equal(r.pool.opening, 1);
  hero.titan = { typeId: 'gamechanger' };
  r.turn.actions.attack = { roll: attack.roll, stage: 'second' };
  r.pool.opening = 99;
  assert.throws(() => place(1), /达到.*上限|已达上限/);
  assert.equal(r.pool.break, 1);
  r.pool.opening = 1;
  place(1);
  assert.deepEqual(r.pool, { opening: 2, break: 2 });
});

test('贯穿状态仅在对应战斗由房主或角色本人登记和弃除', () => {
  const r = room();
  r.board = { apostle: 'MIDASCORE' };
  const change = (value, actor = player, seat = 0) => reducer.apply(r, actor, { type: 'status-card', seat, value });
  assert.throws(() => change(true, player, 1), /自己的英雄/);
  change(true);
  assert.equal(r.heroes[0].impaled, true);
  change(false, host);
  assert.equal(r.heroes[0].impaled, false);
  r.board.apostle = 'HEKATON';
  assert.throws(() => change(true), /状态卡牌/);
});

test('不同状态牌并存，同一状态只占一位，牌面重复效果与翻面生效', () => {
  const r = room();
  const hero = r.heroes[0];
  const change = (key, operation = 'gain', fields = {}, actor = player) =>
    reducer.apply(r, actor, { type: 'status-card', seat: 0, key, operation, ...fields });
  assert.throws(() => change('fear', 'gain', {}, { role: 'player', seat: 1 }), /自己的英雄/);
  change('down');
  change('down');
  change('fear');
  change('hatred');
  change('time-departing');
  change('time-departing');
  assert.deepEqual(hero.statusCards, { fear: 'fear', hatred: 'hatred', temporal: 'time-departing' });
  assert.equal(hero.condition, 'down');
  change('down', 'flip');
  assert.equal(hero.condition, 'rising');
  change('rising', 'discard');
  assert.equal(hero.condition, 'standing');
  change('down');
  change('time-departing', 'flip');
  assert.equal(hero.statusCards.temporal, 'time-arriving');
  assert.throws(() => change('time-departing', 'discard'), /已变化/);
  change('fear');
  assert.equal(hero.statusCards.fear, 'dread');
  assert.equal(hero.statusCards.hatred, 'hatred');
  assert.throws(() => change('dread'), /会导致死亡/);
  assert.equal(hero.condition, 'down');
  change('dread', 'gain', { confirmDeath: true });
  assert.equal(hero.condition, 'dead');
  change('hatred', 'discard');
  assert.equal(hero.statusCards.hatred, undefined);
});

test('创伤授予其他状态后原子归底，状态创伤留在泰坦旁并于战后归底', () => {
  const r = room();
  r.trauma.piles.light = ['light_fear', 'light_inevitable_wound'];
  r.trauma.piles.heavy = ['heavy_dread'];
  const directDraw = (deck, id) => draw(r, { deck, id });
  const resolveDraw = (draw, operation, fields = {}) => reducer.apply(r, player,
    { type: 'trauma-resolve', seat: 0, draw, operation, ...fields });
  directDraw('light', 'a');
  assert.throws(() => resolveDraw('a', 'keep'), /应结算/);
  resolveDraw('a', 'grant');
  assert.deepEqual(r.trauma.piles.light, ['light_inevitable_wound', 'light_fear']);
  assert.equal(r.heroes[0].statusCards.fear, 'fear');
  directDraw('light', 'b');
  resolveDraw('b', 'keep');
  assert.deepEqual(r.trauma.piles.light, ['light_fear']);
  assert.deepEqual(traumaView(r, player).drawn.map(draw => [draw.card.id, draw.kept]), [['light_inevitable_wound', true]]);
  directDraw('heavy', 'c');
  resolveDraw('c', 'grant');
  assert.equal(r.heroes[0].statusCards.fear, 'dread');
  directDraw('light', 'd');
  assert.throws(() => resolveDraw('d', 'grant'), /会导致死亡/);
  assert.equal(r.trauma.drawn.at(-1).id, 'd');
  resolveDraw('d', 'bottom');
  assert.equal(r.heroes[0].condition, 'standing');
  reducer.apply(r, host, { type: 'end' });
  assert.deepEqual(r.trauma.piles.light, ['light_fear', 'light_inevitable_wound']);
  assert.deepEqual(r.trauma.drawn, []);
  assert.equal(r.heroes[0].statusCards, undefined);
});

test('官方中文规则 p42：凶险为0的普通创伤抽取无事发生', () => {
  const r = room(), before = structuredClone(r);
  draw(r);
  assert.deepEqual(r, before);
});
test('凶险为0时卡文指定险情等级仍可抽取', () => {
  const r = room(); draw(r, { deck: 'heavy' });
  assert.equal(traumaView(r, player).latest.card.deck, 'heavy');
  assert.equal(r.heroes[0].stats.danger, 0);
});
test('护甲减至0：不增加凶险、不抽创伤', () => {
  const r = room(3), before = structuredClone(r);
  draw(r, { mode: 'hit', amount: 0 }); assert.deepEqual(r, before);
});
test('非攻击获得凶险不超过9：不抽创伤', () => {
  const r = room(8); draw(r, { mode: 'gain', amount: 1 });
  assert.equal(r.heroes[0].stats.danger, 9); assert.equal(r.trauma.drawn.length, 0);
});
for (const [danger, deck] of [[1, 'light'], [3, 'light'], [4, 'heavy'], [6, 'heavy'], [7, 'lethal'], [9, 'lethal']]) {
  test(`梦行者凶险${danger}：按面板抽取${deck}`, () => {
    const r = room(danger); draw(r); assert.equal(traumaView(r, player).latest.card.deck, deck);
  });
}
test('受击先增加凶险，再按新的险情等级抽取', () => {
  const r = room(3); draw(r, { mode: 'hit', amount: 1 });
  assert.equal(r.heroes[0].stats.danger, 4); assert.equal(traumaView(r, player).latest.card.deck, 'heavy');
});
test('非攻击获得凶险超过9：抽生死关头且三曲盘保持9', () => {
  const r = room(9); draw(r, { mode: 'gain', amount: 1 });
  assert.equal(r.heroes[0].stats.danger, 9); assert.equal(r.trauma.latest.danger, 10);
  assert.equal(traumaView(r, player).latest.card.deck, 'obol');
});
for (const [danger, count] of [[13, 2], [14, 3], [18, 4], [21, 5]]) {
  test(`极度凶险${danger}：抽牌前共享生死关头牌数为${count}`, () => {
    const r = room(9); draw(r, { mode: 'hit', amount: danger - 9 });
    assert.equal(r.trauma.piles.obol.length + r.trauma.drawn.length, count);
    resolve(r); r.heroes[0].stats.danger = 9;
    draw(r, { mode: 'hit', amount: danger - 9 });
    assert.equal(r.trauma.piles.obol.length + r.trauma.drawn.length, count, '不重复加入阈值牌');
  });
}
test('普通创伤结算后回到底部', () => {
  const r = room(1); draw(r); const card = r.trauma.latest.card; resolve(r);
  assert.equal(r.trauma.piles.light.at(-1), card);
});
test('死亡泰坦不能再抽创伤；玩家不能操作别人', () => {
  const r = room(3); r.heroes[0].condition = 'dead';
  assert.throws(() => draw(r), /状态/); assert.throws(() => draw(r, { seat: 1 }), /自己/);
});
test('每颗骰子只能重掷一次；转换后不可回到重掷阶段', () => {
  const r = room(); r.rolls = [{ id: 'roll', seat: 0, dice: [{ id: 'die', kind: 'red', face: 0 }] }];
  reducer.changeRoll(r, 0, { type: 'reroll', roll: 'roll', ids: ['die'] });
  assert.throws(() => reducer.changeRoll(r, 0, { type: 'reroll', roll: 'roll', ids: ['die'] }), /已经重掷/);
  r.rolls[0].dice = [{ id: 'die', kind: 'red', face: 0 }];
  reducer.changeRoll(r, 0, { type: 'convert', roll: 'roll', die: 'die', symbol: 'potential' });
  assert.throws(() => reducer.changeRoll(r, 0, { type: 'reroll', roll: 'roll', ids: ['die'] }), /转换/);
});
test('实时操作在确认中更新发起端，同时广播给其他标签页和投屏', async () => {
  const r = room();
  r.revision = 0;
  r.secrets = { host: 'host', viewer: 'viewer', players: [null, null] };
  function socket(role, secretHash, patches = false) {
    const messages = [];
    return {
      messages,
      deserializeAttachment: () => ({ role, secretHash, patches }),
      send: text => messages.push(JSON.parse(text)),
    };
  }
  const sender = socket('host', 'host');
  const otherTab = socket('host', 'host');
  const viewer = socket('viewer', 'viewer');
  const compactHost = socket('host', 'host', true);
  const battle = Object.assign(Object.create(BattleRoom.prototype), {
    load: () => r,
    save: () => {},
    ctx: { getWebSockets: () => [sender, otherTab, viewer, compactHost],
      storage: { transactionSync: write => write() } },
    sql: { exec: () => ({ toArray: () => [] }) },
  });
  const id = crypto.randomUUID();
  await battle.webSocketMessage(sender, JSON.stringify({
    type: 'action', action: { id, type: 'pool', key: 'opening', delta: 1 },
  }));
  assert.equal(sender.messages.length, 1);
  const [acknowledgement] = sender.messages;
  assert.equal(acknowledgement.type, 'action-result');
  assert.equal(acknowledgement.id, id);
  assert.equal(acknowledgement.status, 200);
  assert.equal(acknowledgement.data.room.pool.opening, 1);
  for (const [observer, role] of [[otherTab, 'host'], [viewer, 'viewer']]) {
    assert.equal(observer.messages.length, 1);
    assert.equal(observer.messages[0].actor.role, role);
    assert.equal(observer.messages[0].room.revision, acknowledgement.data.room.revision);
  }
  assert.deepEqual(compactHost.messages, [{
    roomPatch: { baseRevision: 0, revision: 1, room: { pool: { opening: 1 } }, activity: r.activity[0] },
  }]);
  const clear = crypto.randomUUID();
  await battle.webSocketMessage(compactHost, JSON.stringify({
    type: 'action', action: { id: clear, type: 'pool-clear' },
  }));
  const clearAck = compactHost.messages[1];
  assert.equal(clearAck.id, clear);
  assert.equal(clearAck.data.roomPatch.room.pool.opening, 0);
  assert.equal(clearAck.data.roomPatch.activity.id, clear);
  assert.equal(clearAck.data.roomPatch.baseRevision, 1);
  assert.equal(sender.messages[1].room.revision, 2);
});

test('历史战斗编号不能修改新一场战斗', () => {
  const r = room(); r.squad = { phase: 'battle', battleNumber: 2 };
  assert.throws(() => reducer.apply(r, player, { type: 'pool', key: 'opening', delta: 1, battleNumber: 1 }), /已经切换/);
  assert.equal(r.pool.opening, 0);
});
test('从备战开始下一场：重置战斗状态，保留剧情三曲盘', () => {
  const r = room(); r.squad = { phase: 'prep', battleNumber: 1, cycle: 'c1',
    stock: { loadouts: {}, titans: [] }, gearNames: {} };
  r.heroes[0].storyStats = { danger: 2, rage: 3, fate: 4 };
  r.heroes[0].stats.danger = 9; r.heroes[0].condition = 'dead'; r.pool.opening = 7;
  r.round = 4; r.rolls = [{ id: 'old' }]; r.argoAbilities = { old: { used: 1 } };
  applySquad(r, host, { type: 'squad-start', battleNumber: 1, board: { apostle: 'HEKATON', level: 1 } }, random);
  assert.equal(r.squad.phase, 'battle'); assert.equal(r.squad.battleNumber, 2); assert.equal(r.round, 1);
  assert.equal(r.pool.opening, 0); assert.deepEqual(r.rolls, []); assert.deepEqual(r.argoAbilities, {});
  assert.equal(r.heroes[0].condition, 'standing');
  assert.deepEqual(r.heroes[0].stats, { danger: 2, rage: 3, fate: 4 });
  assert.equal(r.trauma.highestDanger, 0); assert.equal(r.trauma.drawn.length, 0);
  assert.deepEqual(r.heroes[0].storyStats, { danger: 2, rage: 3, fate: 4 });
});

test('开战逐项读取绑定存档中的新值，保留备战修改与上场清零', () => {
  const r = room();
  const previous = { rage: 3, fate: 1, danger: 5 };
  r.squad = { phase: 'prep', battleNumber: 1, cycle: 'c1', stock: { loadouts: {}, titans: [] },
    gearNames: {}, campaignStats: { h0: previous } };
  r.heroes[0].storyStats = { rage: 0, fate: 2, danger: 0 };
  applySquad(r, host, { type: 'squad-start', battleNumber: 1, board: { apostle: 'HEKATON', level: 1 } },
    random, { cycle: 'c1', storyStats: { h0: { ...previous, danger: 7 } } });
  assert.deepEqual(r.heroes[0].stats, { rage: 0, fate: 2, danger: 7 });
  assert.equal(r.heroes[1].stats.danger, 0);
});

test('战斗结算清零三曲盘和临时状态，并保留损伤、投掷与阵亡记录', () => {
  const r = room(6);
  r.squad = { phase: 'battle', battleNumber: 1, cycle: 'c1', checks: [],
    stock: { loadouts: {}, titans: [] }, gearNames: {} };
  r.heroes[0].storyStats = { danger: 2, rage: 3, fate: 4 };
  r.heroes[1].storyStats = { danger: 1, rage: 2, fate: 3 };
  r.heroes[0].stats.rage = 5;
  r.heroes[1].stats.fate = 7;
  r.heroes[0].markers = { despair: 1, ambrosia: 2 };
  r.heroes[0].condition = 'down';
  r.heroes[1].condition = 'dead';
  r.rolls = [{ id: 'last', seat: 0, mode: 'power', wounds: 3 }];

  reducer.apply(r, host, { type: 'end', battleNumber: 1, damage: [null, 2] });
  assert.equal(r.squad.phase, 'story');
  for (const hero of r.heroes) {
    const zeroes = { rage: 0, fate: 0, danger: 0 };
    assert.deepEqual(hero.stats, zeroes);
    assert.deepEqual(hero.storyStats, zeroes);
    assert.equal(hero.markers, undefined);
  }
  assert.deepEqual(r.heroes.map(hero => hero.condition), ['standing', 'dead']);
  assert.deepEqual(r.squad.recap.heroes.map(hero => hero.damage), [3, 2]);
  assert.equal(r.squad.lastBattleRoll.id, 'last');

  applySquad(r, player, { type: 'squad-stat', seat: 0, key: 'fate', delta: 1 }, random);
  assert.equal(r.heroes[0].storyStats.fate, 1);
  assert.equal(r.heroes[0].stats.fate, 0);
  applySquad(r, host, { type: 'squad-phase', phase: 'prep' }, random);
  applySquad(r, host, { type: 'squad-start', battleNumber: 1, board: { apostle: 'HEKATON', level: 1 } }, random);
  assert.deepEqual(r.heroes[0].stats, { rage: 0, fate: 1, danger: 0 });
});

test('读剧情保存配装，备战刷新库存时保存未被军械库改动的个人配装', () => {
  const r = room();
  const kit = { player: '', titanId: 't', gear: {} };
  const titans = [{ id: 't', count: 2, typeId: 'dreamwalker' }];
  const stock = { arsenal: {}, titans, loadouts: { h0: kit, h1: kit } };
  r.squad = { phase: 'story', battleNumber: 0, cycle: 'c1', gearNames: {}, stock,
    campaignLoadouts: structuredClone(stock.loadouts) };
  applySquad(r, player, { type: 'squad-kit', seat: 0, base: kit,
    kit: { ...kit, titanPanelId: 'solon' } }, random);
  const fresh = { gearNames: { AJ0001: '测试装备' }, stock: { ...stock,
    arsenal: { AJ0001: { quantity: 1 } },
    titans: [{ ...titans[0], traumaPatternId: 'AW0285', panelId: 'ulyssia' }],
    loadouts: { h0: kit, h1: { ...kit, gear: { AJ0001: 1 } } },
  } };
  assert.equal(syncCampaignStock(r, fresh), true);
  assert.equal(syncCampaignStock(r, fresh), false);
  assert.equal(r.squad.stock.loadouts.h0.titanPanelId, 'solon');
  assert.equal(r.squad.stock.loadouts.h1.gear.AJ0001, 1);
  applySquad(r, host, { type: 'squad-phase', phase: 'prep' }, random);
  applySquad(r, host, { type: 'squad-start', battleNumber: 0, board: { apostle: 'HEKATON', level: 1 },
    goal: '在三轮内撤离' }, random);
  assert.equal(r.battleGoal, '在三轮内撤离');
  assert.deepEqual(r.heroes.map(hero => hero.titan.panelId), ['ulyssia', 'ulyssia']);
  assert.deepEqual(r.heroes[0].titan.patternIds, ['AW0285']);
  assert.equal(syncCampaignStock(r, { stock: { ...stock }, gearNames: {} }), false);
});

test('开战库存刷新清理小队旧草稿里的零库存分析模块，保留有效草稿和真实短缺', () => {
  const r = room();
  const kit = { player: '', titanId: 't', gear: {} };
  const titans = [{ id: 't', count: 2, typeId: 'dreamwalker' }];
  const fresh = { gearNames: { AJ0001: '测试装备' }, stock: {
    arsenal: { AJ0001: { quantity: 1 } }, titans, loadouts: { h0: kit, h1: kit },
  } };
  r.squad = { phase: 'prep', battleNumber: 0, cycle: 'c1', gearNames: { AJ0217: '分析模块' },
    campaignLoadouts: structuredClone(fresh.stock.loadouts), stock: { ...fresh.stock, loadouts: {
      h0: { ...kit, gear: { AJ0217: 1, AJ0001: 1 } }, h1: kit,
    } } };
  const inconsistent = structuredClone(r);
  const savedStock = structuredClone(fresh);
  savedStock.stock.loadouts.h0 = { ...kit, gear: { AJ0217: 1 } };
  savedStock.gearNames.AJ0217 = '分析模块';
  assert.equal(syncCampaignStock(inconsistent, savedStock), true);
  const start = { type: 'squad-start', battleNumber: 0, board: { apostle: 'HEKATON', level: 1 } };
  assert.throws(() => applySquad(inconsistent, host, start, random), /分析模块.*库存 0 件.*英雄0 ×1/);

  assert.equal(syncCampaignStock(r, fresh), true);
  assert.equal(syncCampaignStock(r, fresh), false);
  assert.deepEqual(r.squad.stock.loadouts.h0.gear, { AJ0001: 1 });
  applySquad(r, host, start, random);
  assert.equal(r.squad.phase, 'battle');
});

test('创伤样式覆盖旧配装，受击到凶险 1 时更新凶险并跳过抽取', () => {
  const r = room();
  const kit = { player: '', titanId: 't', gear: {}, traumaTrack: Array(9).fill('lethal') };
  r.squad = { phase: 'prep', battleNumber: 0, cycle: 'c1', gearNames: {}, stock: {
    arsenal: {}, titans: [{ id: 't', count: 2, typeId: 'dreamwalker' }],
    loadouts: { h0: kit, h1: { ...kit } },
  } };
  const chosen = { ...kit, traumaPatternId: 'AW0285', kratosPatternId: 'AW0286' };
  r.squad.stock.loadouts.h0 = chosen;
  applySquad(r, player, { type: 'squad-kit', seat: 0, base: r.squad.stock.loadouts.h0,
    kit: { titanId: 't', titanPanelId: 'solon', gear: {} } }, random);
  applySquad(r, host, { type: 'squad-start', battleNumber: 0, board: { apostle: 'HEKATON', level: 1 } }, random);
  assert.deepEqual(r.heroes[0].titan.patternIds, ['AW0285', 'AW0286']);
  assert.deepEqual(r.heroes[1].titan.patternIds, []);
  draw(r, { mode: 'hit', amount: 1 });
  assert.equal(r.heroes[0].stats.danger, 1);
  assert.equal(r.trauma.drawn.length, 0);
  draw(r, { deck: 'light' });
  assert.equal(traumaView(r, player).latest.card.deck, 'light');
  draw(r, { mode: 'hit', amount: 3 });
  assert.equal(traumaView(r, player).latest.card.deck, 'heavy');
  draw(r, { mode: 'hit', amount: 6 });
  assert.equal(traumaView(r, player).latest.card.deck, 'obol');
});

test('创伤样式按凶险逐格读取，不合并非连续的轻微创伤档位', () => {
  const r = room();
  r.squad = { phase: 'prep', battleNumber: 0, cycle: 'c3', gearNames: {}, stock: {
    arsenal: {}, titans: [{ id: 't', count: 1, typeId: 'dreamwalker' }],
    loadouts: { h0: { titanId: 't', traumaPatternId: 'CW1553', gear: {} } },
  } };
  applySquad(r, host, { type: 'squad-start', battleNumber: 0, board: { apostle: 'HEKATON', level: 1 } }, random);
  const picked = [];
  for (const danger of [4, 5, 6]) {
    r.heroes[0].stats.danger = danger;
    draw(r);
    picked.push(traumaView(r, player).latest.card.deck);
  }
  assert.deepEqual(picked, ['heavy', 'light', 'heavy']);
});

test('旧战斗没有牌堆快照时，需要由房主初始化，玩家不能自行导入', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  r.turn = { phase: 'apostle', seat: null, finished: [] };
  const reveal = { type: 'bp-request', round: 1, id: 'request' };
  assert.throws(() => reducer.apply(r, player, reveal), /泰坦回合/);
  r.turn.phase = 'titans';
  assert.throws(() => reducer.apply(r, player, reveal), /先同步牌堆/);
  assert.throws(() => reducer.apply(r, player, { type: 'room-projection' }), /由房主同步/);
});

test('导航揭示 AI 使用 Worker 当前牌堆，重试不会多抽牌', () => {
  const r = room();
  r.board = { apostle: 'HEKATON' };
  r.turn = { phase: 'apostle', seat: null, finished: [] };
  const card = n => ({ type: 'AI', level: 'I', index: n, _room: { face: { src: 'ps/HEKATON/AI' + n + '.jpg', label: 'AI ' + n } } });
  const pile = { deck: [], discard: [card(1), card(2)], removed: [], supply: {} };
  const data = { apostle: 'HEKATON', lastRevealed: {}, tokens: [], AI: pile,
    BP: { ...pile, discard: [] }, flags: { aiBottom: true } };
  r.battleDeck = api.prepareRoomDeck(data, 'HEKATON');
  r.projection = api.roomDeckProjection(r.battleDeck, {});
  assert.throws(() => reducer.apply(r, player, { type: 'ai-request' }), /只有房主/);
  reducer.apply(r, host, { type: 'ai-request', id: 'first' });
  const first = r.projection.ai.src;
  assert.match(first, /AI[12]\.jpg$/);
  assert.equal(r.projection.aiPending, true);
  assert.equal(r.projection.aiDeck.count, 1);
  assert.equal(r.projection.aiDeck.discard, 0);
  reducer.apply(r, host, { type: 'ai-request', id: 'retry' });
  assert.equal(r.projection.ai.src, first);
  assert.equal(r.battleDeck.revision, 2);
  assert.equal(r.battleDeck.operation, 'first');
});

test('合并揭示仅接受当前轮次与牌堆，重发、异端并发及撤回均只结算一次', () => {
  const r = room();
  r.revision = 0;
  const apostle = 'HERMESIAN_PURSUER';
  r.board = api.setupRoomBoard({ apostle, level: 1 }, 2);
  r.turn = { phase: 'apostle', seat: null, finished: [] };
  const card = index => ({ level: 'I', index, _room: { face: {
    src: 'ps/' + apostle + '/AI' + index + '.jpg', label: 'AI ' + index,
  } } });
  const pile = deck => ({ deck, discard: [], removed: [], supply: {} });
  r.battleDeck = api.prepareRoomDeck({ apostle, AI: pile([card(1), card(2)]),
    BP: pile([]), lastRevealed: {}, tokens: [] }, apostle);
  r.projection = api.roomDeckProjection(r.battleDeck, {});

  // Only the action ID store is in memory. Use the same transactional action path as HTTP and WebSocket.
  const ids = new Set();
  const server = Object.assign(Object.create(BattleRoom.prototype), {
    save: () => {},
    ctx: { getWebSockets: () => [], storage: { transactionSync: write => write() } },
    sql: { exec(query, id) {
      if (query.startsWith('INSERT INTO actions')) ids.add(id);
      return { toArray: () => query.startsWith('SELECT 1') && ids.has(id) ? [{}] : [] };
    } },
  });
  const submit = (action, actor = host) => server.action(r, actor, action, []);
  const guided = guidedDraw => ({ id: crypto.randomUUID(), type: 'ai-request', expectedRound: 1,
    deckRevision: r.battleDeck.revision, guidedDraw });
  const changed = /步骤或牌堆已变化/;
  const begin = guided('begin');
  assert.equal(server.view(r, host).room.supportsGuidedAiDraw, true);
  assert.throws(() => submit(begin, player), /只有房主/);
  assert.throws(() => submit(begin, { role: 'viewer' }), /只能查看/);
  assert.throws(() => submit({ ...begin, expectedRound: 2 }), /轮次已更新/);
  assert.throws(() => submit({ ...begin, expectedRound: undefined }), changed);
  assert.throws(() => submit(guided('extra')), changed);
  assert.throws(() => submit(guided('start')), changed);
  r.turn.responseWindow = { id: 'response' };
  assert.throws(() => submit(begin), /响应窗口/);
  delete r.turn.responseWindow;
  r.turn.bonusAttack = { id: 'bonus' };
  assert.throws(() => submit(begin), /奖励攻击/);
  delete r.turn.bonusAttack;
  const initialTurn = structuredClone(r.turn);
  const initialDeck = structuredClone(r.battleDeck.data);
  for (const step of ['begin', 'extra']) {
    if (step === 'extra') {
      // Cases saved by the previous guide version also use the 'end' alias for 'other'.
      r.turn.aiGuide = 'end';
      r.turn.aiTarget = 0;
    }
    const draw = guided(step);
    const previousTurn = structuredClone(r.turn);
    const revision = r.revision;
    const history = r.activity?.length || 0;
    const result = submit(draw).room;
    assert.equal(result.turn.aiGuide, 'target');
    assert.equal(result.turn.aiTarget, undefined);
    assert.equal(result.projection.ai.label, 'AI 1');
    assert.equal(result.deckRevision, draw.deckRevision + 1);
    assert.equal(result.canUndoTurn, true);
    assert.equal(result.activity.length, history + 1);
    assert.equal(result.activity[0].label, draw.guidedDraw === 'begin' ? '揭示 AI' : '揭示额外 AI');
    assert.equal(submit(draw).room.revision, revision + 1);
    assert.throws(() => submit({ ...draw, id: crypto.randomUUID() }), changed);
    assert.equal(r.activity.length, history + 1);
    submit({ type: 'turn-undo', revision: r.revision, id: crypto.randomUUID() });
    assert.deepEqual(r.battleDeck.data, initialDeck);
    assert.deepEqual(r.turn, previousTurn);
    assert.equal(r.projection.aiPending, false);
    assert.throws(() => submit({ ...draw, id: crypto.randomUUID() }), changed);
    assert.equal(submit(draw).room.projection.aiPending, false);
  }

  r.turn = initialTurn;
  const legacy = submit({ type: 'ai-request', id: crypto.randomUUID() }).room;
  assert.equal(legacy.turn.aiGuide, undefined);
  assert.equal(legacy.projection.aiPending, true);
  assert.equal(legacy.canUndoTurn, false);
  assert.throws(() => submit(guided('begin')), changed);
});

test('卡牌增量按客户端版本发送，只有房主收到完整牌堆', () => {
  const r = room();
  r.revision = 0;
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  r.turn = { phase: 'apostle', seat: null, finished: [] };
  const card = index => ({ type: 'AI', level: 'I', index, _room: {
    face: { src: 'ps/HEKATON/AI' + index + '.jpg', label: 'AI ' + index },
  } });
  const pile = { deck: [card(1), card(2)], discard: [], removed: [], supply: {} };
  r.battleDeck = api.prepareRoomDeck({ apostle: 'HEKATON', AI: pile,
    BP: { ...pile, deck: [] }, tokens: [], lastRevealed: {} }, 'HEKATON');
  r.projection = api.roomDeckProjection(r.battleDeck, {});
  function socket(role, version) {
    const messages = [];
    return { messages, deserializeAttachment: () => ({ role, patches: true, cardPatches: version === 2 }),
      send: text => messages.push(JSON.parse(text)) };
  }
  const sender = socket('host', 2);
  const viewer = socket('viewer', 2);
  const legacy = socket('viewer', 1);
  const next = Object.assign(Object.create(BattleRoom.prototype), {
    save: () => {},
    ctx: { getWebSockets: () => [sender, viewer, legacy], storage: { transactionSync: write => write() } },
    sql: { exec: () => ({ toArray: () => [] }) },
  });
  const result = next.action(r, host, { type: 'ai-request', id: crypto.randomUUID() }, [], undefined, sender);
  const patch = viewer.messages[0].roomPatch;
  assert.equal(result.roomPatch.room.hostBattleDeck.revision, 2);
  assert.equal(sender.messages.length, 0);
  assert.equal(patch.room.projection.aiPending, true);
  assert.equal(patch.room.hostBattleDeck, undefined);
  assert.equal(patch.room.deckRevision, 2);
  assert.equal(legacy.messages[0].room.revision, patch.revision);
  assert.equal(legacy.messages[0].room.hostBattleDeck, undefined);
});

test('新版投掷增量保留历史顺序与护甲关联，旧版仍收到完整状态', () => {
  const r = room();
  r.revision = 0;
  r.rolls = Array.from({ length: 30 }, (_, index) => ({
    id: 'dodge-' + index, mode: 'dodge', seat: index % 2, round: 1,
    dice: [{ id: 'die-' + index, kind: 'crit', value: 4 }],
  }));
  r.lastBattleRollId = r.rolls[0].id;
  const viewer = { role: 'viewer' };
  const messages = [];
  const sender = { deserializeAttachment: () => ({ ...player, patches: true, attackPatches: true }) };
  const legacy = { deserializeAttachment: () => ({ ...viewer, patches: true, cardPatches: true }),
    send: text => messages.push(JSON.parse(text)) };
  const next = Object.assign(Object.create(BattleRoom.prototype), {
    save: () => {},
    ctx: { getWebSockets: () => [sender, legacy], storage: { transactionSync: write => write() } },
    sql: { exec: () => ({ toArray: () => [] }) },
  });
  const submit = fields => next.action(r, player, { id: crypto.randomUUID(), seat: 0, ...fields }, [], undefined, sender);
  const reroll = submit({ type: 'reroll', roll: 'dodge-10', ids: ['die-10'] }).roomPatch;
  assert.equal(reroll.rolls.latest.id, 'dodge-10');
  assert.equal(reroll.rolls.latest.dice[0].rerolled, true);
  assert.equal(r.rolls[0].id, 'dodge-10');
  assert.equal(r.rolls.length, 30);
  const defense = submit({ type: 'roll', mode: 'defense', counts: { red: 1 }, parentRoll: 'dodge-10' }).roomPatch;
  assert.equal(defense.baseRevision, reroll.revision);
  assert.equal(defense.rolls.latest.parentRoll, 'dodge-10');
  assert.equal(defense.rolls.linked.defenseRoll, defense.rolls.latest.id);
  assert.equal(defense.rolls.removedId, 'dodge-29');
  assert.equal(r.rolls.length, 30);
  assert.equal(messages[1].room.revision, defense.revision);
  assert.equal(messages[1].room.rolls[0].id, defense.rolls.latest.id);
  assert.equal(messages[1].room.rolls[1].defenseRoll, defense.rolls.latest.id);
});

test('成员的投屏连接使用只读身份，并只投影共享剧情', () => {
  const r = room();
  r.secrets = { host: 'host', viewer: 'viewer', players: ['player'] };
  r.squad = { phase: 'story', story: { text: '共享剧情' } };
  const projected = reducer.actor(r, 'player', true);
  assert.deepEqual(projected, { role: 'viewer', seat: 0 });
  const view = reducer.view(r, projected);
  assert.deepEqual(view.actor, { role: 'viewer' });
  assert.equal(view.room.squad.story.text, '共享剧情');
  assert.equal(view.room.squad.loadouts, undefined);
  assert.equal(view.room.secrets, undefined);
  assert.throws(() => reducer.action(r, projected, {}), /只能查看/);
  assert.deepEqual(reducer.actor(r, 'player'), player);
});

test('Worker 独立揭示、结算部位牌并激化，完整牌堆只对房主可见', () => {
  const face = (type, level, index) => {
    const src = `ps/HEKATON/HEKATON_${type}_${level}_00${index}.jpg`;
    return { type, level, index, _room: { face: { src, label: type + ' ' + level },
      back: { src: src.replace('.jpg', '_BACK.jpg') }, tier: level } };
  };
  for (const [outcome, level, damage] of [[0, 'I', 0], [1, 'I', 1], [2, 'II', 1], [1, 'III', 2], [2, 'III', 2]]) {
    const r = room();
    r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
    r.turn = { phase: 'titans', seat: null, finished: [] };
    r.pool = { opening: 3 };
    r.rolls = [{ id: 'power', mode: 'power', seat: 0, round: 1 }];
    const hidden = face('BP', 'I', 2);
    const current = face('BP', level, 1);
    const data = { apostle: 'HEKATON', lastRevealed: {}, tokens: [
      { file: 'DA+.png', count: 2, id: 'private-id', x: 8 },
      { file: 'SP-.png', count: 1 }, { file: '../BP.png', count: 1 },
    ],
      AI: { deck: [face('AI', 'I', 1)], discard: [], removed: [], supply: { II: [face('AI', 'II', 1)], III: [] } },
      BP: { deck: [current, hidden], discard: [], removed: [], damage: [],
        supply: { II: [face('BP', 'II', 1)], III: [face('BP', 'III', 2), face('BP', 'III', 3)] } } };
    r.battleDeck = api.prepareRoomDeck(data, 'HEKATON');
    r.projection = api.roomDeckProjection(r.battleDeck, {});
    if (outcome === 0) {
      reducer.apply(r, host, { type: 'bp-request', id: 'preview', round: 1 });
      assert.equal(r.turn.seat, null);
      assert.equal(r.battleDeck.bpSeat, undefined);
    } else if (outcome === 2) {
      assert.throws(() => reducer.apply(r, host, { type: 'bp-request', id: 'preview-seat', round: 1, seat: 1 }),
        /第一能力时段/);
      reducer.apply(r, host, { type: 'bp-request', id: 'preview', round: 1 });
      assert.equal(r.battleDeck.bpSeat, undefined);
    }
    // Keep a real in-flight legacy round recoverable even if it was saved
    // before the browser started recording independent actions.
    r.turn.seat = 0;
    reducer.apply(r, player, { type: 'bp-request', id: 'reveal', round: 1 });
    assert.equal(r.battleDeck.bpSeat, 0);
    assert.equal(r.projection.bp.src, current._room.face.src);
    assert.equal(r.projection.bpDeck.back.src, hidden._room.back.src);
    const viewer = reducer.view(r, { role: 'viewer' }).room;
    assert.equal(viewer.hostBattleDeck, undefined);
    assert.deepEqual(viewer.projection.tokens, [{ file: 'DA+.png', count: 2 }, { file: 'SP-.png', count: 1 }]);
    assert.ok(!JSON.stringify(viewer).includes('HEKATON_BP_I_002.jpg'));
    assert.throws(() => reducer.apply(r, host, { type: 'room-projection', deckRevision: 1, deck: data, projection: r.projection }), /牌堆已更新/);
    const manual = level === 'III' && outcome === 1;
    if (manual) r.rolls = [];
    const settlement = { type: 'bp-settle', id: 'settled', round: 1,
      ...(manual ? {} : { roll: 'power' }), seat: 0, value: outcome, card: current._room.face.src };
    if (r.turn.seat === 0) reducer.apply(r, player, { type: 'turn-finish', seat: 0, round: 1, phase: 'titans' });
    const priorSeat = r.turn.seat;
    if (manual) assert.throws(() => reducer.apply(r, player, { type: 'bp-request', id: 'another', round: 1 }), /泰坦回合/);
    else {
      const other = { id: 'other-power', mode: 'power', seat: 1, round: 1 };
      r.rolls.push(other);
      const rival = { role: 'player', seat: 1 };
      assert.throws(() => reducer.apply(r, rival, { ...settlement, roll: other.id }), /核对当前部位牌/);
      assert.throws(() => reducer.apply(r, rival, { type: 'bp-request', id: 'another', round: 1 }), /另一位泰坦/);
      r.rolls.pop();
    }
    if (manual) assert.throws(() => reducer.apply(r, player, settlement), /威力投掷/);
    else assert.throws(() => reducer.apply(r, { role: 'player', seat: 1 }, settlement), /威力投掷|核对当前部位牌/);
    reducer.apply(r, manual ? host : player, settlement);
    assert.equal(r.projection.bpPending, false);
    assert.equal(r.projection.damage.total, damage);
    if (manual) assert.equal(r.secondAbility.roll, null);
    else {
      assert.equal(r.rolls[0].bpOutcome, outcome);
      assert.equal(r.rolls[0].wounds, damage);
    }
    assert.equal(r.battleStats[0].damage, damage);
    assert.equal(r.turn.seat, priorSeat);
    assert.equal(r.secondAbility.id, 'settled');
    assert.equal(r.secondAbility.criticalWounds, outcome === 2 ? damage : undefined);
    assert.equal(r.battleStats[0].criticals, outcome === 2 ? 1 : undefined);
    assert.equal(r.pool.opening, 3);
    assert.equal(r.battleDeck.revision, outcome === 1 ? 3 : 4);
    if (!outcome) assert.deepEqual(r.battleDeck.data.BP.discard, [current]);
    if (level === 'I' && outcome) assert.equal(r.battleDeck.data.AI.deck[0].level, 'II');
    if (level === 'III' && outcome === 1) assert.equal(r.battleDeck.data.BP.deck.at(-1), current);
    if (level === 'III' && outcome === 2) assert.equal(r.battleDeck.data.BP.damage[0], current);
    if (level === 'III') {
      assert.deepEqual(reducer.view(r, player).room.projection.tokens, [
        { file: 'DA+.png', count: 2 }, { file: 'SP-.png', count: 1 },
        { file: 'DA+.png', count: 1, perHit: true }, { file: 'HT+.png', count: 1 },
      ]);
    }
  }
});

test('骇物允许落到泰坦和地形所在格，路线只走正交步', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  const pieces = r.board.map.pieces;
  r.board.map.terrain = [{ id: 'obstacle', name: 'Column', column: 2, row: 2, rotation: 0 }];
  pieces.apostle = { column: 10.5, row: 8.5, facing: 90 };
  pieces.titans[0] = { column: 2, row: 2 };
  const point = { column: 2.5, row: 2.5 };
  reducer.apply(r, host, { type: 'board-apostle-move', from: pieces.apostle, point, speed: 32 });
  assert.deepEqual(pieces.apostle, { ...point, facing: 90 });
  const route = r.board.lastApostleMove.route;
  assert.deepEqual(route[0], { column: 10.5, row: 8.5 });
  assert.deepEqual(route.at(-1), point);
  for (let i = 1; i < route.length; i++) {
    assert.equal(Math.abs(route[i].column - route[i - 1].column) + Math.abs(route[i].row - route[i - 1].row), 1);
  }
});

test('撤回只应用于自己的最新移动，原格被占用时拒绝', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  r.board.map.terrain = [];
  r.board.map.pieces.titans = [{ column: 2, row: 2 }, { column: 5, row: 5 }];
  const move = { type: 'board-move', seat: 0, id: 'move', from: { column: 2, row: 2 }, point: { column: 3, row: 2 }, speed: 5 };
  reducer.apply(r, player, move);
  const undo = { type: 'board-undo-move', seat: 0, move: 'move' };
  assert.throws(() => reducer.apply(r, { role: 'player', seat: 1 }, undo), /自己/);
  assert.throws(() => reducer.apply(r, player, { ...undo, move: 'old' }), /撤回/);
  r.board.map.pieces.titans[1] = move.from;
  assert.throws(() => reducer.apply(r, player, undo), /原位置/);
  r.board.map.pieces.titans[1] = { column: 5, row: 5 };
  reducer.apply(r, player, undo);
  assert.deepEqual(r.board.map.pieces.titans[0], move.from);
  assert.equal(r.board.lastTitanMove, undefined);
  assert.throws(() => reducer.apply(r, player, undo), /撤回/);
});

test('首要目标按怒气严格超过时转移，平局保留，支持锁定和死亡后转移', () => {
  const r = room();
  const rage = seat => reducer.apply(r, host, { type: 'stat', seat, key: 'rage', delta: 1 });
  rage(0); rage(1);
  assert.deepEqual(r.priorityTarget, { seat: 0, locked: false });
  rage(1);
  assert.deepEqual(r.priorityTarget, { seat: 1, locked: false });
  reducer.apply(r, host, { type: 'priority-target', seat: 0, locked: true });
  rage(1);
  assert.deepEqual(r.priorityTarget, { seat: 0, locked: true });
  reducer.apply(r, host, { type: 'condition', seat: 0, value: 'dead' });
  assert.deepEqual(r.priorityTarget, { seat: 1, locked: false });
});

test('骰子回应只允许队友，且一人可换票或取消', () => {
  const r = room();
  const id = crypto.randomUUID();
  reducer.apply(r, player, { type: 'roll', id, seat: 0, mode: 'attack', counts: { d10: 1 } });
  const react = { type: 'roll-reaction', roll: id, value: 'up' };
  assert.throws(() => reducer.apply(r, player, react), /队友/);
  r.squad = { phase: 'battle', battleNumber: 1, hostSeat: 1 };
  r.heroes[1].player = '原席位玩家';
  reducer.apply(r, host, { ...react, battleNumber: 1 });
  assert.equal(r.rolls[0].reactionPeople.host.player, '原席位玩家');
  reducer.apply(r, host, { ...react, value: 'down', battleNumber: 1 });
  assert.deepEqual(r.rolls[0].reactions, { host: 'down' });
  reducer.apply(r, host, { ...react, value: null, battleNumber: 1 });
  assert.deepEqual(r.rolls[0].reactionPeople, {});
  assert.deepEqual(r.rolls[0].reactions, {});
});

test('一次泰坦移动共享步数，追加、撤回、结束和新回合正确同步', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  r.board.map.terrain = [];
  r.board.map.pieces.titans = [{ column: 2, row: 2 }, { column: 5, row: 5 }];
  const point = (column, row = 2) => ({ column, row });
  const move = (id, previous, from, to, speed = 5) => reducer.apply(r, player, {
    type: 'board-move', id, seat: 0, move: previous, from, point: to, speed,
  });
  move('first', null, point(2), point(4));
  assert.equal(r.board.titanMoves[0].remaining, 3);
  assert.throws(() => reducer.apply(r, player, { type: 'board-move', seat: 0,
    from: point(4), point: point(2), speed: 5, move: r.board.titanMoves[0].id }), /不可达/);
  assert.throws(() => move('stale', null, point(4), point(5)), /移动已更新/);
  assert.throws(() => move('over-budget', 'first', point(4), point(8), 20), /不可达/);
  move('second', 'first', point(4), point(6), 20);
  assert.equal(r.board.titanMoves[0].speed, 5);
  assert.equal(r.board.titanMoves[0].remaining, 1);
  assert.deepEqual(r.board.lastTitanMove.route, [2, 3, 4, 5, 6].map(column => point(column)));
  reducer.apply(r, player, { type: 'board-undo-move', seat: 0, move: 'second' });
  assert.deepEqual(r.board.map.pieces.titans[0], point(4));
  assert.equal(r.board.titanMoves[0].remaining, 3);
  assert.equal(r.board.lastTitanMove.id, 'first');
  move('last', 'first', point(4), point(7));
  assert.equal(r.board.titanMoves[0].remaining, 0);
  assert.throws(() => move('over', 'last', point(7), point(8)), /没有剩余/);
  reducer.apply(r, player, { type: 'board-end-move', seat: 0, move: 'last' });
  assert.equal(r.board.titanMoves[0], undefined);
  assert.equal(r.board.lastTitanMove.id, 'last');
  move('next', null, point(7), point(8), 1);
  reducer.apply(r, host, { type: 'round' });
  assert.equal(r.board.titanMoves, undefined);
  assert.equal(r.board.lastTitanMove.id, 'next');
});

test('退出版图模式后保留泰坦选择、移动上限与武器配置', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  assert.equal(r.board.los.active, false);
  reducer.apply(r, host, { type: 'board-overlay', overlay: {
    active: false, selectedTitan: 1, titanSpeeds: [5, 7], weaponControls: { kind: 'reach', reach: 3 },
  } });
  assert.equal(r.board.los.active, false);
  assert.equal(r.board.los.mode, '');
  assert.equal(r.board.los.selectedTitan, 1);
  assert.deepEqual(r.board.los.titanSpeeds, [5, 7]);
  assert.equal(r.board.los.weaponControls.reach, 3);
});

test('单个英雄连续掷骰不会挤掉队友的最后一次结果', () => {
  const r = room();
  const other = { role: 'player', seat: 1 };
  reducer.apply(r, other, { type: 'roll', id: 'teammate', seat: 1, mode: 'attack', counts: { d10: 1 } });
  for (let i = 0; i < 35; i++) {
    reducer.apply(r, player, { type: 'roll', id: 'attack-' + i, seat: 0, mode: 'attack', counts: { d10: 1 } });
  }
  assert.equal(r.rolls.length, 30);
  assert.equal(r.rolls[0].id, 'attack-34');
  assert.ok(r.rolls.some(roll => roll.id === 'teammate'));
});

test('只有房主能释放队员席位，英雄和配装留在小队', () => {
  const r = room();
  r.squad = { phase: 'battle', hostSeat: 1, stock: { loadouts: { h0: { titanId: 't' } } } };
  r.secrets = { players: ['member', null] };
  r.heroes[0].player = '队员';
  const release = { type: 'squad-remove-player', seat: 0 };
  assert.throws(() => applySquad(r, player, release, random), /只有房主/);
  assert.throws(() => applySquad(r, host, { ...release, seat: 1 }, random), /没有可移除/);
  applySquad(r, host, release, random);
  assert.deepEqual(r.secrets.players, [null, null]);
  assert.equal(r.heroes[0].player, '');
  assert.equal(r.heroes[0].id, 'h0');
  assert.deepEqual(r.squad.stock.loadouts.h0, { titanId: 't' });
});

test('一键回正本英雄横置的装备、旧忆和样式，弃除牌保留', () => {
  const r = room();
  r.heroes[0].gear = [{ id: 'gear', count: 4, used: 2 }];
  r.heroes[0].mnemos = [{ id: 'memory', state: 'exhausted' }, { id: 'used', state: 'discarded' }];
  r.heroes[0].titan.patternIds = ['pattern', 'used-pattern'];
  reducer.apply(r, player, { type: 'pattern-card', seat: 0, key: 'pattern', value: 'exhausted' });
  reducer.apply(r, player, { type: 'pattern-card', seat: 0, key: 'used-pattern', value: 'discarded' });
  r.heroes[1].gear = [{ id: 'other', count: 1, used: 1 }];
  reducer.apply(r, player, { type: 'gear-card', seat: 0, key: 'gear', slot: 0, value: 'discarded' });
  reducer.apply(r, player, { type: 'gear-card', seat: 0, key: 'gear', slot: 2, value: 'exhausted' });
  assert.throws(() => reducer.apply(r, player, { type: 'gear-ready-all', seat: 1 }), /只能操作自己的英雄/);
  reducer.apply(r, player, { type: 'gear-ready-all', seat: 0 });
  reducer.apply(r, player, { type: 'gear-ready-all', seat: 0 });
  assert.deepEqual(r.heroes[0].gear[0], { id: 'gear', count: 4, used: 1, legacyUsed: 2, cards: { 0: 'discarded', 1: 'ready' } });
  assert.equal(r.heroes[0].mnemos[0].state, 'ready');
  assert.equal(r.heroes[0].mnemos[1].state, 'discarded');
  assert.deepEqual(r.heroes[0].patternCards, { 'used-pattern': 'discarded' });
  assert.equal(r.heroes[1].gear[0].used, 1);
});

test('战斗回顾按真实损伤与表态发称号，保留被旧记录压缩的投掷数量', () => {
  const r = room();
  r.squad = { phase: 'battle', battleNumber: 1, hostSeat: 0 };
  const action = (actor, body) => reducer.apply(r, actor, { battleNumber: 1, ...body });
  const teammate = { role: 'player', seat: 1 };
  action(teammate, { type: 'roll', id: 'teammate', seat: 1, mode: 'attack', counts: { d10: 1 } });
  action(host, { type: 'roll-reaction', roll: 'teammate', value: 'down' });
  action(host, { type: 'roll-reaction', roll: 'teammate', value: 'up' });
  for (let i = 0; i < 33; i++) {
    action(host, { type: 'roll', id: 'host-' + i, seat: 0, mode: 'attack', counts: { d10: 1 } });
  }
  action(host, { type: 'end', damage: [4, null] });
  const { recap } = r.squad;
  assert.equal(recap.mvp, 'h0');
  assert.equal(recap.heroes[0].title, '骇物破壁者');
  assert.equal(recap.heroes[0].rolls, 33);
  assert.equal(recap.heroes[1].title, '全船掌声');
  assert.equal(recap.heroes[1].likes, 1);
  assert.equal(recap.heroes[1].feedback, 1);
});

test('骇物各段共用速度上限，撤回会返还步数，结束保留轨迹', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  const pieces = r.board.map.pieces;
  pieces.apostle = { column: 10.5, row: 8.5, facing: 0 };
  const move = (id, column, row, extra) => reducer.apply(r, host, {
    type: 'board-apostle-move', id, from: { ...pieces.apostle }, point: { column, row }, ...extra,
  });
  assert.throws(() => move('over', 17.5, 8.5), /超出骇物剩余步数/);
  move('first', 12.5, 8.5, { speed: 4, move: null });
  assert.equal(r.board.apostleMovement.remaining, 2);
  assert.throws(() => move('over', 12.5, 5.5, { speed: 20, move: 'first' }), /超出骇物剩余步数/);
  move('second', 12.5, 6.5, { move: 'first' });
  assert.equal(r.board.apostleMovement.remaining, 0);
  reducer.apply(r, host, { type: 'board-apostle-undo', move: 'second' });
  assert.equal(r.board.apostleMovement.remaining, 2);
  assert.deepEqual(pieces.apostle, { column: 12.5, row: 8.5, facing: 0 });
  reducer.apply(r, host, { type: 'board-apostle-end', move: 'first' });
  assert.equal(r.board.apostleMovement, undefined);
  assert.equal(r.board.lastApostleMove.route.length, 3);
});

test('只统计玩家为威力投掷选择的伤口，改判不会重复累加', () => {
  const r = room();
  r.squad = { phase: 'battle', battleNumber: 1, hostSeat: 1 };
  const action = (actor, body) => reducer.apply(r, actor, { battleNumber: 1, ...body });
  const power = id => action(player, { type: 'roll', id, seat: 0, mode: 'power', counts: { red: 1 } });
  power('unselected');
  power('selected');
  const wound = value => ({ type: 'roll-wounds', seat: 0, roll: 'selected', value });
  assert.throws(() => action({ role: 'player', seat: 1 }, wound(2)), /只能操作自己的英雄/);
  action(player, wound(1));
  action(player, wound(2));
  action(player, wound(2));
  for (let i = 0; i < 33; i++) power('next-' + i);
  action(host, { type: 'end' });
  assert.equal(r.squad.recap.heroes[0].damage, 2);
  assert.equal(r.squad.recap.heroes[1].damage, 0);
});

test('回合由首个主动行动认领，其他队员的操作不会抢走回合', () => {
  const r = room();
  const teammate = { role: 'player', seat: 1 };
  const reader = { role: 'viewer' };
  const turn = (actor, type, fields = {}) => reducer.apply(r, actor, { type, round: r.round, phase: r.turn?.phase ?? null, ...fields });
  turn(host, 'turn-phase', { value: 'apostle' });
  assert.throws(() => turn(player, 'turn-phase', { value: 'titans' }), /房主/);
  assert.throws(() => turn(player, 'turn-take', { seat: 0 }), /骇物轮次/);
  turn(host, 'turn-phase', { value: 'titans' });
  reducer.apply(r, player, { type: 'roll', id: 'dodge', seat: 0, mode: 'dodge', counts: { d10: 1 } });
  assert.equal(r.turn.seat, null);
  reducer.apply(r, teammate, { type: 'roll', id: 'attack', seat: 1, mode: 'attack', counts: { d10: 1 } });
  assert.equal(r.turn.seat, 1);
  assert.throws(() => turn(player, 'turn-take', { seat: 0 }), /已被认领/);
  assert.throws(() => turn(reader, 'turn-finish', { seat: 1 }), /只能查看/);
  assert.throws(() => turn(host, 'round'), /尚未结束/);
  turn(teammate, 'turn-finish', { seat: 1 });
  assert.throws(() => turn(teammate, 'turn-take', { seat: 1 }), /已经结束/);
  turn(player, 'turn-take', { seat: 0 });
  turn(player, 'turn-finish', { seat: 0 });
  turn(host, 'round');
  assert.equal(r.round, 2);
  assert.deepEqual(r.turn, { phase: 'apostle', seat: null, finished: [] });
});

test('普通攻击及威力检查回合，额外攻击威力继承来源且不会认领回合', () => {
  const r = room();
  r.turn = { phase: 'titans', seat: 0, finished: [] };
  const teammate = { role: 'player', seat: 1 };
  const roll = (seat, id, mode, counts, extra = {}) => reducer.apply(r, seat ? teammate : player,
    { type: 'roll', id, mode, seat, counts, ...extra });
  assert.throws(() => roll(1, 'blocked', 'attack', { d10: 1 }), /该泰坦可行动/);
  assert.throws(() => roll(1, 'blocked-power', 'power', { red: 1 }), /该泰坦可行动/);
  assert.throws(() => roll(1, 'fake-power', 'power', { red: 1 }, { extraAttack: true }), /请先声明/);
  assert.equal(r.rolls.length, 0);
  roll(0, 'ordinary', 'attack', { d10: 1 });
  roll(0, 'ordinary-power', 'power', { red: 1 }, { parentRoll: 'ordinary' });
  roll(1, 'dodge', 'dodge', { d10: 1 });
  roll(1, 'armor', 'defense', { red: 1 }, { parentRoll: 'dodge' });
  assert.equal(r.turn.seat, 0);
  roll(1, 'extra', 'attack', { d10: 1 }, { extraAttack: true });
  roll(1, 'extra-power', 'power', { red: 1 }, { parentRoll: 'extra' });
  assert.equal(r.rolls[0].extraAttack, true);
  assert.equal(r.turn.seat, 0);
  r.turn.finished.push(0);
  r.turn.seat = null;
  assert.throws(() => roll(0, 'finished-power', 'power', { red: 1 }, { parentRoll: 'ordinary' }), /该泰坦可行动/);
  const ordinary = r.rolls.find(entry => entry.id === 'ordinary');
  assert.throws(() => reducer.apply(r, player, { type: 'reroll', seat: 0, roll: ordinary.id,
    ids: [ordinary.dice[0].id] }), /无法调整/);
  r.turn.phase = 'apostle';
  assert.throws(() => roll(1, 'boss-turn', 'attack', { d10: 1 }), /该泰坦可行动/);
  roll(1, 'boss-turn-extra', 'attack', { d10: 1 }, { extraAttack: true });
  assert.equal(r.turn.seat, null);
});

test('泰坦回合可插入招牌技并结算移动，保留现有行动席位和移动进度', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HERMESIAN_PURSUER', level: 1 }, 2);
  r.turn = { phase: 'titans', seat: 0, finished: [1] };
  r.projection = { signature: 'ps/HERMESIAN_PURSUER/SIGNATURE.jpg', aiPending: false };
  r.board.map.pieces.apostle = { column: 2.5, row: 2.5, facing: 0 };
  r.board.map.pieces.titans = [{ column: 7, row: 4 }, { column: 4, row: 2 }];
  const titanMoves = { 0: { id: 'active-titan' } };
  r.board.titanMoves = titanMoves;
  const act = (actor, value, fields = {}) => reducer.apply(r, actor,
    { type: 'ai-guide', round: 1, phase: 'titans', value, ...fields });
  const move = (fields) => reducer.apply(r, host, fields);
  const originalTurn = structuredClone(r.turn);
  assert.throws(() => act(player, 'signature-begin', { id: 'player-signature' }), /房主/);
  act(host, 'signature-begin', { id: 'signature-a' });
  assert.equal(r.turn.aiGuide, 'signature-target');
  assert.throws(() => act(host, 'signature-begin', { id: 'duplicate' }), /已变化/);
  assert.throws(() => act(host, 'signature-target', { signatureId: 'expired', target: 0 }), /已变化/);
  act(host, 'signature-target', { signatureId: 'signature-a', target: 0 });
  assert.equal(r.turn.seat, 0);
  assert.deepEqual(r.turn.finished, [1]);
  const route = guide.apostleRoutes(r, 1, terrain, los).find(path => path.id === 'horizontal-first');
  move({ type: 'board-ai-route', id: 'signature-move', reach: 1, route: route.id, stamp: guide.routeStamp(r, route) });
  assert.equal(r.turn.aiMovement.pending, true);
  assert.throws(() => act(host, 'signature-resolve', { signatureId: 'signature-a' }), /先处理并确认/);
  move({ type: 'board-ai-trample-confirm', move: 'signature-move' });
  act(host, 'signature-resolve', { signatureId: 'signature-a' });
  assert.deepEqual(r.turn, originalTurn);
  assert.strictEqual(r.board.titanMoves, titanMoves);
  assert.equal(r.board.lastApostleMove.id, 'signature-move');
  act(host, 'signature-begin', { id: 'signature-b' });
  act(host, 'signature-target', { signatureId: 'signature-b', target: null });
  act(host, 'signature-resolve', { signatureId: 'signature-b' });
  assert.deepEqual(r.turn, originalTurn);
});

test('骇物轮次的非主动移动可经过其他泰坦，单独记步且不认领回合', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  const pieces = r.board.map.pieces;
  pieces.titans = [{ column: 2, row: 2 }, { column: 3, row: 2 }];
  reducer.apply(r, host, { type: 'turn-phase', phase: null, round: 1, value: 'apostle' });
  reducer.apply(r, player, { type: 'board-move', id: 'push', seat: 0, from: { column: 2, row: 2 },
    point: { column: 4, row: 2 }, speed: 2 });
  assert.equal(r.turn.seat, null);
  assert.equal(r.board.titanMoves, undefined);
  assert.deepEqual(r.board.forcedTitanMoves[0].route, [2, 3, 4].map(column => ({ column, row: 2 })));
  reducer.apply(r, player, { type: 'board-undo-move', seat: 0, move: 'push' });
  assert.deepEqual(pieces.titans[0], { column: 2, row: 2 });
  reducer.apply(r, host, { type: 'turn-phase', phase: 'apostle', round: 1, value: 'titans' });
  reducer.apply(r, player, { type: 'board-move', id: 'active', seat: 0, from: { column: 2, row: 2 },
    point: { column: 2, row: 3 }, speed: 2 });
  assert.equal(r.turn.seat, 0);
  assert.equal(r.board.titanMoves[0].remaining, 1);
});

test('合并提交非主动移动和地形，普通移动从新位置保留剩余格数', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HERMESIAN_PURSUER', level: 1 }, 2);
  r.board.map.pieces = {
    apostle: { column: 4.5, row: 7.5, facing: 0 },
    titans: [{ column: 6, row: 6 }, { column: 10, row: 10 }],
  };
  r.board.map.terrain = [{ id: 'column', name: 'Column', column: 7, row: 7, rotation: 0 }];
  reducer.apply(r, host, { type: 'turn-phase', phase: null, round: 1, value: 'titans' });
  const step = (id, from, point, move) => reducer.apply(r, player, { type: 'board-move', id, seat: 0, from, point, speed: 4, move });
  step('ordinary', { column: 6, row: 6 }, { column: 6, row: 7 }, null);
  const effect = { kind: 'knockback', source: 'apostle', target: 0, amount: 2 };
  const command = { type: 'board-forced-effect', id: 'forced', effect, stamp: forced.stamp(r, effect) };
  reducer.apply(r, host, command);
  assert.deepEqual(r.board.map.pieces.titans[0], { column: 7, row: 7 });
  assert.deepEqual(r.board.map.terrain, []);
  assert.equal(r.board.titanMoves[0].remaining, 3);
  assert.equal(r.turn.actions?.movementUsed, undefined);
  assert.throws(() => reducer.apply(r, host, command), /已更新/);
  assert.throws(() => reducer.apply(r, player, { type: 'board-undo-move', seat: 0, move: 'ordinary' }), /没有可撤回/);
  step('continued', { column: 7, row: 7 }, { column: 8, row: 7 }, 'ordinary');
  reducer.apply(r, player, { type: 'board-undo-move', seat: 0, move: 'continued' });
  assert.equal(r.board.titanMoves[0].remaining, 3);
  assert.deepEqual(r.board.map.pieces.titans[0], { column: 7, row: 7 });
});

test('推荐移动执行所选逐格路线，冲撞待确认时保留标记并阻止推进', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HERMESIAN_PURSUER', level: 1 }, 2);
  r.turn = { phase: 'apostle', seat: null, finished: [], aiGuide: 'resolve', aiTarget: 0 };
  const pieces = r.board.map.pieces;
  const origin = { column: 2.5, row: 2.5, facing: 270 };
  pieces.apostle = { ...origin };
  pieces.titans = [{ column: 7, row: 4 }, { column: 4, row: 2 }];

  const [safe, collision] = guide.apostleRoutes(r, 1, terrain, los);
  assert.equal(safe.id, 'vertical-first');
  assert.deepEqual(safe.crossedSeats, []);
  assert.equal(collision.id, 'horizontal-first');
  assert.deepEqual(collision.crossedSeats, [1]);
  assert.deepEqual(collision.endSeats, []);
  const action = { type: 'board-ai-route', id: 'guided', reach: 1, route: collision.id, stamp: guide.routeStamp(r, collision) };
  assert.throws(() => reducer.apply(r, player, action), /房主/);
  assert.throws(() => reducer.apply(r, host, { ...action, stamp: 'stale' }), /路线已更新/);
  assert.deepEqual(pieces.apostle, origin);

  reducer.apply(r, host, action);
  assert.deepEqual(r.board.lastApostleMove.route, collision.centers);
  assert.deepEqual(pieces.apostle, { ...collision.finalCenter, facing: collision.facing });
  assert.equal(r.turn.aiMovement.pending, true);
  assert.deepEqual(r.turn.aiMovement.crossedSeats, [1]);
  assert.equal(r.heroes[1].condition, 'standing');
  assert.equal(r.heroes[1].stats.danger, 0);
  assert.throws(() => reducer.apply(r, host, action), /已经执行过/);

  reducer.apply(r, host, { type: 'board-apostle-undo', move: action.id });
  assert.deepEqual(pieces.apostle, origin);
  assert.equal(r.turn.aiMovement, undefined);
  reducer.apply(r, host, { ...action, id: 'retried', stamp: guide.routeStamp(r, collision) });
  const finish = { type: 'ai-guide', round: 1, phase: 'apostle', value: 'resolve' };
  assert.throws(() => reducer.apply(r, host, finish), /先处理并确认/);
  assert.throws(() => reducer.apply(r, host, { type: 'board-ai-trample-confirm', move: 'guided' }), /已更新/);
  reducer.apply(r, host, { type: 'board-ai-trample-confirm', move: 'retried' });
  assert.equal(r.turn.aiMovement.pending, false);
  reducer.apply(r, host, finish);
  assert.equal(r.turn.aiGuide, 'other');
  assert.equal(r.turn.aiMovement, undefined);
  assert.equal(r.board.apostleMovement, undefined);
  assert.deepEqual(r.board.lastApostleMove.route, collision.centers);
});

test('截图版图的常规路线只有横向和纵向起步，地形不改变最短路线', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HERMESIAN_PURSUER', level: 1 }, 2);
  r.turn = { phase: 'apostle', aiGuide: 'resolve', aiTarget: 1 };
  r.board.map.pieces.apostle = { column: 8.5, row: 6.5, facing: 180 };
  r.board.map.pieces.titans = [{ column: 8, row: 5 }, { column: 13, row: 5 }];
  const withTerrain = guide.apostleRoutes(r, 1, terrain, los);
  assert.deepEqual(withTerrain.map(path => [path.id, path.steps, path.crossedSeats]), [
    ['horizontal-first', 4, []], ['vertical-first', 4, [0]],
  ]);
  const coords = centers => centers.map(({ column, row }) => [column, row]);
  assert.deepEqual(coords(withTerrain[0].centers), [[8.5, 6.5], [9.5, 6.5], [9.5, 5.5], [10.5, 5.5], [11.5, 5.5]]);
  assert.deepEqual(coords(withTerrain[1].centers), [[8.5, 6.5], [8.5, 5.5], [9.5, 5.5], [10.5, 5.5], [11.5, 5.5]]);
  assert(r.board.map.terrain.length > 0);
  r.board.map.terrain = [];
  assert.deepEqual(guide.apostleRoutes(r, 1, terrain, los), withTerrain);
});

test('推荐移动从已走路线接续换轴，拒绝未对齐时连续同轴的前缀', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HERMESIAN_PURSUER', level: 1 }, 2);
  r.turn = { phase: 'apostle', seat: null, finished: [], aiGuide: 'resolve', aiTarget: 0 };
  const start = { column: 2.5, row: 2.5 };
  const right = { column: 3.5, row: 2.5 };
  const again = { column: 4.5, row: 2.5 };
  r.board.map.pieces.apostle = { ...start, facing: 90 };
  r.board.map.pieces.titans = [{ column: 9, row: 6 }, { column: 19, row: 9 }];

  const shortest = guide.apostleRoutes(r, 1, terrain, los).find(path => path.id === 'horizontal-first');
  reducer.apply(r, host, { type: 'board-apostle-move', id: 'right', from: start, point: right, speed: 6 });
  const [continuation] = guide.apostleRoutes(r, 1, terrain, los);
  assert.equal(guide.apostleRoutes(r, 1, terrain, los).length, 1);
  assert.equal(continuation.firstFacing, 0);
  assert.deepEqual(continuation.centers, shortest.centers.slice(1, 7));
  assert.equal(continuation.stopReason, 'speed-limit');
  reducer.apply(r, host, { type: 'board-apostle-move', id: 'again', from: right, point: again, move: 'right' });
  assert.deepEqual(guide.apostleRoutes(r, 1, terrain, los), []);
  reducer.apply(r, host, { type: 'board-apostle-undo', move: 'again' });
  const [valid] = guide.apostleRoutes(r, 1, terrain, los);
  reducer.apply(r, host, { type: 'board-ai-route', id: 'continue', reach: 1, route: valid.id, stamp: guide.routeStamp(r, valid) });
  assert.deepEqual(r.board.lastApostleMove.route, shortest.centers.slice(0, 7));
  assert.equal(r.board.apostleMovement.remaining, 0);
});

test('手动结束骇物移动后，本次指令技不重新推荐或补发速度', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HERMESIAN_PURSUER', level: 1 }, 2);
  r.turn = { phase: 'apostle', seat: null, finished: [], aiGuide: 'resolve', aiTarget: 0 };
  const start = { column: 2.5, row: 2.5 };
  r.board.map.pieces.apostle = { ...start, facing: 90 };
  r.board.map.pieces.titans = [{ column: 9, row: 6 }, { column: 19, row: 9 }];
  reducer.apply(r, host, { type: 'board-apostle-move', id: 'manual', from: start, point: { column: 3.5, row: 2.5 }, speed: 1 });
  reducer.apply(r, host, { type: 'board-apostle-end', move: 'manual' });
  assert.equal(r.turn.aiManualMovementEnded, true);
  assert.deepEqual(guide.apostleRoutes(r, 1, terrain, los), []);
  reducer.apply(r, host, { type: 'ai-guide', phase: 'apostle', round: 1, value: 'resolve' });
  assert.equal(r.turn.aiManualMovementEnded, undefined);
  assert.equal(r.board.lastApostleMove.id, 'manual');
});

test('目标已在远程攻击范围内时只调整朝向，招牌技也可使用推荐移动', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HERMESIAN_PURSUER', level: 1 }, 2);
  r.turn = { phase: 'apostle', seat: null, finished: [], aiGuide: 'hope-resolve', aiTarget: 0 };
  r.board.map.pieces.apostle = { column: 2.5, row: 2.5, facing: 270 };
  r.board.map.pieces.titans = [{ column: 4, row: 4 }, { column: 9, row: 9 }];
  const [route] = guide.apostleRoutes(r, 2, terrain, los);
  assert.equal(route.steps, 0);
  assert.equal(route.facing, 90);
  reducer.apply(r, host, { type: 'board-ai-route', id: 'turn-only', reach: 2, route: route.id, stamp: guide.routeStamp(r, route) });
  assert.deepEqual(r.board.map.pieces.apostle, { column: 2.5, row: 2.5, facing: 90 });
  assert.equal(r.turn.aiMovement.pending, false);
  assert.equal(r.board.apostleMovement, undefined);
});

test('版图点位由房主或队员标记，经校验且不改变棋子、移动或回合', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  r.turn = { phase: 'titans', seat: null, finished: [] };
  r.heroes[0].player = '点位测试';
  const board = structuredClone(r.board);
  const mark = { type: 'board-ping', id: 'first', point: { column: 20, row: 1 }, by: '伪造姓名' };
  assert.throws(() => reducer.apply(r, { role: 'viewer' }, mark), /只能查看/);
  assert.throws(() => reducer.apply(r, player, { ...mark, point: { column: 20, row: 0 } }), /有效/);
  const now = Date.now();
  reducer.apply(r, player, mark);
  assert.equal(r.boardPing.by, '点位测试');
  assert.ok(r.boardPing.expiresAt >= now + 12000);
  assert.deepEqual(r.board, board);
  assert.equal(r.turn.seat, null);
  reducer.apply(r, host, { ...mark, id: 'second', point: { column: 1, row: 14 } });
  assert.equal(r.boardPing.id, 'second');
  assert.equal(r.boardPing.by, '房主');
  const replacement = { type: 'board-layout', map: r.board.map, layoutRevision: r.board.layoutRevision };
  reducer.apply(r, host, replacement);
  assert.equal(r.boardPing, undefined);
});

test('绝望和神浆独立计数，可从旧状态直接增加，队员不能修改其他英雄', () => {
  const r = room();
  const change = (actor, key, delta, seat = 0) => reducer.apply(r, actor, { type: 'titan-marker', key, delta, seat });
  const original = structuredClone(r.heroes[0].stats);
  change(player, 'despair', 1);
  change(host, 'ambrosia', 1);
  change(player, 'despair', -1);
  assert.throws(() => change(player, 'despair', -1), /范围|上限|下限/);
  assert.throws(() => change(player, 'ambrosia', 1, 1), /自己的英雄/);
  assert.throws(() => change(host, 'danger', 1), /未知/);
  assert.deepEqual(r.heroes[0].markers, { despair: 0, ambrosia: 1 });
  assert.deepEqual(r.heroes[0].stats, original);
  assert.equal(r.heroes[1].markers, undefined);
});

test('武器基础攻击骰与每次命中／单次奖励威力分别读取', () => {
  const [count, perHit, bonus] = gearRolls.weapons.AJ0247;
  assert.equal(count, 2);
  assert.deepEqual(gearRolls.power(perHit, bonus, 2), { red: 3, black: 0, white: 0, raw: 0 });
  assert.deepEqual(gearRolls.power('b', 'r+', 2), { red: 1, black: 2, white: 0, raw: 1 });
  assert.deepEqual(gearRolls.power(perHit, bonus, 0), { red: 0, black: 0, white: 0, raw: 0 });
  const red = titanPanels.forTitan({ typeId: 'dreamwalker', panelId: 'ulyssia' }, titanInventory).powerDice;
  const black = titanPanels.forTitan({ typeId: 'gamechanger' }, titanInventory).powerDice;
  assert.deepEqual(red, { red: 1 });
  assert.deepEqual(black, { black: 1 });
  assert.deepEqual(gearRolls.power(perHit, bonus, 2, red), { red: 4, black: 0, white: 0, raw: 0 });
  assert.deepEqual(gearRolls.power(perHit, bonus, 2, black), { red: 3, black: 1, white: 0, raw: 0 });
  assert.deepEqual(gearRolls.power(perHit, bonus, 0, red), { red: 0, black: 0, white: 0, raw: 0 });
  assert.equal(titanPanels.forTitan({ typeId: 'spartan-dreamwalker' }, titanInventory), null);
  assert.equal(gearRolls.weapons.BJ0900[1], undefined);
  assert.deepEqual(gearRolls.defenseKeywords.AJ0211, ['格挡 1']);
});

test('攻击保存当前英雄的武器，护甲可接在无预填防御骰的闪避之后', () => {
  const r = room();
  r.heroes[0].gear.push({ id: 'AJ0247', count: 1, used: 0 });
  const roll = (id, mode, counts, extra = {}) => reducer.apply(r, player, { type: 'roll', id, seat: 0, mode, counts, ...extra });
  assert.throws(() => roll('bad-weapon', 'attack', { d10: 2 }, { weapon: 'AJ0181' }), /装备的武器/);
  roll('weapon-attack', 'attack', { d10: 2 }, { weapon: 'AJ0247' });
  assert.equal(r.rolls[0].weapon, 'AJ0247');
  roll('weapon-power', 'power', { red: 3 }, { parentRoll: 'weapon-attack' });
  assert.equal(r.rolls[0].parentRoll, 'weapon-attack');
  roll('evade', 'dodge', { d10: 2 });
  roll('armor', 'defense', { red: 1, black: 1, white: 1 }, { parentRoll: 'evade' });
  assert.deepEqual(r.rolls[0].dice.map(die => die.kind), ['red', 'black', 'white']);
  const total = r.rolls[0].dice.reduce((sum, die) => sum + dice.naturalFace(die)[1], 0);
  assert.equal(dice.rollSummary(r.rolls[0]), total + ' 潜力 · 减免 ' + total + ' 凶险');
  assert.equal(dice.rollSummary({ mode: 'defense', dice: [{ kind: 'red', face: 3 }] }), '0 潜力 · 减免 0 凶险');
  assert.equal(dice.rollSummary({ mode: 'defense', dice: [{ kind: 'red', face: 2 }] }), '1 潜力 · 减免 1 凶险');
  assert.throws(() => roll('duplicate', 'defense', { red: 1 }, { parentRoll: 'evade' }), /已结算/);
  assert.throws(() => reducer.apply(r, player, { type: 'reroll', seat: 0, roll: 'armor',
    ids: [r.rolls[0].dice[0].id] }), /护甲投掷不能重掷/);
  assert.throws(() => reducer.apply(r, player, { type: 'convert', seat: 0, roll: 'armor',
    die: r.rolls[0].dice[0].id, symbol: 'potential' }), /只计潜力/);
  for (let i = 0; i < 31; i++) {
    reducer.apply(r, { role: 'player', seat: 1 }, { type: 'roll', id: 'teammate-' + i, seat: 1, mode: 'check', counts: { d10: 1 } });
  }
  assert.equal(r.rolls.find(entry => entry.id === 'armor').parentRoll, 'evade');
  assert.equal(r.rolls.find(entry => entry.id === 'evade').defenseRoll, 'armor');
});

test('only a white ten in an attack or dodge earns the matching critical badge', () => {
  const whiteTen = { kind: 'crit', value: 10 };
  assert.equal(dice.criticalLabel('attack', whiteTen), '关键命中');
  assert.equal(dice.criticalLabel('dodge', whiteTen), '关键闪避');
  assert.equal(dice.criticalLabel('check', whiteTen), '');
  assert.equal(dice.criticalLabel('attack', { kind: 'd10', value: 10 }), '');
  assert.equal(dice.criticalLabel('dodge', { kind: 'crit', value: 9 }), '');
  assert.equal(dice.criticalLabel('dodge', { ...whiteTen, rerolled: true }), '关键闪避');
});

test('ordinary d6 uses standard pip locations for every face', () => {
  const expected = ['2/2', '1/1 3/3', '1/1 2/2 3/3', '1/1 1/3 3/1 3/3',
    '1/1 1/3 2/2 3/1 3/3', '1/1 1/3 2/1 2/3 3/1 3/3'];
  for (const [index, positions] of expected.entries()) {
    const value = index + 1;
    const markup = dice.faceMarkup({ kind: 'armor', value }, '');
    assert.match(markup, new RegExp('aria-label="普通 d6 ' + value + '"'));
    assert.equal([...markup.matchAll(/grid-area:([^"]+)/g)].map(match => match[1]).join(' '), positions);
  }
  assert.equal(dice.faceMarkup({ kind: 'armor', value: 7 }, ''), '');
});

test('循环一逐步结算由房主确认，核对牌面并洗回空的指令技牌堆', () => {
  for (const apostle of ['HEKATON', 'LABYRINTHAUROS', 'HERMESIAN_PURSUER', 'ALPHA_TEMENOS']) {
    const r = room();
    r.board = api.setupRoomBoard({ apostle, level: 1 }, 2);
    const src = 'ps/' + apostle + '/' + apostle + '_AI_I_001.jpg';
    const card = { fileName: src.split('/').at(-1), level: 'I', _room: { face: { src, label: 'AI I 001' } } };
    const pile = deck => ({ deck, discard: [], removed: [], supply: {} });
    r.battleDeck = api.prepareRoomDeck({ apostle, AI: pile([card]), BP: pile([]), lastRevealed: {}, tokens: [] }, apostle);
    const apply = (actor, type, fields = {}) => reducer.apply(r, actor, {
      id: crypto.randomUUID(), type, round: r.round, phase: r.turn?.phase ?? null, ...fields,
    });
    const confirm = value => apply(host, 'ai-guide', { value });
    apply(host, 'turn-phase', { value: 'apostle' });
    assert.throws(() => apply(player, 'ai-guide', { value: 'begin' }), /房主/);
    confirm('begin');
    assert.throws(() => confirm('target'), /步骤/);
    assert.throws(() => apply(host, 'turn-phase', { value: 'titans' }), /逐步结算/);
    for (let pass = 0; pass < 2; pass++) {
      apply(host, 'ai-request');
      assert.equal(r.turn.aiGuide, 'target');
      assert.equal(r.projection.aiPending, true);
      assert.throws(() => apply(host, 'ai-guide-discard', { card: src }), /无法弃置/);
      assert.throws(() => confirm('target'), /目标/);
      apply(host, 'ai-guide', { value: 'target', target: 1 });
      assert.equal(r.turn.aiGuide, 'resolve');
      assert.equal(r.turn.aiTarget, 1);
      assert.throws(() => apply(host, 'ai-guide-discard', { card: src.replace('001', '002') }), /指令技已更新/);
      apply(host, 'ai-guide-discard', { card: src });
      assert.equal(r.turn.aiGuide, 'other');
      assert.equal(r.projection.aiPending, false);
      assert.equal(r.projection.aiDeck.count, 1);
      if (pass === 0) confirm('extra');
    }
    if (apostle === 'HERMESIAN_PURSUER') {
      r.projection.hopeEnds = true;
      r.projection.signature = 'ps/HERMESIAN_PURSUER/HERMESIAN_PURSUER_SIGNATURE_X_001.jpg';
      assert.throws(() => apply(host, 'turn-phase', { value: 'titans' }), /逐步结算/);
      confirm('hope');
      assert.equal(r.turn.aiGuide, 'hope-target');
      apply(host, 'ai-guide', { value: 'hope-target', target: 0 });
      assert.equal(r.turn.aiGuide, 'hope-resolve');
      confirm('hope-resolve');
      assert.equal(r.turn.aiGuide, 'ready');
      assert.equal(r.battleDeck.data.AI.deck.length, 1, '招牌技不进入指令技牌堆');
    }
    apply(host, 'turn-phase', { value: 'titans' });
    assert.equal(r.turn.phase, 'titans');
    assert.equal(r.turn.aiGuide, undefined);
  }
});


test('轮次上一步恢复目标、位置和牌堆，其他行动或旧版本提交不能回滚', () => {
  const { captureTurnUndo, canUndoTurn, undoTurn } = api;
  const host = { role: 'host' };
  const room = { revision: 7, turn: { phase: 'apostle', aiGuide: 'target' },
    board: { layoutRevision: 2, map: { column: 4 } },
    battleDeck: { revision: 3, operation: 'draw', data: ['A', 'B'] },
    projection: { aiPending: true } };
  const saved = captureTurnUndo(room, host, { type: 'ai-guide-discard' });
  assert.equal(captureTurnUndo(room, host, { type: 'roll' }), null);
  assert.equal(captureTurnUndo(room, { role: 'player' }, { type: 'turn-finish' }), null);
  room.turnUndo = saved;
  room.revision = 8;
  room.turn.aiGuide = 'other';
  room.board.layoutRevision = 3;
  room.board.map.column = 8;
  room.battleDeck.revision = 4;
  room.battleDeck.data.shift();
  room.projection.aiPending = false;
  assert.equal(canUndoTurn(room), true);
  assert.throws(() => undoTurn(room, { role: 'player' }, { revision: 8 }), { status: 403 });
  assert.throws(() => undoTurn(room, host, { revision: 7 }), { status: 409 });
  undoTurn(room, host, { id: 'undo', revision: 8 });
  assert.equal(room.turn.aiGuide, 'target');
  assert.deepEqual(room.board, { layoutRevision: 4, map: { column: 4 } });
  assert.deepEqual(room.battleDeck, { revision: 5, operation: 'undo', data: ['A', 'B'] });
  assert.equal(room.projection.aiPending, true);
  room.revision++;
  assert.equal(canUndoTurn(room), false);
});

test('倒地禁止主动行动，保留非主动移位并在后续回合起身', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  r.board.map.terrain = [];
  r.board.map.pieces = { apostle: { column: 8.5, row: 7.5, facing: 0 },
    titans: [{ column: 7, row: 7 }, { column: 5, row: 5 }] };
  r.heroes[0].gear = [{ id: 'AJ0185', count: 1, used: 0 }];
  r.heroes[1].condition = 'dead';
  const act = (type, fields = {}, actor = player) => reducer.apply(r, actor,
    { type, id: type, round: r.round, phase: r.turn?.phase ?? null, seat: 0, ...fields });
  act('condition', { value: 'down' });
  act('turn-phase', { value: 'titans' }, host);
  act('turn-take');
  const from = { ...r.board.map.pieces.titans[0] };
  const move = { from, point: { ...from, row: 8 }, speed: 5 };
  assert.throws(() => act('board-move', move), /倒地/);
  assert.throws(() => act('board-move', { ...move, ability: true }), /倒地/);
  assert.throws(() => act('attack-declare', { weapon: 'AJ0185' }), /倒地/);
  assert.throws(() => act('turn-free', { name: '牌面行动' }), /倒地/);
  assert.throws(() => act('roll', { mode: 'attack', counts: { d10: 1 }, weapon: 'AJ0185' }), /倒地/);
  assert.throws(() => act('roll', { mode: 'dodge', counts: { d10: 1 } }), /倒地/);
  assert.deepEqual(r.board.map.pieces.titans[0], from);
  assert.equal(r.board.titanMoves, undefined);
  assert.equal(r.heroes[0].stats.rage, 0);
  assert.equal(r.rolls.length, 0);
  act('roll', { mode: 'defense', counts: { red: 1 } });
  act('board-move', { ...move, forced: true }, host);
  assert.deepEqual(r.board.map.pieces.titans[0], move.point);
  act('board-end-move', { move: 'board-move', forced: true }, host);
  act('turn-finish');
  assert.equal(r.heroes[0].condition, 'rising');
  act('round', {}, host);
  act('turn-phase', { value: 'titans' }, host);
  act('turn-take');
  assert.equal(r.heroes[0].condition, 'standing');

  act('condition', { value: 'down' });
  act('turn-finish');
  assert.equal(r.heroes[0].condition, 'down', '当回合被击倒不在同一回合翻面');
  act('round', {}, host);
  act('turn-phase', { value: 'titans' }, host);
  act('turn-take');
  act('turn-finish');
  assert.equal(r.heroes[0].condition, 'rising');
});

test('线上普通移动与作战各用一次，可任选先后，宣告只增加一次怒气', () => {
  for (const movesFirst of [false, true]) {
    const r = room();
    r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
    r.board.map.terrain = [];
    r.board.map.pieces = { apostle: { column: 8.5, row: 7.5, facing: 0 },
      titans: [{ column: 7, row: 7 }, { column: 5, row: 5 }] };
    r.heroes[0].gear = [{ id: 'AJ0185', count: 1, used: 0 }];
    r.turn = { phase: 'titans', seat: null, finished: [] };
    const act = (type, data = {}, who = player) => reducer.apply(r, who,
      { type, seat: 0, id: type, phase: 'titans', round: 1, ...data });
    const move = () => {
      const from = r.board.map.pieces.titans[0];
      act('board-move', { point: { ...from, row: 8 }, from, speed: 5, move: null });
      assert.throws(() => act('attack-declare', { weapon: 'AJ0185' }), /结束移动|已使用/);
      act('board-end-move', { move: 'board-move' });
      assert.throws(() => act('board-move', { point: from, from: r.board.map.pieces.titans[0], speed: 5 }), /普通移动已用完|可行动的回合/);
    };
    const origin = r.board.map.pieces.titans[0];
    r.board.map.pieces.titans[0] = { column: 3, row: 2 };
    assert.throws(() => act('attack-declare', {
      weapon: 'AJ0185', range: { kind: 'ranged', min: 2, max: 20 },
    }), /有效射程和视线/);
    assert.equal(r.heroes[0].stats.rage, 0);
    assert.equal(r.turn.seat, null);
    r.board.map.pieces.titans[0] = origin;
    if (movesFirst) {
      move();
      assert.equal(r.turn.seat, 0);
    }
    assert.throws(() => act('roll', { mode: 'attack', counts: { d10: 2 }, weapon: 'AJ0185' }), /先宣告/);
    act('gear-card', { key: 'AJ0185', slot: 0, value: 'exhausted' });
    assert.throws(() => act('attack-declare', { weapon: 'AJ0185' }), /未横置/);
    act('gear-card', { key: 'AJ0185', slot: 0, value: 'ready' });
    act('attack-declare', { weapon: 'AJ0185' });
    assert.equal(r.turn.seat, 0);
    assert.throws(() => act('attack-declare', { weapon: 'AJ0185' }), /已使用/);
    assert.equal(r.heroes[0].stats.rage, 1);
    assert.deepEqual(r.priorityTarget, { seat: 0, locked: false });
    assert.throws(() => act('turn-finish'), /正在结算/);
    const from = r.board.map.pieces.titans[0];
    assert.throws(() => act('board-move', { point: { ...from, column: 6 }, from, speed: 5 }), /正在结算作战/);
    act('roll', { id: 'attack-roll', mode: 'attack', counts: { d10: 2 }, weapon: 'AJ0185' });
    r.pool.opening = 3;
    act('attack-check', { roll: 'attack-roll', value: 'miss' });
    assert.equal(r.pool.opening, 0);
    r.battleDeck = {};
    assert.throws(() => act('bp-request'), /第一能力时段/);
    assert.throws(() => act('roll', { mode: 'power', parentRoll: 'attack-roll', counts: { red: 1 } }), /揭示/);
    act('attack-finish');
    if (!movesFirst) move();
    assert.throws(() => act('turn-finish'), /已经结束/);
    assert.deepEqual(r.turn, { phase: 'titans', seat: null, finished: [0] });
  }
});

test('奖励攻击独立于回合行动，支持骇物轮次、取消、触发方归属和威力结算', () => {
  for (const phase of ['titans', 'apostle']) {
    const r = room(), attacker = { role: 'player', seat: 1 };
    r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
    r.board.map.terrain = [];
    r.board.map.pieces = { apostle: { column: 8.5, row: 7.5, facing: 0 },
      titans: [{ column: 7, row: 7 }, { column: 7, row: 8 }] };
    r.heroes[1].gear = [{ id: 'AJ0185', count: 1, used: 0 }];
    r.turn = phase === 'titans' ? { phase, seat: 0, finished: [1], actions: { hold: true, movementUsed: true, attack: { stage: 'done' } } }
      : { phase, seat: null, finished: [], aiGuide: 'resolve', aiTarget: 1 };
    const originalTurn = structuredClone(r.turn);
    const face = type => ({ type, level: 'I', index: 1, _room: {
      face: { src: `ps/HEKATON/HEKATON_${type}_I_001.jpg`, label: type },
      back: { src: `ps/HEKATON/HEKATON_${type}_I_001_BACK.jpg` }, tier: 'I',
    } });
    const pile = type => ({ deck: [face(type)], discard: [], removed: [], supply: { II: [], III: [] } });
    const deck = { apostle: 'HEKATON', lastRevealed: {}, tokens: [], AI: pile('AI'), BP: { ...pile('BP'), damage: [] } };
    r.battleDeck = api.prepareRoomDeck(deck, 'HEKATON');
    r.projection = api.roomDeckProjection(r.battleDeck, {});
    const act = (type, data = {}, who = attacker) => reducer.apply(r, who,
      { type, id: type, seat: 1, round: 1, phase, ...data });
    if (phase === 'apostle') {
      r.projection.aiPending = true;
    }
    act('bonus-attack-start', { id: 'cancelled' });
    act('bonus-attack-cancel', { bonusId: 'cancelled' });
    assert.deepEqual(r.turn, originalTurn);
    assert.equal(r.heroes[1].stats.rage, 0);

    act('bonus-attack-start', { id: 'bonus' });
    const action = (type, data = {}) => act(type, { bonusId: 'bonus', ...data });
    assert.throws(() => act('attack-declare', { weapon: 'AJ0185' }), /奖励攻击状态/);
    assert.throws(() => action('bp-request'), /第一能力时段/);
    // Cached clients may still send the removed choice. Both payloads add Rage.
    action('attack-declare', { weapon: 'AJ0185', ...(phase === 'apostle' && { addRage: false }) });
    assert.equal(r.heroes[1].stats.rage, 1);
    assert.deepEqual(r.priorityTarget, { seat: 1, locked: false });
    assert.throws(() => action('attack-declare', { weapon: 'AJ0185' }), /已使用/);
    assert.equal(r.heroes[1].stats.rage, 1);
    assert.throws(() => action('bonus-attack-cancel'), /步骤已经变化/);
    assert.throws(() => act('turn-phase', { value: 'titans' }, host), /结束当前奖励攻击/);
    assert.throws(() => act('roll', { bonusId: 'bonus', seat: 0, mode: 'attack', counts: { d10: 1 } }, host), /当前奖励攻击/);
    action('roll', { id: 'attack', mode: 'attack', weapon: 'AJ0185', counts: { d10: 2 } });
    for (const hits of [0, 1.5, 3]) {
      assert.throws(() => action('attack-check', { roll: 'attack', value: 'hit', hits }), /实际命中数/);
    }
    const hits = phase === 'titans' ? 2 : undefined;
    action('attack-check', { roll: 'attack', value: 'hit', hits });
    assert.equal(r.turn.bonusAttack.hits, hits);
    const power = { id: 'power', mode: 'power', parentRoll: 'attack', counts: { red: 1 }, revealBp: true };
    assert.throws(() => action('roll', power), /揭示本次攻击/);
    action('attack-first');
    const beforeReveal = structuredClone(r.battleDeck);
    assert.throws(() => action('roll', { ...power, counts: { red: 0 } }), /至少一枚/);
    assert.throws(() => action('roll', { ...power, round: 0 }), /攻击已更新/);
    assert.deepEqual(r.battleDeck, beforeReveal);
    assert.equal(r.rolls.length, 1);
    if (phase === 'apostle') {
      action('bp-request');
      assert.equal(r.battleDeck.bpSeat, 1);
    }
    let powerId = power.id;
    if (phase === 'titans') {
      r.revision = 0;
      const viewers = {};
      const sockets = ['host', 'viewer', 'legacy'].map(role => ({
        deserializeAttachment: () => ({ role: role === 'legacy' ? 'viewer' : role,
          patches: true, cardPatches: true, attackPatches: role !== 'legacy' }),
        send: data => { viewers[role] = JSON.parse(data); },
      }));
      const sender = { deserializeAttachment: () => ({ ...attacker, patches: true, cardPatches: true, attackPatches: true }) };
      const transport = Object.assign(Object.create(BattleRoom.prototype), {
        save: () => {},
        ctx: { getWebSockets: () => [sender, ...sockets], storage: { transactionSync: write => write() } },
        sql: { exec: () => ({ toArray: () => [] }) },
      });
      powerId = crypto.randomUUID();
      const body = { ...power, type: 'roll', id: powerId, seat: 1, round: 1, phase, bonusId: 'bonus' };
      const { roomPatch } = transport.action(r, attacker, body, [], undefined, sender);
      assert.equal(roomPatch.rolls.latest.id, body.id);
      assert.equal(roomPatch.room.projection.bpPending, true);
      assert.equal(roomPatch.room.bpSeat, 1);
      assert.equal(roomPatch.room.hostBattleDeck, undefined);
      assert.equal(viewers.host.roomPatch.room.hostBattleDeck.revision, beforeReveal.revision + 1);
      assert.equal(viewers.viewer.roomPatch.room.hostBattleDeck, undefined);
      assert.equal(viewers.legacy.room.projection.bpPending, true);
    } else {
      action('roll', power);
    }
    assert.equal(r.battleDeck.bpSeat, 1);
    assert.equal(r.battleDeck.revision, beforeReveal.revision + 1);
    assert.equal(r.rolls[0].parentRoll, 'attack');
    assert.throws(() => action('roll', { ...power, id: 'second-power' }), /揭示本次攻击/);
    assert.equal(r.battleDeck.revision, beforeReveal.revision + 1);
    assert.equal(r.rolls.length, 2);
    const pending = forced.bpResponse(r);
    assert.equal(pending.seat, 1);
    action('bp-settle', { id: 'bp-result', roll: powerId, value: 1, card: face('BP')._room.face.src });
    assert.equal(r.battleStats[1].damage, 1);
    assert.equal(r.battleStats[0]?.damage ?? 0, 0);
    assert.deepEqual(forced.bpResponse(r), { seat: 1, id: 'bp-result', settled: true });
    const effect = { kind: 'knockback', source: 'apostle', target: 1, amount: 1, trigger: 'bp', bpResponseId: 'bp-result' };
    const move = (input, who = host) => act('board-forced-effect', { effect: input, stamp: forced.stamp(r, input) }, who);
    assert.throws(() => move({ ...effect, bpResponseId: pending.id }), /响应步骤已更新/);
    assert.throws(() => move({ ...effect, target: 0 }), /当前部位牌的攻击者/);
    assert.throws(() => move(effect, player), /自己参与/);
    move(effect, phase === 'titans' ? host : attacker);
    assert.deepEqual(r.board.map.pieces.titans[1], { column: 6, row: 8 });
    assert.equal(r.battleStats[1].damage, 1);
    assert.equal(r.projection.bpPending, false);
    r.pool.opening = 2;
    action('attack-clear');
    assert.equal(r.pool.opening, 0);
    assert.throws(() => move(effect), /响应步骤已更新/);
    action('attack-finish');
    assert.deepEqual(r.turn, originalTurn);
    assert.equal(r.rolls[0].bonusId, 'bonus');
    assert.equal(r.rolls[0].bpOutcome, 1);
    assert.throws(() => action('roll', { mode: 'power', parentRoll: 'attack', counts: { red: 1 } }), /当前奖励攻击/);
  }
});

test('装备响应按就绪状态、发动时机、凶险与同名限制登记', () => {
  const r = room();
  const hero = r.heroes[0];
  hero.gear = ['AJ0199','AJ0211','AJ0261','AJ0262','AJ0269'].map(id => ({id, name:id, count:1, used:0}));
  r.turn = { phase:'apostle', aiGuide:'target', aiTarget:0 };
  r.projection = { aiPending:true, ai:{src:'ai.jpg'} };
  assert.equal(dice.responseSource(r, 'ai'), null);
  r.turn.aiGuide = 'resolve';
  r.turn.responseWindow = { ...dice.responseSource(r, 'ai'), id:'window', used:[] };
  const use = (gearId, name) => reducer.apply(r, player, {
    type:'response-use', gearId, name, windowId:'window', round:r.round, phase:r.turn.phase
  });
  assert.throws(() => use('AJ0211', '格挡 1'), /没有该响应/);
  assert.throws(() => use('AJ0262', '随行移动'), /非目标/);
  assert.throws(() => use('AJ0269', '挑衅'), /需要凶险/);
  hero.stats.danger = 6;
  use('AJ0269', '挑衅');
  hero.gear[0].used = 1;
  assert.throws(() => use('AJ0199', '反射'), /未就绪/);
  use('AJ0211', '反射');
  assert.equal(r.turn.responseWindow.used.at(-1).source, 'AJ0211');
  assert.throws(() => use('AJ0261', '高级反射'), /本窗口已使用/);
});

test('响应窗口绑定同张牌的具体步骤，保留归属并允许不同泰坦各记录同名能力', () => {
  const r = room();
  const member = { role: 'player', seat: 1 };
  r.board = api.setupRoomBoard({ apostle: 'HERMESIAN_PURSUER', level: 1 }, 2);
  r.board.map.terrain = [];
  const act = (actor, type, fields = {}) => reducer.apply(r, actor, { type, round: r.round, phase: r.turn.phase, ...fields });
  const cases = [
    { source: 'ai', turn: { phase: 'apostle', seat: null, finished: [], aiGuide: 'resolve', aiTarget: 0 },
      projection: { aiPending: true, ai: { src: 'ai.jpg' } }, label: '指令技响应' },
    { source: 'ai', turn: { phase: 'titans', seat: null, finished: [], aiGuide: 'signature-resolve', aiSignatureId: 'signature-1', aiTarget: 0 },
      projection: { signature: 'signature.jpg' }, label: '招牌技响应' },
    { source: 'bp', turn: { phase: 'titans', seat: 0, finished: [], actions: { movementUsed: true,
      attack: { stage: 'power', roll: 'attack', powerRoll: 'power' } } },
      projection: { bpPending: true, bp: { src: 'bp.jpg' } }, label: '部位牌响应' },
  ];
  for (const { source, turn, projection, label } of cases) {
    r.turn = turn;
    r.projection = projection;
    r.battleDeck = { revision: 3, bpSeat: source === 'bp' ? 0 : undefined };
    const before = structuredClone(r.turn);
    const context = dice.responseSource(r, source);
    assert.equal(context.label, label);
    const open = { id: 'response-1', source, context: context.key };
    assert.throws(() => act(host, 'response-open', { ...open, context: 'stale' }), /牌面步骤/);
    assert.throws(() => act(member, 'response-open', open), /当前结算者/);
    act(player, 'response-open', open);
    assert.throws(() => act(host, 'response-open', { ...open, id: 'race' }), /窗口开放/);
    assert.throws(() => act(host, 'round'), /结束当前响应窗口/);
    assert.throws(() => act(player, 'turn-free', { seat: 0, name: '移动' }), /结束当前响应窗口/);
    assert.throws(() => act(host, source === 'ai' ? 'ai-guide-discard' : 'bp-settle'), /结束当前响应窗口/);
    act(player, 'response-use', { windowId: 'response-1', name: '急 停' });
    assert.throws(() => act(player, 'response-use', { windowId: 'response-1', name: '急停' }), /同名能力/);
    assert.throws(() => act(member, 'response-use', { windowId: 'response-1', name: '急停' }), /仅当前响应泰坦/);
    assert.throws(() => act(host, 'response-use', { windowId: 'response-1', seat: 1, name: '急停' }), /仅当前响应泰坦/);
    assert.deepEqual(r.turn.responseWindow.used.map(entry => entry.seat), [0]);
    const pieces = r.board.map.pieces;
    const from = pieces.titans[0] = { column: 2, row: 2 };
    assert.throws(() => act(member, 'board-move', { seat: 1, ability: true }), /仅当前响应泰坦/);
    act(player, 'board-move', { id: 'response-move', seat: 0, from, point: { column: 2, row: 3 }, speed: 1, ability: true });
    assert.throws(() => act(host, 'response-close', { windowId: 'response-1' }), /结束本窗口内/);
    act(player, 'board-end-move', { seat: 0, move: 'response-move', ability: true });
    assert.throws(() => act(member, 'response-close', { windowId: 'response-1' }), /开启者/);
    act(player, 'response-close', { windowId: 'response-1' });
    assert.deepEqual(r.turn, before);
    act(host, 'response-open', { ...open, id: 'response-2' });
    assert.throws(() => act(host, 'response-close', { windowId: 'response-1' }), /已更换或关闭/);
    assert.deepEqual(r.turn.responseWindow.used, []);
    act(host, 'response-close', { windowId: 'response-2' });
    assert.deepEqual(r.turn, before);
  }
});

test('首次合法自由行动开回合，过时起手不会接管，保留待办时两项用完须主动收尾', () => {
  const r = room();
  const member = { role: 'player', seat: 1 };
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  r.turn = { phase: 'titans', seat: null, finished: [] };
  const act = (actor, type, fields = {}) => reducer.apply(r, actor, {
    type, id: type, seat: actor.seat ?? 0, round: 1, phase: 'titans', ...fields,
  });
  assert.throws(() => act(player, 'turn-free', { name: ' ', turnStart: 0 }), /能力名称/);
  assert.equal(r.turn.seat, null);
  act(player, 'turn-free', { name: '准备', turnStart: 0 });
  assert.equal(r.turn.seat, 0);
  assert.throws(() => act(member, 'turn-free', { name: '预备', turnStart: 0 }), /已有泰坦/);
  assert.throws(() => act(player, 'turn-free', { name: '准备' }), /同名能力/);
  act(player, 'turn-hold', { value: true });
  act(player, 'turn-spend', { value: 'movement' });
  act(player, 'turn-spend', { value: 'attack' });
  assert.equal(r.turn.seat, 0);
  assert.throws(() => act(player, 'turn-free', { name: '准备二' }), /两项普通行动/);
  act(player, 'turn-hold', { value: false });
  assert.deepEqual(r.turn, { phase: 'titans', seat: null, finished: [0] });
  assert.throws(() => act(member, 'turn-free', { name: '预备', turnStart: 0 }), /已有泰坦/);
  act(host, 'turn-take', { seat: 1, turnStart: 1 });
  assert.equal(r.turn.seat, 1);
  act(member, 'turn-finish');
  assert.deepEqual(r.turn, { phase: 'titans', seat: null, finished: [0, 1] });
});


test('小队准备确认独立于保存配装，配装实际变化后需重新确认', () => {
  const r = room();
  const kit = { player: '', titanId: 't', gear: {} };
  r.heroes[0].player = '队员';
  r.squad = { phase: 'prep', battleNumber: 0, gearNames: {}, stock: {
    loadouts: { h0: kit }, titans: [{ id: 't', count: 1, typeId: 'dreamwalker' }], arsenal: {},
  } };
  const act = (type, fields, actor = player) => applySquad(r, actor, { type, seat: 0, ...fields }, random);
  act('squad-ready', { ready: true, base: kit });
  assert.deepEqual(squadView(r, host).ready, [true, false]);
  act('squad-kit', { base: kit, kit });
  assert.equal(squadView(r, host).ready[0], true);
  act('squad-kit', { base: kit, kit: { ...kit, titanPanelId: 'solon' } });
  assert.equal(squadView(r, host).ready[0], false);
  assert.throws(() => act('squad-ready', { ready: true, base: kit }), /配装已变化/);
  act('squad-ready', { ready: true, base: r.squad.stock.loadouts.h0 });
  assert.equal(squadView(r, host).ready[0], true);
  act('squad-phase', { phase: 'story' }, host);
  act('squad-phase', { phase: 'prep' }, host);
  assert.deepEqual(squadView(r, host).ready, [false, false]);
});

test('房主战利品入账与跳过互斥，确认可重试且限定当前复盘', () => {
  const r = room();
  r.squad = { phase: 'story', battleNumber: 2, recap: { battleNumber: 2, lootVersion: 2 } };
  const act = (status, number = 2, actor = host) =>
    applySquad(r, actor, { type: 'squad-loot', status, battleNumber: number }, random);
  assert.throws(() => act('skip', 2, player), /只有房主/);
  assert.throws(() => act('skip', 1), /已切换/);
  assert.throws(() => act('loot'), /正在入账/);
  act('recording');
  act('recording');
  assert.throws(() => act('skip'), /正在入账/);
  assert.throws(() => applySquad(r, host, { type: 'squad-phase', phase: 'prep' }, random), /请先完成/);
  act('loot');
  act('loot');
  act('recording');
  assert.equal(r.squad.recap.lootStatus, 'loot');
  r.squad.recap = { battleNumber: 2, lootVersion: 2 };
  act('skip');
  act('skip');
  assert.throws(() => act('recording'), /已结算/);
  assert.equal(r.squad.recap.lootStatus, 'skip');
});

test('旧普通小队先核对已有入账，航行场次仍由稳定来源直接结算', () => {
  const r = room();
  r.squad = { phase: 'story', battleNumber: 1, recap: { battleNumber: 1 } };
  const act = status => applySquad(r, host, { type: 'squad-loot', status, battleNumber: 1 }, random);
  assert.throws(() => act('recording'), /核对旧版/);
  assert.throws(() => act('skip'), /核对旧版/);
  act('legacy-posted'); act('legacy-posted');
  for (const status of ['legacy-unposted', 'recording', 'skip', 'loot']) assert.throws(() => act(status));
  r.squad.recap = { battleNumber: 1 };
  act('legacy-unposted'); act('legacy-unposted');
  assert.throws(() => act('legacy-posted'));
  act('recording'); act('loot');
  r.squad.recap = { battleNumber: 1 };
  act('legacy-receipt'); act('legacy-receipt');
  assert.equal(r.squad.recap.lootStatus, 'loot');
  r.squad.recap = { battleNumber: 1 };
  r.squad.voyage = 'existing-voyage';
  act('recording'); act('loot');
  assert.throws(() => act('legacy-unposted'));
});

test('补投威力保留原骰和攻击阶段，限制颜色、数量和已结算结果', () => {
  const r = room();
  r.turn = { phase: 'titans', seat: 0, finished: [], actions: { attack: { stage: 'power', powerRoll: 'p' } } };
  const original = { id: 'old', kind: 'red', face: 2, original: 2 };
  const roll = { id: 'p', round: 1, seat: 0, mode: 'power', dice: [{ ...original }] };
  r.rolls.push(roll);
  const extra = kind => reducer.apply(r, player, { type: 'supplement-power', seat: 0, roll: 'p', kind });
  extra('black');
  assert.deepEqual(roll.dice[0], original);
  assert.equal(roll.dice[1].supplemental, true);
  assert.equal(r.turn.actions.attack.stage, 'power');
  assert.throws(() => extra('crit'));
  for (let i = 1; i < dice.limits.black; i++) extra('black');
  assert.throws(() => extra('black'));
  roll.bpOutcome = 1;
  assert.throws(() => extra('white'));
});

test('骇物轮末招牌技完成后返回原步骤', () => {
  const r = room();
  r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
  r.projection = { signature: 'HEKATON', aiPending: false };
  r.turn = { phase: 'apostle', aiGuide: 'other' };
  const act = (value, data = {}) => reducer.apply(r, host, { phase: 'apostle', round: 1, type: 'ai-guide', value, ...data });
  act('signature-begin', { id: 's' });
  act('signature-target', { signatureId: 's', target: 1 });
  act('signature-resolve', { signatureId: 's' });
  assert.deepEqual(r.turn, { phase: 'apostle', aiGuide: 'other' });
});

test('部位牌响应中插入招牌技，校验来源并保留普通或奖励攻击', () => {
  for (const bonus of [false, true]) {
    const r = room();
    r.board = api.setupRoomBoard({ apostle: 'HEKATON', level: 1 }, 2);
    r.projection = { signature: 'HEKATON', bpPending: true };
    r.battleDeck = { revision: 7, bpSeat: 0 };
    const attack = { seat: 0, stage: 'power', powerRoll: 'p', id: 'attack' };
    r.turn = { phase: 'titans', seat: 0, ...(bonus ? { bonusAttack: attack } : { actions: { attack } }) };
    const act = (value, data = {}) => reducer.apply(r, host, { phase: 'titans', round: 1, type: 'ai-guide', value, ...data });
    assert.throws(() => act('signature-begin', { seat: 0, bpResponseId: 'pending:6' }));
    act('signature-begin', { id: 'sig', seat: 0, bpResponseId: 'pending:7' });
    assert.throws(() => reducer.apply(r, host, { type: 'bp-settle', round: 1, seat: 0 }), /招牌技/);
    act('signature-target', { signatureId: 'sig', target: 1 });
    act('signature-resolve', { signatureId: 'sig' });
    assert.equal(attack.stage, 'power');
    assert.equal(r.turn.aiSignatureId, undefined);
  }
});

test('净凶险为零时保存受击结果，同一投掷只结算一次', () => {
  const r = room(4);
  r.rolls.push({ id:'dodge', mode:'dodge', seat:0, round:1 });
  const action = { type:'trauma-draw', mode:'hit', id:'hit', amount:0, seat:0, defenseRoll:'dodge' };
  reducer.apply(r, player, action);
  assert.deepEqual(r.rolls[0].hitResult, { amount:0, drew:false });
  assert.equal(r.heroes[0].stats.danger, 4);
  assert.equal(r.trauma.drawn.length, 0);
  assert.throws(() => reducer.apply(r, host, action), /已结算/);
});

test('指令技中结算招牌技后回到原目标，原牌仍待弃置', () => {
  const r = room();
  r.board = { apostle:'HEKATON' };
  r.projection = { aiPending:true, ai:{src:'ai.jpg'}, signature:'sig.jpg' };
  r.turn = { phase:'apostle', aiGuide:'resolve', aiTarget:1, aiMovement:{steps:0}, finished:[] };
  const before = structuredClone(r.turn);
  const act = (value, data) => reducer.apply(r, host, { type:'ai-guide', phase:'apostle', round:1, value, ...data });
  act('signature-begin', { id:'sig', sourceAi:'ai.jpg' });
  act('signature-target', { signatureId:'sig', target:0 });
  act('signature-resolve', { signatureId:'sig' });
  assert.deepEqual(r.turn,before);
  assert.equal(r.projection.aiPending,true);
});

test('走位和腾跃与同档标记一并提交，阻挡、旧位置和重复提交不改变标记池', () => {
  const r = room();
  const attack = { roll:'a', stage:'second' };
  r.turn = { phase:'titans', seat:0, finished:[], actions:{ attack } };
  r.board = api.setupRoomBoard({ apostle:'HEKATON', level:1 }, 2);
  const pieces = r.board.map.pieces;
  pieces.apostle = { column:10.5, row:7.5, facing:0 };
  pieces.titans = [{column:8,row:7},{column:13,row:7}];
  r.board.map.terrain = [];
  r.heroes[0].titan = { typeId:'tt_mazerunner' };
  r.heroes[0].stats.rage = 2;
  const place = (threshold, from, point) => reducer.apply(r, player, { type:'attack-kratos', seat:0,
    roll:'a', table:'tt_mazerunner', threshold, option:0, from, point });
  const start = pieces.titans[0], adjacent = {column:9,row:7}, opposite = {column:12,row:7};
  assert.throws(() => place(1,adjacent,adjacent), /落点/);
  assert.throws(() => place(1,start,opposite), /落点/);
  place(1,start,adjacent);
  assert.deepEqual(pieces.titans[0],adjacent);
  assert.equal(r.pool.opening,1);
  assert.throws(() => place(1,adjacent,start), /已经选择/);
  pieces.titans[1] = opposite;
  assert.throws(() => place(2,adjacent,opposite), /落点/);
  assert.equal(r.pool.break,undefined);
  pieces.titans[1] = start;
  place(2,adjacent,opposite);
  assert.deepEqual(pieces.titans[0],opposite);
  assert.equal(r.pool.break,1);
  assert.ok(!r.turn.actions.movementUsed);
});

test('以拳还拳等待动作结束，房主可暂缓，确认后移除全部特性标记', () => {
  const r = room();
  r.board = api.setupRoomBoard({apostle:'HEKATON',level:3}, 2);
  r.turn = {phase:'titans',seat:0,finished:[],actions:{attack:{stage:'second'}}};
  const pile = () => ({ deck:[], removed:[], discard:[], supply:{} });
  const cm = { file:'CM.jpg', criticalMass:true, count:4 };
  const armor = { file:'CM.jpg', count:1 };
  r.battleDeck = api.prepareRoomDeck({apostle:'HEKATON', AI:pile(), BP:pile(), tokens:[cm,armor], lastRevealed:{}}, 'HEKATON');
  r.projection = api.roomDeckProjection(r.battleDeck,{signature:'ps/HEKATON/s.jpg'});
  const act = {id:'retaliation', type:'hekaton-retaliation', round:1, phase:'titans', deckRevision:1,value:'resolve'};
  assert.throws(() => reducer.apply(r,host,act), /当前动作/);
  r.turn.actions.attack.stage = 'done';
  assert.throws(() => reducer.apply(r,player,act), /房主/);
  reducer.apply(r,host,{...act,value:'defer'});
  assert.equal(r.turn.retaliationDeferred,1);
  assert.equal(r.battleDeck.data.tokens[0].count,4);
  reducer.apply(r,host,act);
  assert.deepEqual(r.battleDeck.data.tokens,[armor]);
  assert.equal(r.turn.aiGuide,'signature-target');
  assert.throws(() => reducer.apply(r,host,act), /当前动作/);
});

test('爪钉矛的走位可选择两格路径，只结算一次', () => {
  const r = room(), attack = {roll:'a', weapon:'AJ0273', stage:'second'};
  r.board = api.setupRoomBoard({apostle:'HEKATON',level:2}, 2);
  r.board.map.terrain = [];
  r.board.map.pieces.titans[0] = {column:4,row:4};
  r.turn = {phase:'titans',seat:0,finished:[],actions:{attack}};
  const move = row => reducer.apply(r,player,{type:'attack-weapon-move', id:'step',seat:0,roll:'a', from:{column:4,row:4}, point:{column:4,row}});
  assert.throws(() => move(7), /落点/);
  move(6);
  assert.deepEqual(r.board.map.pieces.titans[0],{column:4,row:6});
  assert.equal(r.board.lastTitanMove.route.length,3);
  assert.throws(() => move(5), /走位/);
  assert.ok(!r.turn.actions.movementUsed);
});

test('切换备战骇物采用该英雄的独立方案，旧目标保存失效，剧情恢复通用配装', () => {
  const r = room();
  const id = r.heroes[0].id;
  const kit = gear => ({ player:'', titanId:'', gear });
  const general = kit({AJ0163:1});
  const counter = kit({AJ0173:1});
  r.squad = { phase:'prep', battleNumber:0, stock:{arsenal:{AJ0163:{quantity:2},AJ0173:{quantity:2}}, titans:[], loadouts:{[id]:general},
    bossLoadouts:{HEKATON:{[id]:counter}}}, gearNames:{AJ0163:'武器',AJ0173:'矛'} };
  const target = boss => applySquad(r,host,{type:'squad-prep-boss',boss,battleNumber:0},random);
  target('HEKATON');
  assert.deepEqual(r.squad.stock.loadouts[id].gear,counter.gear);
  const base = r.squad.stock.loadouts[id];
  target('LABYRINTHAUROS');
  assert.deepEqual(r.squad.stock.loadouts[id].gear,general.gear);
  assert.throws(() => applySquad(r,player,{type:'squad-kit',boss:'HEKATON',seat:0,base,kit:counter},random), /备战目标/);
  applySquad(r,player,{type:'squad-kit',boss:'LABYRINTHAUROS',seat:0,base:general,kit:kit({})},random);
  target('HEKATON');
  assert.deepEqual(r.squad.stock.loadouts[id].gear,counter.gear);
  target('LABYRINTHAUROS');
  assert.deepEqual(r.squad.stock.loadouts[id].gear,{});
  applySquad(r,host,{type:'squad-phase',phase:'story'},random);
  assert.deepEqual(r.squad.stock.loadouts[id].gear,general.gear);
});

test('第一时段武器能力按当前攻击与凶险结算一次', () => {
  for (const [weapon, danger, breaks] of [['AJ0183',0,2],['AJ0230',0,1],['AJ0187',6,1],['AJ0175',0,1],['AJ0185',0,1],['AJ0193',6,0]]) {
    const r = room(), attack = { roll:'a', weapon, stage:'first' };
    r.board = api.setupRoomBoard({apostle:'HEKATON',level:2}, 2);
    r.turn = {phase:'titans',seat:0,finished:[],actions:{attack}};
    r.pool.break = 0;
    const stats = r.heroes[0].stats;
    stats.danger = 0;
    stats.fate = 0;
    const settle = roll => reducer.apply(r,player,{type:'attack-weapon-first',id:'ability',seat:0,roll});
    assert.throws(() => settle('stale'), /无法结算/);
    if (danger) assert.throws(() => settle('a'), /无法结算/);
    stats.danger = danger;
    settle('a');
    assert.equal(r.pool.break, breaks);
    assert.equal(stats.fate, Number(weapon === 'AJ0193'));
    assert.equal(stats.danger, danger + Number(['AJ0175','AJ0185'].includes(weapon)));
    assert.throws(() => settle('a'), /无法结算/);
    assert.equal(r.pool.break, breaks);
  }
});

test('回正指定横置物品原子消耗一项行动，过期选择不耗行动', () => {
  for (const value of ['movement','attack']) {
    const r = room();
    r.board = api.setupRoomBoard({apostle:'HEKATON',level:2}, 2);
    r.turn = {phase:'titans',seat:null,finished:[]};
    r.heroes[0].gear = [{id:'AJ0183',count:2,used:1}];
    const ready = slot => reducer.apply(r,player,{type:'turn-ready',seat:0,key:'AJ0183',value,slot});
    assert.throws(() => ready(1), /横置/);
    assert.equal(r.turn.seat,null);
    ready(0);
    assert.equal(r.heroes[0].gear[0].used,0);
    assert.equal(r.turn.seat,0);
    assert.equal(value === 'movement' ? r.turn.actions.movementUsed : r.turn.actions.attack.stage === 'done', true);
    assert.throws(() => ready(0));
  }
});

test('破势每个标记只转换一个潜力，重复提交不改变威力', () => {
  const r = room();
  r.pool.break = 1;
  r.projection = {bpPending:true};
  const roll = { id:'power', mode:'power', round:1,seat:0,dice:[{id:'d',kind:'red',symbols:[0,2,0]}]};
  r.rolls=[roll];
  r.turn={phase:'titans',seat:0,finished:[],actions:{attack:{stage:'power',powerRoll:'power'}}};
  const convert = used => reducer.apply(r,player,{type:'convert',seat:0,roll:'power',die:'d',symbol:'potential',useBreak:true,expectedBreakUsed:used});
  convert(0);
  assert.equal(roll.dice[0].converted,1);
  assert.throws(()=>convert(0));
  assert.throws(()=>convert(1));
  assert.equal(roll.breakUsed,1);
  assert.equal(r.pool.break,1);
});
