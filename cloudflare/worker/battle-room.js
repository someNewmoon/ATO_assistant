import { storyScanKey, storyScanPrefix } from './story-scans.js';
import { DurableObject } from 'cloudflare:workers';
import heroCatalog from '../../hero/hero-catalog.js';
import inventory from '../../technology/gear-inventory.js';
import cardState from '../../aibp/room-card-state.js';
import aiGuide from '../../aibp/ai-turn-guide.js';
import terrain from '../../ss/terrain-data.js';
import los from '../../aibp/battle_los.js';
import roomDice from '../../aibp/room-dice.js';
import kratosTables from '../../aibp/kratos-tables.js';
import gearRolls from '../../aibp/gear-roll-profiles.js';
import { roomProjection } from './room-projection.js';
import { discardRoomAi, prepareRoomDeck, revealRoomAi, revealRoomBp, roomDeckProjection, settleRoomBp } from './room-deck.js';
import { confirmInsertedSignature, applyTurn, attackInProgress, claimTurn, finishSpentTurn, rejectKnockdown, recordAbility, finishAiMovement, setTurnPhase, captureTurnUndo, canUndoTurn, undoTurn } from './room-turn.js';
import { battleRecap, battleStats, countReaction, setRollWounds } from './room-recap.js';
import battleConfig from '../../technology/battle-config.js';
import techDictionary from '../../technology/tech_card_dictionary.min.json';
import gearProduction from '../../technology/ato_gear_production.json';
import { ApiError, activeCycle, errorResponse, object, response } from './campaign.js';
import { applyRoomBoard, priorityTarget, setupRoomBoard, titanAttackTarget } from './board.js';

import { applyTrauma, clearRetainedTrauma, createTrauma, savedTraumaConfig, traumaView } from './room-trauma.js';
import { changeStatusCard, setHeroCondition } from './room-status.js';
import { selectPrepBoss, applySquad, createSquad, syncCampaignStock, latestBattleRoll, roomGearCategory, squadSkills, squadStats, squadView } from './room-squad.js';

export const roomIdPattern = /^[a-f0-9]{32}$/;
const secretPattern = /^[a-f0-9]{64}$/;
const protocol = 'ato-battle-v1';
const poolKeys = ['opening', 'break', 'diversion', 'rouse', 'black', 'fire', 'hope'];
const stats = ['danger', 'rage', 'fate'];
const titanMarkerNames = { despair: '绝望', ambrosia: '神浆' };
const conditions = ['standing', 'down', 'rising', 'dead'];
const encoder = new TextEncoder();

function clean(value, limit = 100) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function randomInt(max) {
  const range = 2 ** 32 - (2 ** 32 % max);
  const sample = new Uint32Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= range);
  return sample[0] % max;
}

function newSecret() {
  return crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
}

async function hash(secret) {
  if (!secretPattern.test(secret || '')) return '';
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(secret))),
    byte => byte.toString(16).padStart(2, '0')).join('');
}

function reject(message, status = 400) {
  throw new ApiError(status, message);
}

function counter(current, delta, limit) {
  if (delta !== 1 && delta !== -1) reject('只能增加或减少 1。');
  if (current + delta < 0 || current + delta > limit) reject('数值已到范围上限或下限。', 409);
  return current + delta;
}

function equipmentName(id) {
  const name = gearProduction.gearCards[inventory.baseGearId(id)]?.trim();
  const label = name?.match(/[\u3400-\u9fff].*/u)?.[0] || name || id;
  const cycle = inventory.ascendedCycle(id);
  return label + (cycle ? ' · 登升至 ' + cycle.toUpperCase() : '');
}

export function squadAbilityOptions(campaign) {
  const { limit, reserveLimit, cards } = battleConfig.availability(campaign, techDictionary);
  return { limit, reserveLimit, cards };
}

export function squadHeroStats(campaign, profile) {
  return Object.fromEntries(heroCatalog.activeHeroes(campaign, profile).map(hero => [hero.id, squadStats(hero.triskelion)]));
}

export function squadCampaignStock(campaign, profile = battleConfig.profileId(campaign)) {
  const record = battleConfig.userState(campaign.sections.record, profile);
  const cycle = campaign.sections.dashboard?.profiles?.[profile]?.activeCycleId || 'c1';
  const { stock, gearNames } = createSquad(record, heroCatalog.activeHeroes(campaign, profile),
    'official', cycle, equipmentName);
  return { stock, gearNames };
}

export async function createBattleRoom(env, campaign, payload, owner) {
  const available = heroCatalog.activeHeroes(campaign);
  const selected = payload?.heroIds;
  const tableBoss = payload?.tableRemote === true && payload.projection?.apostle;
  if (payload?.tableRemote === true && (!/^[A-Z0-9_]{1,48}$/.test(tableBoss || '')
      || selected?.length !== 1 || payload.squad || payload.board || payload.publicLobby)) {
    reject('实体桌战仅能邀请一位远程英雄。');
  }
  if (!Array.isArray(selected) || selected.length < 1 || selected.length > 4
      || new Set(selected).size !== selected.length || !selected.every(id => available.some(hero => hero.id === id))) {
    reject('请从当前战役选择 1 至 4 位不同的英雄。');
  }
  const title = clean(payload.title, 80) || owner?.saveName || '联机小队';
  const profile = campaign.sections.dashboard?.activeProfileId || 'default';
  const section = campaign.sections.record;
  const records = section?.users || section?.accounts;
  const record = (records ? records[profile] : section) || {};
  const titans = inventory.loadoutTitans(record);
  const heroes = selected.map(id => {
    const hero = available.find(entry => entry.id === id);
    const kit = inventory.normalizeLoadout(inventory.encounterLoadouts(record, tableBoss)[id]);
    const titan = inventory.loadoutTitan(titans.find(entry => String(entry.id) === inventory.titanIdFor(record, kit.titanId)), kit.titanPanelId);
    const mnemos = heroCatalog.mnemosCards(hero).map(card => ({
      id: card.card, name: card.zh, progress: card.progress, limit: card.limit, fated: Boolean(card.fated),
    }));
    return {
      id, name: clean(heroCatalog.heroDisplayName(hero)),
      ...(payload.squad === true && { skills: squadSkills(hero) }),
      argonaut: heroCatalog.ARGONAUTS.find(argonaut => argonaut.id === hero.argonaut)?.id,
      titan: titan ? {
        name: clean(titan.name), ...inventory.titanTypeFields(titan),
        panelId: titan.panelId, crippled: Boolean(titan.crippled), traumaTrack: inventory.loadoutTraumaTrack(titan, kit),
        patternIds: inventory.loadoutPatterns(titan, kit, activeCycle(campaign)).map(pattern => pattern.id),
      } : null,
      gear: Object.entries(kit.gear).map(([id, count]) => ({ id, name: equipmentName(id), count, used: 0 })),
      ...(kit.storyModifiers && { storyModifiers:kit.storyModifiers }),
      mnemos,
      stats: payload.squad === true ? squadStats() : squadStats(hero.triskelion),
      ...(payload.squad === true && { storyStats: squadStats(hero.triskelion) }),
      condition: 'standing', player: '',
    };
  });
  const board = payload.board ? setupRoomBoard(payload.board, heroes.length) : null;
  const availableAbilities = battleConfig.availability(campaign, techDictionary);
  const selectedConfig = payload.battleConfig || availableAbilities.record.battleConfigurations
    ?.find(config => config.id === availableAbilities.record.activeBattleConfiguration);
  let configuration;
  try { configuration = battleConfig.prepare(selectedConfig, availableAbilities); }
  catch (error) { reject(error.message); }
  const cycle = activeCycle(campaign);
  const trauma = createTrauma(cycle, payload.traumaTutorial === true, randomInt, savedTraumaConfig(campaign, profile, cycle));
  const termLanguage = campaign.sections.dashboard?.profiles?.[profile]?.termLanguage;
  const language = ['official','fan','en'].includes(payload.language) ? payload.language
    : ['official','fan','en'].includes(termLanguage) ? termLanguage : 'official';
  const squad = payload.squad === true ? createSquad(record, available, language, cycle, equipmentName) : null;
  if (squad) {
    const { limit, reserveLimit, cards } = availableAbilities;
    squad.abilityOptions = { limit, reserveLimit, cards };
    squad.campaignStats = Object.fromEntries(heroes.map(hero => [hero.id, hero.storyStats]));
  }
  const id = crypto.randomUUID().replaceAll('-', '');
  return env.BATTLE_ROOMS.getByName(id).fetch('https://battle-room.internal/create', {
    method: 'POST', body: JSON.stringify({ id, title, heroes, board, configuration, trauma, squad, language, owner, publicLobby: payload.publicLobby === true, projection: roomProjection(payload.projection, tableBoss || board?.apostle), ...(tableBoss && { tableBoss }) }),
  });
}

export async function battleRequest(env, request, url) {
  const parts = url.pathname.split('/');
  if (parts.length !== 5 || !roomIdPattern.test(parts[3])) reject('战斗室不存在。', 404);
  if (!['state', 'lobby', 'join', 'action', 'socket', 'library', 'story-scan'].includes(parts[4])) reject('战斗室接口不存在。', 404);
  const origin = request.headers.get('Origin');
  if ((origin && origin !== url.origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site') {
    reject('请从本站加入战斗室。', 403);
  }
  return env.BATTLE_ROOMS.getByName(parts[3]).fetch(request);
}

function publicSquadLoadouts(room) {
  const { stock, gearNames } = room.squad;
  return { kits: room.heroes.map(hero => {
    const kit = inventory.normalizeLoadout(stock.loadouts[hero.id]);
    const titan = inventory.loadoutTitan(stock.titans.find(entry => entry.id === kit.titanId), kit.titanPanelId);
    return { titan: titan && inventory.titanLabel(titan),
      gear: Object.entries(kit.gear).map(([id, count]) => ({ name: gearNames[id] || id, count })) };
  }) };
}

const activityLabels = {
  'bonus-attack-start': '准备奖励攻击', 'bonus-attack-cancel': '取消奖励攻击',
  'attack-declare': '宣告攻击', 'attack-check': '确认攻击命中结果', 'attack-first': '完成第一能力时段',
  'response-open': '开启响应窗口', 'response-use': '记录响应能力', 'response-close': '结束响应窗口',
  'turn-free': '记录自由行动', 'turn-hold': '调整回合收尾',
  'attack-weapon-first': '结算武器第一能力', 'attack-weapon-move': '武器走位', 'attack-kratos': '放置克拉托斯标记', 'attack-clear': '清空克拉托斯池', 'attack-finish': '结束本次作战', 'turn-ready': '以行动回正物品', 'turn-spend': '以行动结算能力',
  'turn-undo': '撤回上一步轮次行动', 'turn-phase': '切换轮次', 'turn-take': '开始英雄回合', 'turn-finish': '结束英雄回合',
  'board-move': '移动泰坦', 'board-undo-move': '撤回上一步', 'board-apostle-move': '移动骇物',
  'board-forced-effect': '结算非主动移动', 'board-ai-route': '执行推荐移动', 'board-ai-trample-confirm': '确认冲撞',
  'board-apostle-undo': '撤回骇物移动', 'board-face': '调整骇物朝向', 'priority-target': '调整首要目标', round: '开启新一轮',
  stat: '调整三曲盘', 'titan-marker': '调整泰坦标记', condition: '调整泰坦状态', 'status-card': '调整状态牌', gear: '使用装备', 'gear-card': '调整装备卡', 'gear-ready-all': '回正所有横置卡牌',
  'mnemos-card': '调整旧忆卡', 'pattern-card': '调整样式卡牌', 'argo-use': '使用阿尔戈能力', 'argo-undo': '撤回阿尔戈能力',
  'ai-request': '揭示 AI', 'bp-settle': '结算部位牌', 'bp-request': '揭示部位牌', 'trauma-draw': '抽取创伤或结算受击', 'trauma-resolve': '结算创伤', 'pool-clear': '清空克拉托斯池',
  roll: '掷骰', pool: '调整克拉托斯池', end: '结束战斗', 'supplement-power': '补投威力骰', reroll: '重掷骰子', convert: '转换威力骰', 'roll-wounds': '记录击破结果',
};

function recordBattleActivity(room, actor, body, previousProjection, resolution) {
  let label = Object.hasOwn(activityLabels, body.type) ? activityLabels[body.type] : '';
  let seat = body.type === 'response-use' && actor.role === 'player' ? actor.seat
    : Number.isInteger(body.seat) && room.heroes[body.seat] ? body.seat : null;
  const hero = room.heroes[seat];
  let detail = resolution || '';
  const projection = room.projection;
  if (body.type === 'response-open') detail = room.turn.responseWindow.label;
  if (body.type === 'response-use') detail = room.turn.responseWindow.label + ' · ' + room.turn.responseWindow.used.at(-1).label;
  if (body.type === 'turn-free') detail = room.turn.actions.freeActions.at(-1).label;
  if (body.type === 'ai-guide') {
    label = ({ begin: '开始逐步结算', extra: '结算额外指令技', hope: '希望终结 · 执行招牌技',
      'signature-begin': '开始结算招牌技', 'signature-resolve': '招牌技已结算' })[body.value] || '完成骇物步骤';
    detail = [aiGuide.steps[body.value]?.[0], Number.isInteger(body.target) ? room.heroes[body.target]?.name : '']
      .filter(Boolean).join(' · ');
  } else if (body.type === 'ai-guide-discard') {
    label = '弃置 AI';
    detail = previousProjection?.ai?.label;
    if (previousProjection?.aiDeck.count === 0 && projection?.aiDeck.count) {
      detail = [detail, '弃牌洗回牌堆'].filter(Boolean).join(' · ');
    }
  } else if (body.type === 'ai-request') {
    if (previousProjection?.aiPending || !projection?.aiPending) return;
    if (body.guidedDraw === 'extra') label = '揭示额外 AI';
    detail = projection.ai?.label;
  } else if (body.type === 'bp-request') {
    if (previousProjection?.bpPending || !projection?.bpPending) return;
    seat = room.battleDeck.bpSeat ?? seat;
    detail = projection.bp?.label;
  } else if (body.type === 'bp-settle') {
    if (room.secondAbility?.id !== body.id) return;
    seat = room.secondAbility.seat;
    detail = [projection.bp?.label, ['失败', '伤口', '暴击'][body.value], '进入第二能力时段'].filter(Boolean).join(' · ');
  } else if (body.type === 'room-projection') {
    const changes = ['ai', 'bp'].flatMap(key => {
      if (!projection?.[key + 'Pending'] || (previousProjection?.[key + 'Pending']
          && previousProjection[key]?.src === projection[key]?.src)) return [];
      return [key.toUpperCase() + (projection[key]?.label ? ' ' + projection[key].label : '')];
    });
    if (changes.length) {
      label = '揭示卡牌';
      detail = changes.join('、');
    } else if (previousProjection?.aiPending && !projection?.aiPending
        && projection?.aiDeck.discard > previousProjection.aiDeck.discard) {
      label = '弃置 AI';
      detail = previousProjection.ai?.label;
    }
  }
  if (!label) return;
  if (body.type === 'turn-ready') detail = (body.value === 'movement' ? '移动' : '作战') + ' · ' + hero.gear.find(item => item.id === body.key)?.name;
  if (body.type === 'gear' || body.type === 'gear-card') detail = hero?.gear.find(item => item.id === body.key)?.name;
  if (body.type === 'mnemos-card') detail = hero?.mnemos.find(item => item.id === body.key)?.name;
  if (body.type === 'stat') detail = ({ rage: '怒气', fate: '命运', danger: '凶险' }[body.key]) + (body.delta > 0 ? ' +1' : ' −1');
  if (body.type === 'titan-marker') detail = (titanMarkerNames[body.key] || ((body.key.startsWith('temp-') ? '临时' : '本场') + inventory.modifierLabels[body.key.split('-')[1]])) + (body.delta > 0 ? ' +1' : ' −1');
  if (body.type === 'roll-wounds') detail = roomDice.woundResults[body.value];
  if (body.type === 'board-move' || body.type === 'board-apostle-move') {
    const { row, column } = body.point;
    detail = Number.isInteger(row) ? String.fromCharCode(64 + row) + column : '落点（列 ' + column + ' · 行 ' + row + '）';
  }
  if (body.type === 'board-forced-effect') {
    const move = room.board.lastForcedEffect;
    detail = ({ knockback: '击退', absolute: '绝对击退', push: '推斥', pull: '拖拽' })[move.kind]
      + ' · ' + move.used + ' 格';
  }
  if (body.type === 'board-ai-route') {
    const movement = room.turn.aiMovement;
    detail = movement.steps + ' 格' + (movement.pending ? ' · 待结算冲撞 ' + movement.crossedSeats.length + ' 位泰坦' : '');
  }
  if (body.type === 'attack-kratos') {
    const effects = kratosTables.forHero(hero)?.rows.find(([rage]) => rage === body.threshold)?.[1][body.option];
    detail = effects?.map(effect => kratosTables.labels[effect]).join(' + ');
    if (kratosTables.movementEffect(effects)) detail += body.point ? ' · 落点 (' + body.point.column + ', ' + body.point.row + ')' : ' · 留在原位';
  }
  if (body.type === 'attack-declare' && body.bonusId) label = '宣告奖励攻击';
  if (body.type === 'board-face') detail = { 0: '朝上', 90: '朝右', 180: '朝下', 270: '朝左' }[body.facing];
  if (body.type === 'priority-target') detail = body.locked ? '锁定' : '未锁定';
  if (body.type === 'condition') detail = { standing: '站立', down: '倒地', rising: '起身', dead: '死亡' }[hero.condition];
  if (body.type === 'turn-phase') detail = room.turn.phase === 'titans' ? '泰坦轮次' : '骇物轮次';
  if (body.type === 'supplement-power' || body.type === 'roll' || body.type === 'reroll' || body.type === 'convert') {
    const roll = room.rolls.find(entry => entry.id === (body.type === 'roll' ? body.id : body.roll));
    if (!roll) return;
    seat = roll.seat;
    detail = [roomDice.modes[roll.mode]?.name, roomDice.rollSummary(roll)].filter(Boolean).join(' · ');
  }
  if (body.type === 'trauma-draw' && room.trauma?.latest?.id !== body.id) {
    detail = body.mode === 'hit' ? '净凶险 ' + body.amount + ' · 未抽取创伤牌' : hero ? '凶险 ' + hero.stats.danger : '';
  } else if (body.type === 'trauma-draw') {
    detail = traumaView(room, actor).latest?.card?.name;
  }
  const by = actor.role === 'host' ? '房主' : room.heroes[actor.seat]?.player || room.heroes[actor.seat]?.name;
  room.activity = [{ id: body.id, kind: body.type, label, by, seat, detail, round: room.round },
    ...(room.activity || [])].slice(0, 80);
}

// Only reducers with a small, role-independent write set use compact updates.
function combatPatch(room, { type, id, seat, key, delta }) {
  let changes, hero;
  if (type === 'pool' || type === 'pool-clear') {
    changes = { pool: room.pool };
  } else if (type === 'titan-marker') {
    hero = { seat, fields: { markers: room.heroes[seat].markers } };
  } else if (type === 'stat' && !(key === 'danger' && delta === 1)) {
    hero = { seat, fields: { stats: room.heroes[seat].stats } };
    changes = { priorityTarget: priorityTarget(room) };
  } else if (type === 'condition') {
    hero = { seat, fields: { condition: room.heroes[seat].condition } };
    changes = { board: room.board, turn: room.turn, priorityTarget: priorityTarget(room) };
  } else if (['board-move', 'board-undo-move', 'board-end-move', 'board-ai-route', 'board-ai-trample-confirm'].includes(type)) {
    changes = { board: room.board, turn: room.turn };
  } else return null;

  const activity = room.activity?.[0];
  return { roomPatch: {
    baseRevision: room.revision - 1, revision: room.revision, room: changes,
    ...(hero && { hero }), ...(activity?.id === id && { activity }),
  } };
}
// Attack steps share only the changed fields and the dice entries they touched.
function attackActionPatch(room, body, previousRolls, previousDeckRevision) {
  const { type, id, seat } = body;
  const changedDeck = type === 'roll' && room.battleDeck?.revision !== previousDeckRevision ? room.battleDeck : null;
  let changes, hero, roll, rolls;
  if (type === 'attack-declare') {
    changes = { turn: room.turn, priorityTarget: priorityTarget(room), secondAbility: room.secondAbility ?? null };
    hero = { seat, fields: { stats: room.heroes[seat].stats } };
  } else if (type === 'attack-weapon-move') {
    changes = { turn:room.turn, board:room.board };
  } else if (['attack-check', 'attack-clear', 'attack-kratos'].includes(type)) {
    changes = { turn: room.turn };
    if (type === 'attack-kratos' && body.point) changes.board = room.board;
    if (type !== 'attack-check' || body.value === 'miss') changes.pool = room.pool;
  } else if (['attack-first', 'turn-spend', 'turn-free', 'turn-hold', 'response-open', 'response-use', 'response-close',
    'bonus-attack-start', 'bonus-attack-cancel', 'attack-finish'].includes(type)) {
    changes = { turn: room.turn, secondAbility: room.secondAbility ?? null };
  } else if (['roll', 'reroll', 'convert', 'supplement-power'].includes(type)) {
    rolls = { latest: room.rolls[0] };
    if (type === 'roll') {
      changes = { turn: room.turn, secondAbility: room.secondAbility ?? null };
      // A combined reveal and Power roll publishes both mutations in one revision.
      if (changedDeck) Object.assign(changes, { projection: room.projection,
        deckRevision: changedDeck.revision, bpSeat: changedDeck.bpSeat ?? null });
      if (room.squad) changes.damageBySeat = room.heroes.map((_, seat) => room.battleStats[seat]?.damage ?? 0);
      const removed = previousRolls.find(entry => !room.rolls.includes(entry));
      if (removed) rolls.removedId = removed.id;
      const linked = body.mode === 'defense' && room.rolls.find(entry => entry.id === body.parentRoll);
      if (linked) rolls.linked = linked;
    }
  } else if (type === 'roll-wounds') {
    roll = room.rolls.find(entry => entry.id === body.roll);
    if (room.squad) changes = { damageBySeat: room.heroes.map((_, seat) => room.battleStats[seat]?.damage ?? 0) };
  } else return null;

  const activity = room.activity?.[0];
  return { attack: true, ...(changedDeck && { cards: true, hostDeck: changedDeck }), data: { roomPatch: {
    baseRevision: room.revision - 1, revision: room.revision, room: changes,
    ...(hero && { hero }), ...(roll && { roll }), ...(rolls && { rolls }),
    ...(activity?.id === id && { activity }),
  } } };
}

// Card operations change the public projection and at most one settled roll.
function cardActionPatch(room, body, previousDeckRevision) {
  let changes, roll;
  if (body.type === 'ai-guide') {
    changes = { turn: room.turn };
    if (aiGuide.resolvesMovement(body.value) || body.value === 'signature-begin') changes.board = room.board;
  } else if (body.type === 'turn-finish') {
    changes = { turn: room.turn, board: room.board };
  } else if (['ai-request', 'ai-guide-discard', 'bp-request', 'bp-settle'].includes(body.type)) {
    changes = { turn: room.turn, projection: room.projection,
      deckRevision: room.battleDeck.revision, bpSeat: room.battleDeck.bpSeat ?? null };
    if (body.type === 'ai-guide-discard') changes.board = room.board;
    if (body.type === 'bp-settle') {
      changes.secondAbility = room.secondAbility;
      if (room.squad) changes.damageBySeat = room.heroes.map((_, seat) => room.battleStats?.[seat]?.damage ?? 0);
      roll = body.roll && room.rolls.find(entry => entry.id === body.roll);
    }
  } else return null;

  const activity = room.activity?.[0];
  return {
    cards: true,
    hostDeck: room.battleDeck?.revision !== previousDeckRevision ? room.battleDeck : null,
    data: { roomPatch: {
      baseRevision: room.revision - 1, revision: room.revision, room: changes,
      ...(roll && { roll }), ...(activity?.id === body.id && { activity }),
    } },
  };
}

function patchForSocket(update, attachment) {
  if (!update || !attachment?.patches || (update.cards && !attachment.cardPatches)
      || (update.attack && !attachment.attackPatches)) return null;
  const { data, hostDeck } = update;
  if (!hostDeck || attachment.role !== 'host') return data;
  const roomPatch = data.roomPatch;
  return { roomPatch: { ...roomPatch, room: { ...roomPatch.room, hostBattleDeck: hostDeck } } };
}

function changeRage(room, hero, seat, delta) {
  const target = priorityTarget(room);
  hero.stats.rage = counter(hero.stats.rage, delta, 30);
  room.priorityTarget = delta > 0 && hero.condition !== 'dead' && !target.locked
    && (target.seat === null || hero.stats.rage > room.heroes[target.seat].stats.rage)
    ? { seat, locked: false } : target;
}

export class BattleRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.storyLibrary = env.ATO_STORY_LIBRARY;
    this.campaigns = env.CAMPAIGNS;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
    this.directory = env.ROOM_DIRECTORY?.getByName("active");
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS room (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), data TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, revision INTEGER NOT NULL)');
  }

  async syncDirectory(room) {
    if (!this.directory) return;
    const entry = { id: room.id, title: room.title, round: room.round, revision: room.revision,
      hostName: room.owner?.account || room.heroes[room.squad?.hostSeat]?.player || '',
      saveName: room.owner?.saveName || room.title,
      seats: room.heroes.length, available: room.heroes.filter(hero => !hero.player).length,
      open: room.publicLobby === true && !room.closed,
      ...(room.squad && { squad: true, phase: room.squad.phase }) };
    await this.directory.fetch('https://directory.internal/put', { method: 'POST', body: JSON.stringify(entry) });
  }

  load() {
    const row = this.sql.exec('SELECT data FROM room WHERE singleton = 1').toArray()[0];
    if (!row) reject('战斗室不存在。', 404);
    return JSON.parse(row.data);
  }

  save(room) {
    this.sql.exec('INSERT OR REPLACE INTO room VALUES (1, ?)', JSON.stringify(room));
  }

  view(room, actor) {
    const { secrets, trauma, squad, owner, battleStats, battleDeck, bpRequest, turnUndo, ...state } = room;
    return { ok: true, room: { ...state, supportsGuidedAiDraw: true, supportsKratosPlacement: true, canUndoTurn: actor.role === 'host' && canUndoTurn(room), heroes: room.heroes.map(hero => ({ ...hero, gear: hero.gear.map(item => ({
      ...item, category: roomGearCategory(item.id),
    })) })), priorityTarget: priorityTarget(room), trauma: traumaView(room, actor),
      ...(battleDeck && { deckRevision: battleDeck.revision, bpSeat: battleDeck.bpSeat ?? null }),
      ...(battleDeck && actor.role === 'host' && { hostBattleDeck: battleDeck }),
      ...(squad && { squad: squadView(room, actor), damageBySeat: room.heroes.map((_, seat) => battleStats?.[seat]?.damage ?? 0) }) },
      actor: { role: actor.role, ...(actor.role === 'player' && { seat: actor.seat }) } };
  }

  actor(room, secretHash, projection = false) {
    if (secretHash && room.secrets.host === secretHash) return { role: projection && room.squad ? 'viewer' : 'host' };
    if (secretHash && room.secrets.viewer === secretHash) return { role: 'viewer' };
    const seat = secretHash ? room.secrets.players.findIndex(value => value === secretHash) : -1;
    if (seat >= 0) return { role: projection && room.squad ? 'viewer' : 'player', seat };
    reject('请重新加入战斗室。', 401);
  }

  revokeSeat(seat) {
    for (const socket of this.ctx.getWebSockets()) {
      const actor = socket.deserializeAttachment();
      if (actor?.seat === seat) socket.close(4001, 'Seat reassigned');
    }
  }

  publish(room, sender, patch) {
    let compact, hostCompact;
    for (const socket of this.ctx.getWebSockets()) {
      // The initiating socket receives its update in the acknowledgement.
      if (socket === sender) continue;
      try {
        const attachment = socket.deserializeAttachment();
        const data = patchForSocket(patch, attachment);
        if (!data) socket.send(JSON.stringify(this.view(room, attachment)));
        else if (patch.hostDeck && attachment.role === 'host') socket.send(hostCompact ??= JSON.stringify(data));
        else socket.send(compact ??= JSON.stringify(data));
      } catch { socket.close(1011, 'Reconnect'); }
    }
  }

  async create(request) {
    const { id, title, heroes, board, projection, configuration, trauma, squad, language, owner, publicLobby, tableBoss } = await request.json();
    const keys = { host: newSecret(), viewer: newSecret(), invite: newSecret() };
    const [host, viewer, invite] = await Promise.all(Object.values(keys).map(hash));
    const room = {
      id, title, heroes, board, projection, configuration, trauma, ...(squad && { squad }), ...(tableBoss && { tableBoss }), language, owner, publicLobby: publicLobby === true, round: 1, revision: 0, closed: false,
      pool: Object.fromEntries(poolKeys.map(key => [key, 0])), rolls: [],
      secrets: { host, viewer, invite, players: heroes.map(() => null) },
    };
    this.save(room);
    await this.syncDirectory(room);
    return response({ ...this.view(room, { role: 'host' }), keys }, 201);
  }

  async refreshStock(request) {
    const { account, profile } = await request.json();
    return this.ctx.blockConcurrencyWhile(async () => {
      try {
        const room = this.load();
        if (!room.closed && room.squad && room.squad.phase !== 'battle'
            && room.owner?.account === account && room.owner.profile === profile) {
          const url = new URL('https://campaign.internal/battle-setup');
          url.searchParams.set('profile', profile);
          const reply = await this.campaigns.getByName(account).fetch(url);
          if (!reply.ok) return response({ ok: false }, 503);
          if (syncCampaignStock(room, (await reply.json()).campaignStock)) {
            room.revision++;
            this.save(room);
            this.publish(room);
          }
        }
        return response({ ok: true });
      } catch (error) { return errorResponse(error); }
    });
  }

  async linkOwner(request) {
    const { account, profile, saveName, keys, abilityOptions, storyStats, campaignStock } = await request.json();
    const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
    const [host, invite, viewer] = await Promise.all([token, keys?.invite, keys?.viewer].map(hash));
    const room = this.load();
    if (!host || host !== room.secrets.host) reject('只有原房主可以绑定小队。', 403);
    if (!room.squad || room.closed) reject('小队已解散或不存在。', 404);
    if (room.owner && (room.owner.account !== account || room.owner.profile !== profile)) reject('该小队已绑定到其他存档。', 409);
    const name = clean(saveName, 80) || '默认存档';
    const libraryAnchor = this.storyAnchor(room);
    const validKeys = invite === room.secrets.invite && viewer === room.secrets.viewer;
    const stockChanged = syncCampaignStock(room, campaignStock);
    if (stockChanged || !room.owner || room.owner.saveName !== name || JSON.stringify(room.squad.abilityOptions) !== JSON.stringify(abilityOptions)) {
      room.owner = { account, profile, saveName: name, libraryAnchor };
      room.squad.abilityOptions = abilityOptions;
      for (const hero of room.heroes) hero.storyStats ??= squadStats(storyStats[hero.id]);
      room.revision++;
      this.save(room);
      this.publish(room);
      await this.syncDirectory(room);
    }
    return response({ ok: true, libraryAnchor, ...(validKeys && { keys: { host: token, invite: keys.invite, viewer: keys.viewer } }) });
  }

  storyAnchor(room) {
    const allowed = this.storyLibrary && JSON.parse(this.storyLibrary).squads;
    if (!Array.isArray(allowed)) return null;
    return [room.id, room.owner?.libraryAnchor].find(id => id && allowed.includes(id)) || null;
  }

  retireLegacy() {
    const room = this.load();
    if (room.squad || room.closed || !room.publicLobby) return response({ ok: true, retired: room.closed });
    room.closed = true;
    room.publicLobby = false;
    room.revision++;
    this.save(room);
    this.publish(room);
    return response({ ok: true, retired: true });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const route = url.pathname.split('/').at(-1);
    try {
      if (url.hostname === 'battle-room.internal' && request.method === 'POST') {
        if (url.pathname === '/create') return await this.create(request);
        if (url.pathname === '/refresh-stock') return await this.refreshStock(request);
        if (url.pathname === '/link-owner') return await this.linkOwner(request);
        if (url.pathname === '/retire-legacy') return this.retireLegacy();
      }
      if (route === 'socket') {
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') reject('需要 WebSocket 连接。', 426);
        const [version, secret, extra] = (request.headers.get('Sec-WebSocket-Protocol') || '').split(/,\s*/);
        if (version !== protocol || extra) reject('战斗室连接格式无效。');
        const secretHash = await hash(secret);
        const room = this.load();
        const projection = url.searchParams.get('projection') === '1';
        const actor = this.actor(room, secretHash, projection);
        const [client, server] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(server);
        const patchVersion = url.searchParams.get('patch');
        server.serializeAttachment({ ...actor, secretHash, projection,
          patches: ['1', '2'].includes(patchVersion), cardPatches: patchVersion === '2',
          attackPatches: patchVersion === '2' && url.searchParams.get('attackPatch') === '1' });
        server.send(JSON.stringify({ ...this.view(room, actor), socketActions: true, socketHeartbeat: true }));
        return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': protocol } });
      }
      const expectedMethod = ['state', 'library', 'story-scan'].includes(route) ? 'GET' : 'POST';
      if (request.method !== expectedMethod) reject('请求方法不支持。', 405);
      const secretHash = await hash(request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]);
      const body = expectedMethod === 'POST' ? await this.payload(request, route === 'action' ? 98304 : 4096) : null;
      const newPlayer = route === 'join' ? await hash(body.playerKey) : '';
      const room = this.load();
      if (route === 'join' || route === 'lobby') {
        const invited = Boolean(secretHash && secretHash === room.secrets.invite);
        if (!(body.quick === true && room.publicLobby === true) && !invited) reject('邀请链接无效，或房主尚未开放快速加入。', 403);
        if (room.closed) reject(room.squad ? '小队已解散。' : '本场战斗已结束。', 409);
        const reclaim = invited && room.squad?.phase !== 'battle' && Boolean(room.squad);
        if (route === 'lobby') return response({ ok: true, title: room.title, language: room.language || 'official', heroes: room.heroes.map((hero, seat) => ({
          name: hero.name, taken: Boolean(hero.player), reclaimable: reclaim && Boolean(room.secrets.players[seat]),
          argonaut: hero.argonaut, titan: hero.titan, gear: hero.gear,
        })), ...(room.tableBoss && { tableRemote: true }), ...(room.squad && { squad: true, language: room.squad.language, ...publicSquadLoadouts(room) }) });
        const result = this.join(room, body, newPlayer, reclaim && body.reclaim === true);
        await this.syncDirectory(room);
        return result;
      }
      const actor = this.actor(room, secretHash, url.searchParams.get('projection') === '1');
      if (route === 'state') return response(this.view(room, actor));
      if (route === 'story-scan') {
        const file = url.searchParams.get('file');
        const isLibraryHost = actor.role === 'host' && Boolean(this.storyAnchor(room));
        const isShared = room.squad?.story?.images?.includes(storyScanPrefix + file);
        if (!room.squad || room.closed || (!isLibraryHost && !isShared)) reject('该扫描图未投屏。', 403);
        return await storyScanKey(this.storyLibrary, file);
      }
      if (route === 'library') {
        if (actor.role !== 'host' || !room.squad || room.closed) reject('请用小队房主权限打开故事书。', 403);
        if (!this.storyLibrary) reject('线上故事正文尚未导入。', 503);
        const { version, key } = JSON.parse(this.storyLibrary);
        if (!this.storyAnchor(room)) reject('请用房主账号登录后打开故事书。', 403);
        const story = room.squad.story;
        const current = /^c[1-5]$/.test(story?.bookId || '') && story.entryKey
          ? { book: story.bookId, key: story.entryKey } : null;
        return response({ ok: true, version, key, cycle: room.squad.cycle, language: room.squad.language, phase: room.squad.phase, current });
      }
      return response(await this.submitAction(room, actor, body));
    } catch (error) {
      return errorResponse(error);
    }
  }

  async payload(request, limit) {
    const reader = request.body?.getReader();
    if (!reader) reject('缺少请求内容。');
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          reject('战斗操作请求过大。', 413);
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
    let parsed;
    try { parsed = JSON.parse(text + decoder.decode()); } catch { reject('请求格式无效。'); }
    if (!object(parsed)) reject('请求格式无效。');
    return parsed;
  }

  async submitAction(room, actor, body, sender) {
    if (body.type === 'squad-kit' && room.squad && this.campaigns) {
      if (!room.owner) reject('请先由房主将小队绑定到战役存档。', 409);
      // Serialize the cross-object write with seat changes and battle starts.
      const result = await this.ctx.blockConcurrencyWhile(async () => {
        try {
          const latest = this.load();
          if (latest.revision !== room.revision) reject('小队已更新，请重新核对配装。', 409);
          if (actor.role === 'viewer' || latest.closed) reject('当前无法保存配装。', 403);
          if (typeof body.id !== 'string' || !/^[a-f0-9-]{36}$/.test(body.id)) reject('操作编号无效。');
          if (this.sql.exec('SELECT 1 FROM actions WHERE id = ?', body.id).toArray().length) return { data: this.view(latest, actor) };
          const preview = structuredClone(latest);
          this.apply(preview, actor, body);
          const heroId = latest.heroes[body.seat].id;
          const kit = inventory.normalizeLoadout(preview.squad.stock.loadouts[heroId]);
          const base = latest.squad.campaignLoadouts ? latest.squad.campaignLoadouts[heroId] : body.base;
          const remote = await this.campaigns.getByName(latest.owner.account).fetch('https://campaign.internal/squad-kit', {
            method: 'POST', body: JSON.stringify({ roomId: latest.id, profile: latest.owner.profile, heroId, base, kit, boss: latest.squad.prepBoss }),
          });
          if (!remote.ok) {
            const failure = await remote.json().catch(() => ({}));
            if (failure.campaignStock && syncCampaignStock(latest, failure.campaignStock)) {
              latest.revision++; this.save(latest); this.publish(latest);
            }
            reject(failure.error || '军械库同步失败，请重试。', remote.status);
          }
          (latest.squad.campaignLoadouts ||= {})[heroId] = kit;
          return { data: this.action(latest, actor, body, latest.secrets.players.slice(), undefined, sender) };
        } catch (error) { return { error }; }
      });
      if (result.error) throw result.error;
      return result.data;
    }
    let savedTrauma;
    if (actor.role === 'host' && room.owner && this.campaigns && !room.closed
        && body.type === 'squad-start' && room.squad?.phase === 'prep' && body.battleNumber === room.squad.battleNumber) {
      const url = new URL('https://campaign.internal/battle-setup');
      url.searchParams.set('profile', room.owner.profile);
      const result = await this.campaigns.getByName(room.owner.account).fetch(url);
      if (!result.ok) reject('暂时无法同步存档的军械库和创伤牌库，请重试。', 503);
      const { campaignStock, ...trauma } = await result.json();
      savedTrauma = trauma;
      const { owner, revision } = room;
      room = this.load();
      if (room.owner?.account !== owner.account || room.owner?.profile !== owner.profile
          || room.revision !== revision) {
        reject('小队状态已更新，请确认备战后重试。', 409);
      }
      syncCampaignStock(room, campaignStock);
    }
    const updatesDirectory = ['public-lobby', 'end', 'round', 'squad-phase', 'squad-start',
      'squad-host-seat', 'squad-remove-player', 'squad-disband'].includes(body.type);
    // Keep the immediate sender update when the acknowledgement waits for the directory.
    const result = this.action(room, actor, body, room.secrets.players.slice(), savedTrauma,
      updatesDirectory ? undefined : sender);
    if (updatesDirectory) await this.syncDirectory(room);
    return result;
  }

  webSocketClose(socket) {
    if (socket.readyState === WebSocket.CLOSING) socket.close();
  }

  async webSocketMessage(socket, message) {
    let id;
    let status = 200;
    let data;
    try {
      if (typeof message !== 'string' || new TextEncoder().encode(message).byteLength > 98304) {
        reject('战斗操作请求过大。', 413);
      }
      let packet;
      try { packet = JSON.parse(message); } catch { reject('请求格式无效。'); }
      if (!object(packet) || packet.type !== 'action' || !object(packet.action)) reject('战斗操作格式无效。');
      id = packet.action.id;
      const room = this.load();
      const attachment = socket.deserializeAttachment();
      const actor = this.actor(room, attachment?.secretHash, attachment?.projection);
      data = await this.submitAction(room, actor, packet.action, socket);
    } catch (error) {
      const result = errorResponse(error);
      status = result.status;
      data = await result.json();
    }
    socket.send(JSON.stringify({ type: 'action-result', id, status, data }));
  }

  join(room, body, playerHash, reclaim) {
    const { seat } = body;
    const player = clean(body.player, 32);
    if (!playerHash || !Number.isInteger(seat) || !room.heroes[seat] || !player) reject('请选择英雄并填写玩家名。');
    const existing = room.secrets.players.indexOf(playerHash);
    if (existing === seat) return response(this.view(room, { role: 'player', seat }));
    if (existing >= 0 || (room.secrets.players[seat] && !reclaim) || room.squad?.hostSeat === seat) reject('这位英雄已被认领，请选另一位。', 409);
    const replaced = Boolean(room.secrets.players[seat]);
    if (room.squad?.ready) delete room.squad.ready[seat];
    room.secrets.players[seat] = playerHash;
    room.heroes[seat].player = player;
    room.revision++;
    this.save(room);
    if (replaced) this.revokeSeat(seat);
    this.publish(room);
    return response(this.view(room, { role: 'player', seat }));
  }

  action(room, actor, body, previousPlayers, savedTrauma, sender) {
    if (actor.role === 'viewer') reject('投屏页面只能查看。', 403);
    if (typeof body.id !== 'string' || !/^[a-f0-9-]{36}$/.test(body.id)) reject('操作编号无效。');
    if (this.sql.exec('SELECT 1 FROM actions WHERE id = ?', body.id).toArray().length) {
      return this.view(room, actor);
    }
    if (room.closed) reject(room.squad ? '小队已解散。' : '本场战斗已结束。', 409);
    const previousProjection = room.projection;
    const previousRolls = body.type === 'roll' ? room.rolls.slice() : null;
    const previousDeckRevision = room.battleDeck?.revision;
    const previousConditions = room.heroes.map(hero => hero.condition);
    const undoWasAvailable = canUndoTurn(room);
    const turnUndo = captureTurnUndo(room, actor, body);
    const resolution = this.apply(room, actor, body, savedTrauma);
    if (turnUndo) room.turnUndo = turnUndo;
    else delete room.turnUndo;
    recordBattleActivity(room, actor, body, previousProjection, typeof resolution === 'string' ? resolution : '');
    room.revision++;
    this.ctx.storage.transactionSync(() => {
      this.save(room);
      this.sql.exec('INSERT INTO actions VALUES (?, ?)', body.id, room.revision);
      this.sql.exec('DELETE FROM actions WHERE revision <= ?', room.revision - 512);
    });
    previousPlayers.forEach((key, seat) => {
      if (key && key !== room.secrets.players[seat]) this.revokeSeat(seat);
    });
    const changedCondition = body.type !== 'condition' && room.heroes.some((hero, seat) => hero.condition !== previousConditions[seat]);
    const combat = combatPatch(room, body);
    const patch = changedCondition ? null : (combat ? { data: combat } : attackActionPatch(room, body, previousRolls, previousDeckRevision)
      || cardActionPatch(room, body, previousDeckRevision));
    if (patch && (undoWasAvailable || turnUndo)) {
      (patch.data.roomPatch.room ||= {}).canUndoTurn = Boolean(turnUndo);
    }
    this.publish(room, sender, patch);
    const acknowledgement = patchForSocket(patch, sender?.deserializeAttachment());
    return acknowledgement ? { ok: true, ...acknowledgement } : this.view(room, actor);
  }

  apply(room, actor, body, savedTrauma) {
    if (room.tableBoss) {
      const allowed = actor.role === 'host' ? ['room-projection', 'end']
        : ['stat', 'condition', 'titan-marker', 'roll', 'reroll', 'convert', 'supplement-power', 'trauma-draw', 'trauma-resolve', 'status-card',
          'gear-card', 'mnemos-card', 'pattern-card', 'gear-ready-all'];
      if (!allowed.includes(body.type) || (body.type === 'room-projection' && body.deck)) {
        reject('此操作不适用于实体桌战远程席位。', 403);
      }
    }
    if (body.type === 'squad-start' && actor.role === 'host' && room.squad?.phase === 'prep' && body.battleConfig) {
      const available = room.squad.abilityOptions;
      if (!available) reject('此小队沿用已保存的战斗配置。', 409);
      try { room.configuration = battleConfig.prepare(body.battleConfig, available); }
      catch (error) { reject(error.message); }
    }
    if (typeof body.type === 'string' && body.type.startsWith('squad-')) {
      if (room.turn?.responseWindow) reject('请先结束当前响应窗口。', 409);
      return applySquad(room, actor, body, randomInt, savedTrauma);
    }
    if (room.squad && body.type !== 'public-lobby'
      && (room.squad.phase !== 'battle' || body.battleNumber !== room.squad.battleNumber)) reject('当前战斗已结束或已经切换。', 409);
    if (body.expectedRound !== undefined && body.expectedRound !== room.round) reject('轮次已更新，请重新操作。', 409);
    if (body.turnStart !== undefined && (room.turn?.phase !== 'titans' || room.turn.seat !== null
        || room.turn.finished.length !== body.turnStart)) reject('已有泰坦开始行动，请等待自己的回合。', 409);
    if (['response-open', 'response-use', 'response-close'].includes(body.type)) return this.applyResponse(room, actor, body);
    if (room.turn?.responseWindow) {
      const responseMove = ['board-move', 'board-undo-move', 'board-end-move'].includes(body.type)
        && (body.ability === true || body.forced === true);
      const responseRoll = body.type === 'roll' && !['attack', 'power'].includes(body.mode);
      if (!responseMove && !responseRoll && !['stat', 'condition', 'titan-marker', 'pool', 'gear-card',
        'gear', 'mnemos-card', 'pattern-card', 'reroll', 'convert', 'roll-reaction', 'board-forced-effect', 'board-ping',
        'board-overlay', 'trauma-draw', 'trauma-resolve', 'status-card', 'argo-use', 'argo-undo'].includes(body.type)) {
        reject('请先结束当前响应窗口，再推进原步骤。', 409);
      }
    }
    if (body.type === 'hekaton-retaliation') {
      if (actor.role !== 'host') reject('由房主决定是否结算以拳还拳。', 403);
      const deck = room.battleDeck;
      const count = aiGuide.retaliationCount(room, deck?.data.tokens);
      if (!count || body.round !== room.round || body.phase !== room.turn.phase || body.deckRevision !== deck.revision
          || !['resolve', 'defer'].includes(body.value)) reject('当前动作或标记已变化。', 409);
      if (body.value === 'defer') {
        room.turn.retaliationDeferred = deck.revision;
        return;
      }
      confirmInsertedSignature(room, { id: body.id, value: 'signature-begin' }, true);
      deck.data.tokens = deck.data.tokens.filter(t => !t.criticalMass && !t.chimeraCriticalMass);
      deck.revision++;
      deck.operation = body.id;
      room.projection = roomDeckProjection(deck, room.projection);
      return;
    }
    if (body.type === 'turn-undo') return undoTurn(room, actor, body);
    if (['turn-phase', 'turn-take', 'turn-finish', 'ai-guide'].includes(body.type)) return applyTurn(room, actor, body);
    if (body.type === 'trauma-draw' && body.mode === 'hit' && body.defenseRoll) {
      const roll = room.rolls.find(entry => entry.id === body.defenseRoll && entry.seat === body.seat
        && entry.round === room.round && ['dodge', 'defense'].includes(entry.mode));
      if (!roll || roll.hitResult || roll.parentRoll) reject('受击骰已结算或已更新。', 409);
      applyTrauma(room, actor, body, randomInt);
      roll.hitResult = { amount: body.amount, drew: room.trauma.latest?.id === body.id };
      return;
    }
    if (typeof body.type === 'string' && body.type.startsWith('trauma-')) return applyTrauma(room, actor, body, randomInt);
    if (typeof body.type === "string" && body.type.startsWith("board-")) return applyRoomBoard(room, actor, body);
    if (room.turn?.bonusAttack && ['ai-guide-discard', 'ai-request', 'round'].includes(body.type)) {
      reject('请先结束当前奖励攻击。', 409);
    }
    if (body.type === 'ai-guide-discard') {
      if (actor.role !== 'host') reject('指令技由房主确认弃置。', 403);
      const deck = room.battleDeck;
      if (!deck || room.turn?.phase !== 'apostle' || aiGuide.stepFor(room.turn.aiGuide) !== 'resolve') reject('当前无法弃置指令技。', 409);
      if (room.turn.aiMovement?.pending) reject('请先处理并确认本次冲撞。', 409);
      discardRoomAi(deck, body.card, randomInt);
      finishAiMovement(room);
      deck.revision++;
      deck.operation = body.id;
      room.projection = roomDeckProjection(deck, room.projection);
      room.turn.aiGuide = 'other';
      delete room.turn.aiTarget;
      return;
    }
    if (body.type === 'ai-request') {
      if (actor.role !== 'host') reject('只有房主可以揭示 AI。', 403);
      if (room.turn?.phase !== 'apostle') reject('请在骇物轮次揭示 AI。', 409);
      const deck = room.battleDeck;
      if (!deck) reject('请先在 AIBP 初始化骇物牌堆。', 409);
      if (['DEMIDJINN', 'TITAN_X'].includes(deck.data.apostle)) reject('这只骇物要在 AIBP 按特殊规则揭示 AI。', 409);
      const guided = body.guidedDraw !== undefined;
      if (guided) {
        const step = aiGuide.stepFor(room.turn.aiGuide);
        const validStep = (body.guidedDraw === 'begin' && !step) || (body.guidedDraw === 'extra' && step === 'other');
        if (!validStep || body.expectedRound !== room.round || body.deckRevision !== deck.revision
            || !aiGuide.bosses.includes(room.board?.apostle) || room.board.apostle !== deck.data.apostle
            || room.projection?.aiPending || deck.data.AI.pending) {
          reject('骇物步骤或牌堆已变化，请核对后再揭示 AI。', 409);
        }
      } else if (room.turn.aiGuide && !['start', 'draw'].includes(room.turn.aiGuide)) {
        reject('请按当前骇物步骤结算。', 409);
      }
      if (revealRoomAi(deck, randomInt)) {
        deck.revision++;
        deck.operation = body.id;
        room.projection = roomDeckProjection(deck, room.projection);
        if (guided || room.turn.aiGuide) room.turn.aiGuide = 'target';
        if (guided) delete room.turn.aiTarget;
      }
      return;
    }
    if (body.type === 'bp-request' || body.type === 'bp-settle') {
      if (room.turn?.aiSignatureId) reject('请先完成当前招牌技。', 409);
      const seat = actor.role === 'player' ? actor.seat : body.seat;
      const reveal = body.type === 'bp-request';
      // The moderator may preview a card before a Titan has started its attack.
      const preview = reveal && actor.role === 'host' && seat === undefined;
      if (actor.role === 'viewer' || (!preview && (!Number.isInteger(seat) || !room.heroes[seat]
          || (reveal && room.heroes[seat].condition === 'dead')))) {
        reject('请选择正在攻击的泰坦。', 403);
      }
      if (body.round !== room.round) reject('轮次已更新，请重新操作。', 409);
      const turn = room.turn;
      const bonus = turn?.bonusAttack;
      if ((bonus?.id || body.bonusId) && (bonus?.id !== body.bonusId || bonus?.seat !== seat)) {
        reject('部位牌须由当前攻击者结算。', 409);
      }
      const inTurn = turn?.phase !== 'apostle' && (preview || ((turn?.seat == null || turn.seat === seat)
        && !turn?.finished?.includes(seat)));
      const roll = roomDice.pendingPowerRoll(room, seat);
      if (reveal && !bonus && !inTurn && !roll) reject('请在自己的泰坦回合揭示 BP，或先投掷威力骰。', 409);
      const deck = room.battleDeck;
      if (!deck) reject('请由房主打开本场 AIBP，先同步牌堆。', 409);
      const attack = bonus || (!preview && turn?.seat === seat ? turn.actions?.attack : null);
      if (reveal && !preview && (bonus ? bonus.stage !== 'bp' : (turn?.seat === seat && turn.actions && attack?.stage !== 'bp' && !roll?.extraAttack)
          || (room.board && turn?.phase === 'titans' && turn.seat === null && !roll))) {
        reject('请先结算第一能力时段，再揭示部位牌。', 409);
      }
      const allowHandoff = roomDice.canUseBodyPart(room, seat, deck.bpSeat);
      if (reveal) {
        if (!revealRoomBp(deck, seat, randomInt, allowHandoff)) return;
        if (!bonus && !preview && inTurn) claimTurn(room, seat);
      } else {
        if (bonus && (bonus.stage !== 'power' || bonus.powerRoll !== body.roll)) reject('请先投掷本次奖励攻击的威力。', 409);
        const manual = !bonus && actor.role === 'host' && body.roll === undefined && !roll;
        if (!manual && (!roll || roll.id !== body.roll)) reject('只能结算这次攻击最新的威力投掷。', 409);
        if (![0, 1, 2].includes(body.value)) reject('请选择有效的部位牌结算结果。');
        const wounds = settleRoomBp(deck, { seat, card: body.card, value: body.value, allowHandoff }, randomInt);
        if (roll) {
          setRollWounds(room, roll, wounds);
          roll.bpOutcome = body.value;
        } else {
          const stats = battleStats(room)[seat];
          stats.damage = (stats.damage ?? 0) + wounds;
        }
        if (attack?.stage === 'power' && roll?.id === attack.powerRoll) attack.stage = 'cleanup';
        room.secondAbility = { id: body.id, roll: roll?.id ?? null, seat, round: room.round };
        if (body.value === 2 && wounds > 0) {
          const stats = battleStats(room)[seat];
          stats.criticals = (stats.criticals ?? 0) + 1;
          room.secondAbility.criticalWounds = wounds;
        }
      }
      deck.revision++;
      deck.operation = body.id;
      room.projection = roomDeckProjection(deck, room.projection);
      return;
    }
    if (body.type === 'room-projection') {
      if (actor.role !== 'host') reject('战况由房主同步。', 403);
      const projection = roomProjection(body.projection, room.tableBoss || room.board?.apostle);
      if (!projection) reject('战况与房间骇物不一致。', 409);
      if (body.deck) {
        const previous = room.battleDeck;
        if ((previous?.revision || 0) !== body.deckRevision) reject('牌堆已更新，请核对最新牌面后再操作。', 409);
        const next = prepareRoomDeck(body.deck, room.board?.apostle, (previous?.revision || 0) + 1, body.id);
        if (previous?.bpSeat != null && room.projection?.bpPending && projection.bpPending
            && room.projection.bp?.src === projection.bp?.src) next.bpSeat = previous.bpSeat;
        room.battleDeck = next;
        delete room.bpRequest;
      }
      room.projection = room.battleDeck ? roomDeckProjection(room.battleDeck, projection) : projection;
      if (['start', 'draw'].includes(room.turn?.aiGuide) && room.projection.aiPending) room.turn.aiGuide = 'target';
      return;
    }
    if (body.type === 'public-lobby') {
      if (actor.role !== 'host') reject('只有房主可以开放快速参战。', 403);
      room.publicLobby = body.value === true;
      return;
    }
    if (body.type === 'round' || body.type === 'end') {
      if (actor.role !== 'host') reject('只有房主可以执行此操作。', 403);
      if (body.type === 'round') {
        if (aiGuide.isInsertedSignature(room.turn?.aiGuide)) reject('请先完成当前招牌技。', 409);
        if (body.phase !== undefined && (body.round !== room.round || room.turn?.phase !== 'titans')) {
          reject('轮次已更新，请重试。', 409);
        }
        if (body.phase !== undefined && room.heroes.some((hero, seat) =>
          hero.condition !== 'dead' && !room.turn.finished.includes(seat))) {
          reject('还有泰坦尚未结束回合。', 409);
        }
        room.round++;
        delete room.bpRequest;
        delete room.secondAbility;
        if (room.battleDeck) delete room.battleDeck.bpSeat;
        setTurnPhase(room, 'apostle');
        return;
      }
      if (room.squad) {
        if (body.damage !== undefined && (!Array.isArray(body.damage) || body.damage.length !== room.heroes.length
            || body.damage.some(value => value !== null && (!Number.isInteger(value) || value < 0 || value > 999)))) {
          reject('请为每位英雄填写 0–999 的损伤，或留空。');
        }
        room.squad.recap = { ...battleRecap(room, body.damage, randomInt), lootVersion: 2 };
        if (latestBattleRoll(room)) room.squad.lastBattleRoll = latestBattleRoll(room);
        selectPrepBoss(room.squad, '');
        room.squad.phase = 'story';
      } else room.closed = true;
      clearRetainedTrauma(room.trauma, randomInt);
      for (const hero of room.heroes) {
        delete hero.impaled;
        delete hero.statusCards;
        delete hero.knockdownRound;
        if (hero.condition !== 'dead') hero.condition = 'standing';
        if (room.tableBoss) continue;
        hero.stats = squadStats();
        if (room.squad) hero.storyStats = squadStats();
        delete hero.markers;
      }
      return;
    }
    if (body.type === 'roll-reaction') {
      const roll = room.rolls.find(entry => entry.id === body.roll);
      if (!roll) reject('这次掷骰已不在战斗记录中。', 409);
      const by = actor.role === 'host' ? 'host' : 'seat:' + actor.seat;
      if (roomDice.rollOwner(roll, room.squad?.hostSeat) === by) reject('只能回应队友的掷骰。', 403);
      if (![null, 'up', 'down'].includes(body.value)) reject('掷骰回应无效。');
      countReaction(room, roll, by, body.value);
      roll.reactions ||= {};
      if (body.value === null) {
        delete roll.reactions[by];
        if (roll.reactionPeople) delete roll.reactionPeople[by];
      } else {
        roll.reactions[by] = body.value;
        const seat = actor.role === 'host' ? room.squad?.hostSeat : actor.seat;
        const hero = room.heroes[seat];
        (roll.reactionPeople ||= {})[by] = { name: hero?.name, argonaut: hero?.argonaut,
          player: hero?.player || (actor.role === 'host' ? '房主' : '') };
      }
      return;
    }
    if (body.type === 'priority-target') {
      if (actor.role !== 'host') reject('首要目标由房主确认。', 403);
      if (!Number.isInteger(body.seat) || !room.heroes[body.seat] || room.heroes[body.seat].condition === 'dead') {
        reject('请选择存活的泰坦。');
      }
      room.priorityTarget = { seat: body.seat, locked: body.locked === true };
      return;
    }
    if (body.type === 'pool-clear') {
      for (const key of poolKeys) room.pool[key] = 0;
      return;
    }
    if (body.type === 'argo-use' || body.type === 'argo-undo') {
      const card = room.configuration?.abilities?.find(card => card.id === body.key);
      if (!card) reject('只能使用本场已准备的阿尔戈能力。');
      const states = room.argoAbilities ||= {};
      const current = states[card.id] || { used: 0, lastRound: null };
      const limit = battleConfig.abilityCapacity(card.id);
      const by = actor.role === 'player' ? actor.seat : 'host';
      if (body.type === 'argo-use') {
        if (current.lastRound === room.round) reject('这项能力本轮已经使用过。', 409);
        if (limit !== null && current.used >= limit) reject('这项能力的使用次数已用尽。', 409);
        states[card.id] = { used: current.used + 1, lastRound: room.round, by };
      } else {
        if (current.lastRound !== room.round || current.used < 1) reject('只能撤销本轮的使用。', 409);
        if (actor.role !== 'host' && current.by !== by) reject('只能撤销自己本轮的使用。', 403);
        states[card.id] = { used: current.used - 1, lastRound: null };
      }
      return;
    }
    if (body.type === 'pool') {
      if (!poolKeys.includes(body.key)) reject('未知克拉托斯标记。');
      room.pool[body.key] = counter(room.pool[body.key], body.delta, 99);
      return;
    }
    const seat = body.seat;
    const hero = Number.isInteger(seat) ? room.heroes[seat] : null;
    if (!hero || (actor.role === 'player' && actor.seat !== seat)) reject('只能操作自己的英雄。', 403);
    if ((typeof body.type === 'string' && body.type.startsWith('attack-'))
        || ['turn-ready', 'turn-spend', 'turn-free', 'turn-hold', 'bonus-attack-start', 'bonus-attack-cancel'].includes(body.type)) {
      return this.applyTitanAction(room, hero, seat, body, actor);
    }
    switch (body.type) {
      case 'stat':
        if (!stats.includes(body.key)) reject('未知英雄数值。');
        if (room.trauma && body.key === 'danger' && body.delta === 1) {
          return applyTrauma(room, actor, { ...body, type: 'trauma-draw', mode: 'gain', amount: 1, deck: 'auto' }, randomInt);
        }
        if (body.key === 'rage') changeRage(room, hero, seat, body.delta);
        else hero.stats[body.key] = counter(hero.stats[body.key], body.delta, 30);
        break;
      case 'titan-marker': {
        const signed = /^(battle|temp)-(precision|evasion|speed)$/.test(body.key);
        if (!signed && !Object.hasOwn(titanMarkerNames, body.key)) reject('未知泰坦标记。');
        const current = hero.markers?.[body.key] ?? 0;
        const next = signed ? counter(current + 99, body.delta, 198) - 99 : counter(current, body.delta, 99);
        (hero.markers ||= {})[body.key] = next;
        break;
      }
      case 'condition':
        if (!conditions.includes(body.value)) reject('未知英雄状态。');
        setHeroCondition(room, seat, body.value);
        break;
      case 'status-card':
        if (!body.key && typeof body.value !== 'boolean') reject('请选择状态卡牌。');
        return changeStatusCard(room, seat, body.key || 'impaled',
          body.key ? body.operation : body.value ? 'gain' : 'discard', body.confirmDeath === true);
      case 'gear': {
        const item = hero.gear.find(entry => entry.id === body.key);
        if (!item) reject('该英雄没有这件装备。');
        counter(item.used, body.delta, item.count);
        const slot = cardState.findGearSlot(item, body.delta === 1 ? 'ready' : 'exhausted');
        if (slot < 0) reject('没有可更改状态的装备。', 409);
        cardState.setGearState(item, slot, body.delta === 1 ? 'exhausted' : 'ready');
        break;
      }
      case 'gear-ready-all':
        for (const item of hero.gear) {
          for (let slot = 0; slot < item.count; slot++) {
            if (cardState.gearState(item, slot) === 'exhausted') cardState.setGearState(item, slot, 'ready');
          }
        }
        for (const card of hero.mnemos) if (card.state === 'exhausted') card.state = 'ready';
        for (const [id, value] of Object.entries(hero.patternCards || {})) {
          if (value === 'exhausted') delete hero.patternCards[id];
        }
        break;
      case 'gear-card': {
        const item = hero.gear.find(entry => entry.id === body.key);
        const { slot, value } = body;
        if (!item || !Number.isSafeInteger(slot) || slot < 0 || slot >= item.count || !cardState.states.includes(value)) {
          reject('装备卡操作无效。');
        }
        if (cardState.gearState(item, slot) === 'discarded' && value !== 'discarded') reject('该卡牌已弃除。', 409);
        cardState.setGearState(item, slot, value);
        break;
      }
      case 'mnemos-card': {
        const card = hero.mnemos.find(entry => entry.id === body.key);
        if (!card || !cardState.states.includes(body.value)) reject('旧忆卡操作无效。');
        if (card.state === 'discarded' && body.value !== 'discarded') reject('该卡牌已弃除。', 409);
        card.state = body.value;
        break;
      }
      case 'pattern-card': {
        if (!hero.titan?.patternIds?.includes(body.key) || !cardState.states.includes(body.value)) reject('样式卡牌操作无效。');
        const states = hero.patternCards ||= {};
        if (states[body.key] === 'discarded' && body.value !== 'discarded') reject('该卡牌已弃除。', 409);
        if (body.value === 'ready') delete states[body.key];
        else states[body.key] = body.value;
        break;
      }
      case 'roll':
        this.roll(room, hero, seat, body, actor);
        break;
      case 'roll-wounds': {
        const roll = room.rolls.find(entry => entry.id === body.roll && entry.seat === seat && entry.mode === 'power');
        if (!roll || !Number.isInteger(body.value) || !Object.hasOwn(roomDice.woundResults, body.value)) reject('击破结果无效。');
        if (roll.bpOutcome !== undefined) reject('部位牌已结算。', 409);
        setRollWounds(room, roll, body.value);
        break;
      }
      case 'supplement-power':
      case 'reroll':
      case 'convert':
        this.changeRoll(room, seat, body);
        break;
      default:
        reject('未知战斗操作。');
    }
  }

  applyResponse(room, actor, body) {
    const turn = room.turn;
    const window = turn?.responseWindow;
    const owner = actor.role === 'host' ? 'host' : actor.role === 'player' ? String(actor.seat) : null;
    if (!owner || !turn || body.round !== room.round) reject('响应窗口所属轮次已更新。', 409);
    if (body.type === 'response-open') {
      const context = roomDice.responseSource(room, body.source);
      if (window || !context || context.key !== body.context) reject('牌面步骤已更新，或已有响应窗口开放。', 409);
      if (actor.role !== 'host' && context.seat !== actor.seat) reject('由当前结算者或房主开启响应窗口。', 403);
      turn.responseWindow = { id: body.id, opener: owner, ...context, used: [] };
      return;
    }
    if (!window || body.windowId !== window.id) reject('响应窗口已更换或关闭。', 409);
    if (body.type === 'response-use') {
      const seat = actor.role === 'player' ? actor.seat : body.seat;
      if (seat !== window.seat) reject('仅当前响应泰坦可以记录能力。', 403);
      if (!Number.isInteger(seat) || !room.heroes[seat] || room.heroes[seat].condition === 'dead') {
        reject('请选择可以响应的泰坦。', 403);
      }
      rejectKnockdown(room.heroes[seat]);
      if (body.gearId != null) {
        const item = room.heroes[seat].gear.find(card => card.id === body.gearId);
        const ability = item && gearRolls.reactions[item.id]?.find(entry => entry.name === body.name);
        if (!ability || cardState.findGearSlot(item, 'ready') < 0) reject('装备未就绪或没有该响应能力。', 409);
        const reason = gearRolls.reactionReason(ability, room, seat);
        if (reason) reject(reason, 409);
        recordAbility(window.used, seat, ability.family || ability.name);
        Object.assign(window.used.at(-1), { label:ability.name, source:item.name });
      } else {
        if (/格挡|加固|关键闪避|完全闪避|受到击退/.test(body.name)) reject('该效果在对应防御时机结算。', 409);
        recordAbility(window.used, seat, body.name);
      }
      return;
    }
    if (actor.role !== 'host' && window.opener !== owner) reject('由开启者或房主关闭响应窗口。', 403);
    const moves = [...Object.values(room.board?.abilityTitanMoves || {}), ...Object.values(room.board?.forcedTitanMoves || {})];
    if (moves.some(move => move.responseId === window.id)) {
      reject('请先结束本窗口内的牌面移动。', 409);
    }
    delete turn.responseWindow;
    finishSpentTurn(room);
  }

  applyTitanAction(room, hero, seat, body, actor) {
    const turn = room.turn;
    const { type, bonusId } = body;
    if (['attack-declare', 'turn-ready', 'turn-spend', 'turn-free', 'bonus-attack-start'].includes(type)) rejectKnockdown(hero);
    if (!room.board || !turn || turn.aiSignatureId) reject('当前无法结算泰坦的攻击，请先结束招牌技。', 409);
    const bonus = turn.bonusAttack;
    const moving = index => room.board.titanMoves?.[index] || room.board.abilityTitanMoves?.[index]
      || room.board.forcedTitanMoves?.[index];
    if (type === 'bonus-attack-start') {
      if (!room.battleDeck || hero.condition === 'dead' || attackInProgress(turn) || moving(turn.seat) || moving(seat)
          || room.projection?.bpPending || (room.projection?.sharedDeck && room.projection.aiPending) || room.turn.aiMovement?.pending) {
        reject('请在牌面允许的时点开始，先处理当前移动、攻击或冲撞。', 409);
      }
      turn.bonusAttack = { id: body.id, seat, stage: 'select' };
      return;
    }
    if ((bonus || bonusId) && (!bonus || bonus.id !== bonusId || bonus.seat !== seat)) {
      reject('奖励攻击状态已更新，请核对当前攻击者。', 409);
    }
    if (bonus && type === 'bonus-attack-cancel' && bonus.stage === 'select') {
      delete turn.bonusAttack;
      return;
    }
    const completingAttack = turn.seat === seat && ['attack-clear', 'attack-finish'].includes(type);
    if (!bonus && (turn.phase !== 'titans' || (hero.condition === 'dead' && !completingAttack) || !roomDice.canAttackNormally(turn, seat))) {
      reject('请在该泰坦可行动的回合操作，先完成招牌技。', 409);
    }
    const attack = bonus || turn.actions?.attack;
    if (type === 'turn-free' || type === 'turn-hold') {
      if (bonus || type === 'turn-free' && (moving(seat) || attackInProgress(turn))) {
        reject('请先结束正在结算的移动或作战。', 409);
      }
      if (type === 'turn-hold') {
        if (turn.seat !== seat || typeof body.value !== 'boolean') reject('请在自己的回合登记待处理效果。', 409);
        if (body.value) (turn.actions ||= {}).hold = true;
        else {
          if (turn.actions) delete turn.actions.hold;
          finishSpentTurn(room);
        }
        return;
      }
      if (turn.actions?.movementUsed && attack?.stage === 'done') reject('两项普通行动均已结算，不能再执行普通自由行动。', 409);
      const used = turn.actions?.freeActions || [];
      recordAbility(used, seat, body.name);
      claimTurn(room, seat);
      (turn.actions ||= {}).freeActions = used;
      return;
    }
    if (type === 'attack-declare') {
      if (hero.condition === 'dead' || (bonus ? attack.stage !== 'select' : Boolean(attack)) || moving(seat)) {
        reject('请先结束移动，或本回合的作战行动已使用。', 409);
      }
      if (!bonus && !turn.actions && turn.seat === seat && room.rolls.some(roll =>
        roll.seat === seat && roll.round === room.round && roll.mode === 'attack' && !roll.extraAttack)) {
        reject('此回合已有旧版攻击，按原流程结算。', 409);
      }
      const item = hero.gear.find(item => item.id === body.weapon);
      if (!item || roomGearCategory(item.id)?.split('_')[0] !== 'arm'
          || !Array.from({ length: item.count }, (_, slot) => cardState.gearState(item, slot)).includes('ready')) {
        reject('请选择未横置且未弃除的已装备武器。', 409);
      }
      const range = gearRolls.range(item.id, body.range);
      if (!range) reject('请按武器牌面确认有效射程。', 409);
      if (!titanAttackTarget(room.board, seat, range)?.legal) reject('从当前站位无法同时满足有效射程和视线。', 409);
      const before = hero.stats.rage;
      if (before < 30) changeRage(room, hero, seat, 1);
      const declared = { stage: 'declared', weapon: item.id, range, rageBefore: before, rageAfter: hero.stats.rage };
      if (bonus) Object.assign(bonus, declared);
      else {
        claimTurn(room, seat);
        (turn.actions ||= {}).attack = declared;
      }
      return;
    }
    if (type === 'turn-spend' || type === 'turn-ready') {
      if (bonus || !['movement', 'attack'].includes(body.value) || attackInProgress(turn)
          || room.board.titanMoves?.[seat] || room.board.abilityTitanMoves?.[seat]
          || turn.actions?.[body.value === 'movement' ? 'movementUsed' : 'attack']) {
        reject('该行动已使用，或请先结束当前行动。', 409);
      }
      if (type === 'turn-ready') {
        const item = hero.gear.find(card => card.id === body.key);
        if (moving(seat) || !item || !Number.isInteger(body.slot) || body.slot < 0 || body.slot >= item.count
            || cardState.gearState(item, body.slot) !== 'exhausted') reject('需要选择一件当前横置的物品。', 409);
        cardState.setGearState(item, body.slot, 'ready');
      }
      claimTurn(room, seat);
      const actions = turn.actions ||= {};
      if (body.value === 'movement') actions.movementUsed = true;
      else actions.attack = { stage: 'done', spent: true };
      finishSpentTurn(room);
      return;
    }
    if ((!bonus && turn.seat !== seat) || !attack) reject('当前没有待结算的作战。', 409);
    if (type === 'attack-check' && attack.stage === 'rolled' && body.roll === attack.roll) {
      if (body.value === 'hit') {
        if (body.hits !== undefined) {
          const roll = room.rolls.find(entry => entry.id === attack.roll);
          if (!Number.isInteger(body.hits) || body.hits < 1 || body.hits > (roll?.dice.length ?? 0)) {
            reject('请按本次攻击骰填写实际命中数。');
          }
          attack.hits = body.hits;
        }
        attack.stage = 'first';
      } else if (body.value === 'miss') {
        for (const key of poolKeys) room.pool[key] = 0;
        attack.stage = 'miss';
      } else reject('请选择命中或完全失手。');
      return;
    }
    if (type === 'attack-weapon-first') {
      const effect = gearRolls.firstWeaponEffects[attack.weapon];
      if (!effect || attack.stage !== 'first' || !attack.roll || body.roll !== attack.roll || attack.firstWeaponUsed
          || turn.responseWindow || hero.condition === 'dead' || hero.stats.danger < (effect.minDanger || 0)) {
        reject('当前无法结算此武器能力。', 409);
      }
      if (effect.breaks && (room.pool.break + effect.breaks > 99 || ['hatred', 'frenzy'].includes(hero.statusCards?.hatred))) {
        reject('当前不能放置破势标记。', 409);
      }
      if (effect.dangerCost) {
        if (hero.stats.danger >= 30) reject('无法再获得凶险。', 409);
        if (room.trauma) applyTrauma(room, actor, { ...body, type:'trauma-draw', mode:'gain', amount:1, deck:'auto' }, randomInt);
        else hero.stats.danger++;
      }
      if (effect.breaks) room.pool.break += effect.breaks;
      if (effect.focus) {
        hero.stats.fate = counter(hero.stats.fate, 1, 30);
        attack.focusPower = priorityTarget(room).seat === seat;
      }
      attack.firstWeaponUsed = true;
      return;
    }
    if (type === 'attack-first' && attack.stage === 'first') { attack.stage = 'bp'; return; }
    if (type === 'attack-clear' && attack.stage === 'cleanup') {
      for (const key of poolKeys) room.pool[key] = 0;
      attack.stage = 'second';
      return;
    }
    if (type === 'attack-weapon-move' && body.roll === attack.roll && attack.stage === 'second') {
      const route = gearRolls.weaponMoveRoutes(room, seat, attack, terrain, los).find(path =>
        path.at(-1).column === body.point?.column && path.at(-1).row === body.point?.row);
      if (!route || route[0].column !== body.from?.column || route[0].row !== body.from?.row) reject('走位已结算或落点已变化。', 409);
      attack.weaponMove = route.at(-1);
      Object.assign(room.board.map.pieces.titans[seat], attack.weaponMove);
      room.board.lastTitanMove = { id:body.id, seat, route };
      room.board.layoutRevision++;
      return;
    }
    if (type === 'attack-kratos' && attack.stage === 'second' && attack.roll === body.roll) {
      if (hero.condition === 'dead' || ['hatred', 'frenzy'].includes(hero.statusCards?.hatred)) {
        reject('当前泰坦状态不能使用放置克拉托斯标记的能力。', 409);
      }
      const { threshold, option } = body;
      const table = kratosTables.forHero(hero);
      if (body.table !== undefined && body.table !== table?.id) reject('生效的克拉托斯表已变化，请重新核对选项。', 409);
      const row = table?.rows.find(([rage]) => rage === threshold);
      const effects = row && Number.isInteger(option) ? row[1][option] : null;
      const markers = kratosTables.markerPlacement(effects);
      if (threshold > hero.stats.rage || !markers) reject('此档尚未解锁，或此效果需按牌面处理。', 409);
      if (Object.hasOwn(attack.kratosChoices || {}, threshold)) reject('该怒气档本次攻击已经选择过。', 409);
      if (Object.entries(markers).some(([key, count]) => (room.pool[key] || 0) + count > 99)) {
        reject('克拉托斯池已达上限。', 409);
      }
      const movement = kratosTables.movementEffect(effects);
      if (movement && body.point !== null) {
        const from = room.board.map.pieces.titans[seat];
        const point = kratosTables.destinations(room, seat, movement, terrain, los)
          .find(p => p.column === body.point?.column && p.row === body.point?.row);
        if (!point || from.column !== body.from?.column || from.row !== body.from?.row) reject('落点已变化，请重新选择。', 409);
        const to = { column:point.column, row:point.row };
        room.board.map.pieces.titans[seat] = { ...from, ...to };
        room.board.lastTitanMove = { id:body.id, seat, route:[{ ...from }, to] };
        room.board.layoutRevision++;
      }
      if (movement) (attack.kratosLandings ||= {})[threshold] = body.point ? { column:body.point.column, row:body.point.row } : null;
      for (const [key, count] of Object.entries(markers)) room.pool[key] = (room.pool[key] || 0) + count;
      (attack.kratosChoices ||= {})[threshold] = option;
      (attack.kratosTables ||= {})[threshold] = table.id;
      return;
    }
    if (type === 'attack-finish' && ['miss', 'second'].includes(attack.stage)) {
      if (bonus) delete turn.bonusAttack;
      else attack.stage = 'done';
      if (room.secondAbility?.seat === seat) delete room.secondAbility;
      finishSpentTurn(room);
      return;
    }
    reject('作战步骤已经变化，请核对后继续。', 409);
  }

  roll(room, hero, seat, body, actor) {
    const { counts, mode, parentRoll, weapon, extraAttack, defenseCount = 0 } = body;
    const { limits, modes } = roomDice;
    const modeRule = Object.hasOwn(modes, mode) && modes[mode];
    if (mode !== undefined && !modeRule) reject('投掷用途无效。');
    if (!object(counts) || !Object.keys(counts).every(kind => Object.hasOwn(limits, kind)
        && (!modeRule || modeRule.kinds.includes(kind)))) reject('骰子类型无效。');
    if (weapon !== undefined && (mode !== 'attack' || !hero.gear.some(item => item.id === weapon)
        || roomGearCategory(weapon)?.split('_')[0] !== 'arm')) reject('请选择该英雄装备的武器。');
    if (!Number.isInteger(defenseCount) || defenseCount < 0 || defenseCount > limits.red
        || (defenseCount && mode !== 'dodge')) reject('防御红骰数量无效。');
    if (extraAttack !== undefined && (extraAttack !== true || mode !== 'attack')) reject('请先声明并投掷额外攻击。');
    const parent = parentRoll && room.rolls.find(roll => roll.id === parentRoll && roll.seat === seat);
    if (parentRoll && (!parent || !modeRule?.parentMode || parent.mode !== modeRule.parentMode
        || (mode === 'power' && parent.round !== room.round) || (mode === 'defense' && parent.defenseRoll))) {
      reject('关联投掷已结算或不存在。', 409);
    }
    const turn = room.turn;
    const activeAttack = mode === 'attack' || mode === 'power';
    if (activeAttack || mode === 'dodge') rejectKnockdown(hero);
    const bonus = activeAttack && turn?.bonusAttack;
    if (activeAttack && (bonus || body.bonusId || parent?.bonusId)
        && (!bonus || bonus.id !== body.bonusId || bonus.seat !== seat)) {
      reject('请按当前奖励攻击的步骤投掷。', 409);
    }
    const extra = Boolean(bonus || extraAttack === true || (mode === 'power' && parent?.extraAttack === true));
    if (activeAttack && (hero.condition === 'dead' || (!extra && !roomDice.canAttackNormally(room.turn, seat)))) {
      reject('普通攻击和威力须在该泰坦可行动的回合结算。', 409);
    }
    const normal = activeAttack && !extra && room.board && turn?.phase === 'titans'
      && (turn.seat === null || turn.actions);
    const attack = bonus || (normal ? turn.actions?.attack : null);
    if (activeAttack && (turn?.aiSignatureId || (extra && !bonus && attackInProgress(turn)))) {
      reject('请先结束当前作战或招牌技，再结算下一次攻击。', 409);
    }
    const revealBp = body.revealBp === true;
    if (revealBp && (mode !== 'power' || !attack || !parent || body.round !== room.round)) {
      reject('本次攻击已更新，请核对部位牌和威力骰。', 409);
    }
    const bpReady = room.projection?.bpPending && room.battleDeck?.bpSeat === seat;
    if ((normal || bonus) && (mode === 'attack'
      ? attack?.stage !== 'declared' || attack.weapon !== weapon
      : attack?.stage !== 'bp' || attack.roll !== parent?.id || (!bpReady && !revealBp))) {
      reject(mode === 'attack' ? '请先宣告本次攻击。' : '请先揭示本次攻击的部位牌，再投掷威力。', 409);
    }
    const dice = [];
    for (const [kind, count] of Object.entries(counts)) {
      if (!Number.isInteger(count) || count < 0 || count > limits[kind]) reject('骰子数量无效。');
      for (let i = 0; i < count; i++) {
        const dieKind = kind === 'd10' && i === 0 ? 'crit' : kind;
        const result = this.diceResult(dieKind);
        dice.push({ id: crypto.randomUUID(), kind: dieKind, ...result, original: result.face ?? result.value });
      }
    }
    if (!dice.length) reject('请选择至少一枚骰子。');
    if (revealBp && !bpReady) {
      this.apply(room, actor, { ...body, type: 'bp-request', seat });
      if (!room.projection?.bpPending || room.battleDeck?.bpSeat !== seat) {
        reject('本次攻击没有可用的部位牌。', 409);
      }
    }
    const roll = { id: body.id, seat, hero: hero.name, round: room.round, mode, dice,
      by: actor.role === 'host' ? 'host' : 'seat:' + seat };
    if (weapon) roll.weapon = weapon;
    if (extra) roll.extraAttack = true;
    if (bonus) roll.bonusId = bonus.id;
    if (parent) {
      roll.parentRoll = parent.id;
      if (mode === 'defense') parent.defenseRoll = roll.id;
    }
    if (defenseCount) roll.defenseCount = defenseCount;
    if (attack) {
      if (mode === 'attack') Object.assign(attack, { stage: 'rolled', roll: roll.id });
      else Object.assign(attack, { stage: 'power', powerRoll: roll.id });
    }
    if (activeAttack && !extra) claimTurn(room, seat);
    battleStats(room)[seat].rolls++;
    room.lastBattleRollId = roll.id;
    room.rolls.unshift(roll);
    if (room.rolls.length > 30) {
      const keep = new Set(roomDice.latestByHero(room.rolls, room.lastBattleRollId));
      const linkedDodges = new Set([...keep].flatMap(entry => entry.mode === 'defense' && entry.parentRoll ? [entry.parentRoll] : []));
      const activeRolls = turn?.bonusAttack || turn?.actions?.attack;
      const oldest = room.rolls.findLastIndex(entry => !keep.has(entry) && !linkedDodges.has(entry.id)
        && entry.id !== activeRolls?.roll && entry.id !== activeRolls?.powerRoll);
      room.rolls.splice(oldest, 1);
    }
  }

  diceResult(kind) {
    if (Object.hasOwn(roomDice.faces, kind)) {
      const face = randomInt(6);
      return { face, symbols: roomDice.faces[kind][face] };
    }
    return { value: 1 + randomInt(kind === 'armor' ? 6 : 10) };
  }

  changeRoll(room, seat, body) {
    const roll = room.rolls.find(entry => entry.id && entry.id === body.roll && entry.seat === seat);
    if (!roll) reject('找不到该英雄的这次投掷。', 409);
    if (!roomDice.canAdjustRoll(roll, room.turn, room.round)) reject('当前无法调整这次攻击或威力投掷。', 409);
    const bonus = room.turn?.bonusAttack;
    if (roll.bonusId && bonus?.id !== roll.bonusId) reject('该次奖励攻击已经结束。', 409);
    if (bonus && ['attack', 'power'].includes(roll.mode) && roll.bonusId !== bonus.id) {
      reject('请先结束当前奖励攻击。', 409);
    }
    const attack = bonus || room.turn?.actions?.attack;
    if (attack && ((roll.id === attack.roll && attack.stage !== 'rolled')
      || (roll.id === attack.powerRoll && attack.stage !== 'power'))) {
      reject('该次投掷的结果已经确认。', 409);
    }
    if (body.type === 'supplement-power') {
      if (!roomDice.canSupplementPower(room, roll)) reject('这次威力投掷已结算或已切换。', 409);
      const kind = body.kind;
      if (!roomDice.modes.power.kinds.includes(kind) || roll.dice.filter(die => die.kind === kind).length >= roomDice.limits[kind]) {
        reject('该颜色威力骰已达上限或类型无效。');
      }
      const result = this.diceResult(kind);
      roll.dice.push({ id: crypto.randomUUID(), kind, ...result, original: result.face, supplemental: true });
      this.promoteRoll(room, roll);
      return;
    }
    if (body.type === 'reroll') {
      if (roll.mode === 'defense') reject('护甲投掷不能重掷。');
      if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > roll.dice.length) reject('请先选齐要重掷的骰子。');
      const dice = [...new Set(body.ids)].map(id => roll.dice.find(die => die.id === id));
      if (!dice.every(roomDice.canReroll)) reject('所选骰子已经重掷、转换或不存在。', 409);
      for (const die of dice) Object.assign(die, this.diceResult(die.kind), { rerolled: true });
      this.promoteRoll(room, roll);
      return;
    }
    const die = roll.dice.find(entry => entry.id === body.die);
    const result = die && roomDice.remainingFace(die);
    if (!result) reject('只能转换威力骰。');
    if (roll.mode === 'defense') reject('护甲投掷只计潜力。');
    const conversions = { potential: ['converted', 1], dot: ['dotConverted', 2] };
    if (!Object.hasOwn(conversions, body.symbol)) reject('未知骰面符号。');
    if (body.useBreak === true) {
      const used = roll.breakUsed || 0;
      if (body.symbol !== 'potential' || !result[1] || !roomDice.canSupplementPower(room, roll)
          || !room.projection?.bpPending || !roomDice.canUseBodyPart(room, seat, room.battleDeck?.bpSeat)
          || used !== body.expectedBreakUsed || used >= (room.pool.break || 0)) reject('没有可用的破势或潜力。', 409);
      roll.breakUsed = used + 1;
    }
    const [field, index] = conversions[body.symbol];
    if (!result[index]) reject('该骰已没有可转换的符号。', 409);
    die[field] = (die[field] || 0) + 1;
    this.promoteRoll(room, roll);
  }

  promoteRoll(room, roll) {
    room.lastBattleRollId = roll.id;
    room.rolls.splice(room.rolls.indexOf(roll), 1);
    room.rolls.unshift(roll);
  }
}


export class BattleDirectory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rooms = env.BATTLE_ROOMS;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL)');
  }

  async fetch(request) {
    if (request.method === 'GET') {
      const entries = this.sql.exec('SELECT data FROM entries ORDER BY updated DESC').toArray();
      const legacy = entries.filter(({ data }) => {
        const entry = JSON.parse(data);
        return entry.open && !entry.squad;
      });
      await Promise.allSettled(legacy.map(async ({ data }) => {
        const { id } = JSON.parse(data);
        const result = await this.rooms.getByName(id).fetch('https://battle-room.internal/retire-legacy', { method: 'POST' });
        if (result.status === 404 || (result.ok && (await result.json()).retired)) {
          this.sql.exec('DELETE FROM entries WHERE id = ? AND data = ?', id, data);
        }
      }));
      return response({ ok: true, rooms: this.sql.exec(
        "SELECT data FROM entries WHERE json_extract(data, '$.open') = 1 AND json_extract(data, '$.squad') = 1 ORDER BY updated DESC LIMIT 100",
      ).toArray().map(row => JSON.parse(row.data)) });
    }
    const entry = await request.json();
    if (!roomIdPattern.test(entry.id || '')) return response({ error: 'Invalid room' }, 400);
    const existing = this.sql.exec('SELECT data FROM entries WHERE id = ?', entry.id).toArray()[0];
    if (existing && (JSON.parse(existing.data).revision ?? -1) > entry.revision) return response({ ok: true });
    this.sql.exec('INSERT OR REPLACE INTO entries VALUES (?, ?, ?)', entry.id, JSON.stringify(entry), Date.now());
    return response({ ok: true });
  }
}
