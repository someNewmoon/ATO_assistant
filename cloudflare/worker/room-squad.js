import { storyScanFilename, storyScanPrefix } from './story-scans.js';
import inventory from '../../technology/gear-inventory.js';
import gearParts from '../../technology/gear_part_labels.json';
import heroCatalog from '../../hero/hero-catalog.js';
import { ApiError } from './campaign.js';
import { priorityTarget, setupRoomBoard } from './board.js';
import { createTrauma } from './room-trauma.js';
import { roomProjection } from './room-projection.js';
import { prepareRoomDeck, roomDeckProjection } from './room-deck.js';
import { setTurnPhase } from './room-turn.js';

const skills = { courage: '勇气', wisdom: '智慧', will: '意志', endurance: '耐力', cunning: '狡黠', fury: '力量' };
const fail = (message, status = 400) => { throw new ApiError(status, message); };
const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

export function createSquad(record, roster, language, cycle, gearName) {
  const arsenal = inventory.normalize(record.arsenal);
  const titans = inventory.loadoutTitans(record).map(titan => ({
    id: String(titan.id), name: text(titan.name, 80), ...inventory.titanTypeFields(titan),
    count: Math.max(1, Math.min(999, Number(titan.count) || 1)), crippled: Boolean(titan.crippled),
    ...(Object.hasOwn(titan, 'panelId') && { panelId: text(titan.panelId, 40) }),
    ...inventory.titanPatternFields(titan),
    traumaTrack: inventory.traumaTrack(titan.traumaTrack),
  }));
  const rosterLabels = roster.map(hero => ({ id: hero.id, name: heroCatalog.heroDisplayName(hero), argonaut: hero.argonaut }));
  const validIds = new Set(roster.map(hero => hero.id));
  const loadouts = Object.fromEntries(Object.entries(record.loadouts || {}).filter(([id]) => validIds.has(id)).map(([id, loadout]) => {
    const kit = inventory.normalizeLoadout(loadout);
    kit.titanId = inventory.titanIdFor(record, kit.titanId);
    return [id, kit];
  }));
  const gearNames = Object.fromEntries([...new Set([...Object.keys(arsenal), ...Object.values(loadouts).flatMap(kit => Object.keys(kit.gear))])]
    .filter(key => !key.startsWith('T:')).map(key => [key, gearName(key)]));
  return { phase: 'story', cycle, language,
    battleNumber: 0, hostSeat: null, checks: [], campaignLoadouts: structuredClone(loadouts), stock: { arsenal, titans, loadouts, bossLoadouts: record.bossLoadouts || {}, roster: rosterLabels }, gearNames };
}

export function syncCampaignStock(room, fresh) {
  if (!fresh || room.squad.phase === 'battle') return false;
  const squad = room.squad;
  const latest = inventory.encounterLoadouts(fresh.stock, squad.prepBoss);
  const baseline = squad.campaignLoadouts;
  const merged = { ...latest };
  for (const { id } of room.heroes) {
    const draft = squad.stock.loadouts[id];
    if (!draft) continue;
    const unchanged = baseline && JSON.stringify(latest[id]) === JSON.stringify(baseline[id]);
    if (unchanged || (!baseline && !Object.hasOwn(latest, id))) {
      // A draft may still reserve gear removed from the campaign arsenal.
      const gear = Object.fromEntries(Object.entries(draft.gear || {}).flatMap(([gearId, count]) => {
        const kept = fresh.stock.arsenal?.[gearId]?.quantity > 0
          ? count : Math.min(count, latest[id]?.gear?.[gearId] || 0);
        return kept ? [[gearId, kept]] : [];
      }));
      merged[id] = { ...draft, gear };
    }
  }
  const names = { ...fresh.gearNames };
  for (const kit of Object.values(merged)) {
    for (const id of Object.keys(kit.gear || {})) names[id] ??= squad.gearNames[id] || id;
  }
  const stock = { ...fresh.stock, generalLoadouts: fresh.stock.loadouts, loadouts: merged };
  const changed = JSON.stringify(stock) !== JSON.stringify(squad.stock)
    || JSON.stringify(names) !== JSON.stringify(squad.gearNames)
    || JSON.stringify(latest) !== JSON.stringify(baseline);
  if (changed) {
    room.heroes.forEach(({ id }, seat) => {
      if (squad.ready?.[seat] && kitSignature(merged[id]) !== squad.ready[seat]) delete squad.ready[seat];
    });
    Object.assign(squad, { stock, gearNames: names, campaignLoadouts: latest });
  }
  return changed;
}

export function selectPrepBoss(squad, boss) {
  if ((squad.prepBoss || '') === boss) return;
  const stock = squad.stock;
  stock.generalLoadouts ||= { ...stock.loadouts };
  stock.loadouts = inventory.encounterLoadouts({ ...stock, loadouts: stock.generalLoadouts }, boss);
  squad.campaignLoadouts = structuredClone(stock.loadouts);
  squad.prepBoss = boss;
  delete squad.ready;
}

export function squadSkills(hero) {
  const base = hero.baseSkills || hero.skills || {};
  const totals = Object.fromEntries(Object.keys(skills).map(key => [key, Math.max(0, Math.min(100, Number.parseInt(base[key], 10) || 0))]));
  for (const card of heroCatalog.mnemosCards(hero)) {
    const keys = card.fated ? card.skills || [card.skill] : [card.skill1, card.skill2];
    for (const key of keys) if (Object.hasOwn(totals, key)) totals[key] += card.fated ? -1 : 1;
  }
  return totals;
}

export function squadStats(raw) {
  return Object.fromEntries(['danger', 'fate', 'rage'].map(key => [
    key, Math.max(0, Math.min(999, Number.parseInt(raw?.[key] ?? (key === 'rage' && raw?.fury), 10) || 0)),
  ]));
}

export function latestBattleRoll(room) {
  return room.rolls?.find(roll => roll.id === room.lastBattleRollId) || room.rolls?.[0] || null;
}

export function roomGearCategory(id) {
  return gearParts.labels[inventory.baseGearId(id).replace(/^1x/, '').toUpperCase()] || 'other';
}

const kitSignature = kit => JSON.stringify(inventory.normalizeLoadout(kit));

export function squadView(room, actor) {
  const squad = room.squad;
  if (!squad) return null;
  const { phase, cycle, language, battleNumber, hostSeat, checks, story, stock, gearNames } = squad;
  const result = { phase, cycle, language, prepBoss: squad.prepBoss || '', battleNumber, hostSeat, checks, recap: squad.recap,
    ...(actor.role === "host" && squad.voyage && { voyage: squad.voyage }), lastBattleRoll: latestBattleRoll(room) || squad.lastBattleRoll || null };
  if (actor.role === 'viewer' || actor.role === 'host') result.story = story;
  if (actor.role === 'host' && room.owner) {
    result.lootTarget = { accountId: room.owner.account, userId: room.owner.profile, activeCycle: cycle };
  }
  if (actor.role === 'host' || actor.role === 'player') {
    result.loadouts = room.heroes.map(hero => inventory.normalizeLoadout(stock.loadouts[hero.id]));
    result.dedicatedKits = room.heroes.map(hero => Boolean(stock.bossLoadouts?.[squad.prepBoss]?.[hero.id]));
    result.titans = stock.titans;
    if (phase === 'prep') result.ready = room.heroes.map((hero, seat) =>
      Boolean(hero.player && squad.ready?.[seat] === kitSignature(stock.loadouts[hero.id])));
    const roster = new Map(Object.keys(stock.loadouts).map(id => [id, { id, name: '其他英雄' }]));
    for (const { id, name, argonaut } of [...(stock.roster || []), ...room.heroes]) roster.set(id, { id, name, argonaut });
    const reservations = inventory.gearReservations(stock, [...roster.values()]);
    result.gear = Object.entries(gearNames).map(([id, name]) => ({ id, name, category: roomGearCategory(id), count: stock.arsenal[id]?.quantity || 0, holders: reservations.get(id) || [] }));
  }
  return result;
}

function cleanStory(raw) {
  if (!raw || typeof raw !== 'object') fail('没有可投屏的剧情。');
  const story = Object.fromEntries(['id', 'title', 'bookTitle', 'bookId', 'entryKey', 'section'].map(key => [key, text(raw[key], 240)]));
  if (typeof raw.chapterKey === 'string' && /^[a-z0-9-]{1,100}$/.test(raw.chapterKey)) story.chapterKey = raw.chapterKey;
  story.text = text(raw.text, 24000);
  story.fallbackText = text(raw.fallbackText, 24000);
  story.images = Array.isArray(raw.images) ? raw.images.filter(src => typeof src === 'string' && (
    (src.startsWith(storyScanPrefix) && storyScanFilename.test(src.slice(storyScanPrefix.length)))
    || (/^\/story\/data\/ato-storybook-key-scans\/[\w%./-]+\.(?:jpg|jpeg|webp|png)$/i.test(src)
      && !src.includes('..') && src.length < 500)
  )).slice(0, 4) : [];
  story.imagesOnly = raw.imagesOnly === true && story.images.length > 0;
  const media = raw.mixedMedia;
  if (media?.schema === 1 && /^c[1-5]$/.test(media.bookId) && ['official','fan'].includes(media.variant)) {
    story.mixedMedia = { schema: 1, bookId: media.bookId, variant: media.variant, entryKey: text(media.entryKey, 240) };
  }
  if (!story.text && !story.fallbackText && !story.images.length) fail('没有可投屏的剧情。');
  return story;
}

function refreshCombatKit(room, campaignStats) {
  const { stock, gearNames } = room.squad;
  for (const hero of room.heroes) {
    const kit = inventory.normalizeLoadout(stock.loadouts[hero.id]);
    const titan = inventory.loadoutTitan(stock.titans.find(entry => entry.id === kit.titanId), kit.titanPanelId);
    hero.titan = titan ? {
      name: titan.name, ...inventory.titanTypeFields(titan), panelId: titan.panelId, crippled: titan.crippled,
      traumaTrack: inventory.loadoutTraumaTrack(titan, kit),
      patternIds: inventory.loadoutPatterns(titan, kit, room.squad.cycle).map(pattern => pattern.id),
    } : null;
    delete hero.patternCards;
    hero.gear = Object.entries(kit.gear).map(([id, count]) => ({ id, name: gearNames[id] || id, count, used: 0 }));
    const values = squadStats(hero.storyStats);
    if (campaignStats && Object.hasOwn(campaignStats, hero.id)) {
      const latest = squadStats(campaignStats[hero.id]);
      const baseline = room.squad.campaignStats?.[hero.id];
      for (const key of Object.keys(values)) {
        // An unchanged campaign value must not undo a squad edit or the previous battle reset.
        if (baseline ? baseline[key] !== latest[key] : !room.squad.battleNumber) values[key] = latest[key];
      }
      (room.squad.campaignStats ||= {})[hero.id] = latest;
    }
    hero.storyStats = values;
    hero.stats = { ...values };
    if (kit.storyModifiers) hero.storyModifiers = { ...kit.storyModifiers };
    else delete hero.storyModifiers;
    delete hero.markers;
    delete hero.statusCards;
    delete hero.impaled;
    delete hero.knockdownRound;
    hero.condition = 'standing';
    hero.mnemos = hero.mnemos.map(({ state, ...card }) => card);
  }
}

function sameTitanPanel(titan, kit, other) {
  return Boolean(titan) && kit.titanId === other.titanId
    && inventory.loadoutTitan(titan, kit.titanPanelId).panelId === inventory.loadoutTitan(titan, other.titanPanelId).panelId;
}

export function applySquad(room, actor, body, randomInt, savedTrauma) {
  const squad = room.squad;
  if (!squad) fail('此房间不是常驻小队。', 409);
  const host = actor.role === 'host';
  if (['squad-phase','squad-start','squad-loot','squad-story','squad-host-seat','squad-remove-player','squad-disband'].includes(body.type) && !host) fail('只有房主可以操作。', 403);

  if (body.type === 'squad-prep-boss') {
    if (!host) fail('只有房主可以选择备战骇物。', 403);
    if (squad.phase !== 'prep' || squad.battleNumber !== body.battleNumber || !/^[A-Z][A-Z0-9_]{0,63}$/.test(body.boss || ''))
      fail('请在当前备战中选择骇物。', 409);
    selectPrepBoss(squad, body.boss);
    return;
  }
  if (body.type === 'squad-disband') {
    room.closed = true;
    room.publicLobby = false;
    return;
  }
  if (body.type === 'squad-phase') {
    if (squad.phase === 'battle' || !['story','prep'].includes(body.phase)) fail('请先结束当前战斗。', 409);
    if (body.phase === 'prep' && squad.recap?.lootStatus === 'recording') {
      fail('请先完成上场战利品入账。', 409);
    }
    if (squad.phase !== body.phase) delete squad.ready;
    if (body.phase === 'story') selectPrepBoss(squad, '');
    squad.phase = body.phase;
    return;
  }
  if (body.type === 'squad-loot') {
    const recap = squad.recap;
    if (squad.phase !== 'story' || !recap || body.battleNumber !== recap.battleNumber
        || body.battleNumber !== squad.battleNumber) fail('此战斗已切换，请重新打开复盘。', 409);
    const legacy = !squad.voyage && !recap.lootVersion;
    if (['legacy-posted', 'legacy-unposted', 'legacy-receipt'].includes(body.status)) {
      if (!legacy) fail('仅旧小队复盘需要核对历史入账。', 409);
      const current = recap.lootStatus;
      if (body.status === 'legacy-receipt' && [undefined, 'loot', 'recording', 'legacy-posted'].includes(current)) {
        recap.lootStatus = 'loot';
        return;
      }
      if (body.status === 'legacy-posted' && (current === 'legacy-posted' || (!current && !recap.legacyLootReviewed))) {
        recap.lootStatus = 'legacy-posted';
        return;
      }
      if (body.status === 'legacy-unposted' && !current) {
        recap.legacyLootReviewed = true;
        return;
      }
      fail('此场旧账已由另一页面处理，请刷新复盘。', 409);
    }
    if (legacy && !recap.legacyLootReviewed && !recap.lootStatus) fail('请先核对旧版战利品是否已经入账。', 409);
    if (!['skip', 'recording', 'loot'].includes(body.status)) fail('战利品结算状态无效。');
    const current = recap.lootStatus;
    if (current === body.status || (current === 'loot' && body.status === 'recording')) return;
    if ((current === undefined && ['skip', 'recording'].includes(body.status))
        || (current === 'recording' && body.status === 'loot')) {
      recap.lootStatus = body.status;
      return;
    }
    fail('战利品已结算或正在入账，请刷新复盘。', 409);
  }
  if (body.type === 'squad-story') {
    if (squad.phase !== 'story') fail('请先切回读剧情。', 409);
    squad.story = cleanStory(body.story);
    return;
  }
  if (body.type === 'squad-start') {
    if (squad.phase !== 'prep' || body.battleNumber !== squad.battleNumber) fail('请先进入备战，或刷新小队状态。', 409);
    const board = setupRoomBoard(body.board, room.heroes.length);
    if (squad.prepBoss && squad.prepBoss !== board.apostle) fail('备战目标已变化，请重新核对配装。', 409);
    selectPrepBoss(squad, board.apostle);
    const missing = room.heroes.filter(hero => {
      const kit = squad.stock.loadouts[hero.id];
      return kit?.titanId && !squad.stock.titans.some(titan => titan.id === kit.titanId);
    });
    if (missing.length) fail('请重新选定泰坦：' + missing.map(hero => hero.name).join('、'), 409);
    const selected = room.heroes.map(hero => squad.stock.loadouts[hero.id]).filter(Boolean);
    for (const [id, name] of Object.entries(squad.gearNames)) {
      const count = selected.reduce((sum, kit) => sum + (kit.gear?.[id] || 0), 0);
      const available = squad.stock.arsenal?.[id]?.quantity || 0;
      if (count > available) {
        const holders = room.heroes.filter(hero => squad.stock.loadouts[hero.id]?.gear?.[id])
          .map(hero => hero.name + ' ×' + squad.stock.loadouts[hero.id].gear[id]);
        fail('装备库存不足：' + name + '（已配 ' + count + ' 件，库存 ' + available + ' 件，持有者 ' + holders.join('、') + '）。请返回备战调整配装。', 409);
      }
    }
    for (const titan of squad.stock.titans) {
      if (selected.filter(kit => kit.titanId === titan.id).length > titan.count) {
        fail('请调整超出库存的泰坦：' + titan.name, 409);
      }
    }
    room.battleGoal = text(body.goal, 1200);
    delete room.bpRequest;
    delete room.secondAbility;
    if (savedTrauma) squad.cycle = savedTrauma.cycle;
    const trauma = createTrauma(squad.cycle, body.tutorial === true && squad.cycle === 'c1', randomInt, savedTrauma?.configuration);
    if (latestBattleRoll(room)) squad.lastBattleRoll = latestBattleRoll(room);
    refreshCombatKit(room, savedTrauma?.storyStats);
    room.priorityTarget = priorityTarget({ heroes: room.heroes });
    room.activity = [];
    delete room.battleStats;
    delete room.boardPing;
    const battleDeck = prepareRoomDeck(body.deck, board.apostle);
    const projection = roomProjection(body.projection, board.apostle);
    Object.assign(room, { board, trauma, battleDeck, projection: battleDeck ? roomDeckProjection(battleDeck, projection) : projection, round: 1,
      rolls: [], lastBattleRollId: null, argoAbilities: {}, pool: Object.fromEntries(Object.keys(room.pool).map(key => [key, 0])) });
    setTurnPhase(room, 'apostle');
    if (typeof body.voyage === 'string' && /^[0-9a-f-]{36}$/.test(body.voyage)) squad.voyage = body.voyage;
    else delete squad.voyage;
    delete squad.ready;
    squad.phase = 'battle';
    squad.battleNumber++;
    return;
  }

  const seat = body.seat;
  const hero = Number.isInteger(seat) ? room.heroes[seat] : null;
  if (!hero) fail('请选择一个英雄。');
  if (body.type === 'squad-remove-player') {
    if (!room.secrets.players[seat] || squad.hostSeat === seat) fail('这个席位没有可移除的队员。', 409);
    if (squad.ready) delete squad.ready[seat];
    room.secrets.players[seat] = null;
    hero.player = '';
    return;
  }
  if (body.type === 'squad-host-seat') {
    if (squad.phase === 'battle' || (room.secrets.players[seat] && body.reclaim !== true)) {
      fail('该席位已认领，或当前无法认领。', 409);
    }
    if (squad.hostSeat !== null && squad.hostSeat !== seat) room.heroes[squad.hostSeat].player = '';
    if (squad.ready && squad.hostSeat !== seat) {
      delete squad.ready[squad.hostSeat];
      delete squad.ready[seat];
    }
    room.secrets.players[seat] = null;
    squad.hostSeat = seat;
    hero.player = text(body.player, 32) || room.owner?.account || '房主';
    return;
  }
  if ((host ? squad.hostSeat : actor.seat) !== seat) fail('只能操作自己认领的英雄。', 403);

  if (body.type === 'squad-ready') {
    if ((body.boss || '') !== (squad.prepBoss || '')) fail('备战目标已变化，请核对后重新确认。', 409);
    if (squad.phase !== 'prep') fail('请先进入备战。', 409);
    if (typeof body.ready !== 'boolean') fail('准备状态无效。');
    const kit = kitSignature(squad.stock.loadouts[hero.id]);
    if (body.ready && kitSignature(body.base) !== kit) fail('配装已变化，请核对保存后的装备。', 409);
    if (body.ready) (squad.ready ||= {})[seat] = kit;
    else if (squad.ready) delete squad.ready[seat];
    return;
  }
  if (body.type === 'squad-kit') {
    if (squad.phase === 'battle') fail('请在读剧情或备战时更改配装。', 409);
    if ((body.boss || '') !== (squad.prepBoss || '')) fail('备战目标已变化，请重新核对配装。', 409);
    const { stock } = squad;
    const current = inventory.normalizeLoadout(stock.loadouts[hero.id]);
    const next = inventory.normalizeLoadout({
      ...body.kit, player: current.player, ...(squad.prepBoss && { storyModifiers: current.storyModifiers }),
      ...Object.fromEntries(Object.keys(inventory.PATTERN_FIELDS).map(field => [
        field, body.kit?.titanId === current.titanId ? current[field] : undefined,
      ])),
    });
    const titan = stock.titans.find(entry => entry.id === next.titanId);
    if (next.titanId && !titan) fail('军械库中没有这个泰坦。');
    if (sameTitanPanel(titan, next, current) && current.traumaTrack) next.traumaTrack = current.traumaTrack;
    else delete next.traumaTrack;
    for (const [id, count] of Object.entries(next.gear)) {
      if (!Object.hasOwn(squad.gearNames, id) || count > 99) fail('装备或数量无效。');
    }
    const roster = [...new Set([...Object.keys(stock.loadouts), ...room.heroes.map(item => item.id)])].map(id => ({ id }));
    try {
      const updated = inventory.saveLoadout(stock, roster, hero.id, body.base, next);
      if (updated) {
        squad.stock = updated;
        if (squad.ready) delete squad.ready[seat];
      }
      const saved = squad.stock.loadouts[hero.id] || next;
      if (squad.prepBoss) {
        const plans = squad.stock.bossLoadouts ||= {};
        (plans[squad.prepBoss] ||= {})[hero.id] = { ...saved };
        delete plans[squad.prepBoss][hero.id].storyModifiers;
      } else if (squad.stock.generalLoadouts) squad.stock.generalLoadouts[hero.id] = saved;
    } catch (error) { fail(error.message, 409); }
    return;
  }
  if (body.type === 'squad-stat' || body.type === 'squad-reroll') {
    if (squad.phase === 'battle') fail('请返回读剧情或备战。', 409);
    const values = squadStats(hero.storyStats);
    if (body.type === 'squad-stat') {
      if (!Object.hasOwn(values, body.key) || ![-1, 1].includes(body.delta)) fail('数值调整无效。');
      const next = values[body.key] + body.delta;
      if (next < 0 || next > 999) fail('数值已到上限或下限。', 409);
      values[body.key] = next;
    } else {
      const latest = squad.checks.find(item => item.seat === seat);
      if (!latest || latest.id !== body.roll || latest.target === null || latest.replaces) fail('只能对自己的最近一次检定重掷一次。', 409);
      if (values.fate >= 999) fail('命运已到上限。', 409);
      values.fate++;
      const die = randomInt(10) + 1;
      const sum = die + latest.bonus + latest.modifier;
      const success = die === 10 || (die !== 1 && sum >= latest.target);
      squad.checks = [{ ...latest, id: body.id, replaces: latest.id, values: [die], sum, success, at: Date.now() },
        ...squad.checks.filter(item => item.id !== latest.id)].slice(0, 30);
    }
    hero.storyStats = values;
    return;
  }
  if (body.type === 'squad-roll') {
    if (squad.phase === 'battle') fail('战斗中请在战斗室掷骰。', 409);
    const { sides, count, skill, target, modifier } = body;
    if (![6,10].includes(sides) || !Number.isInteger(count) || count < 1 || count > 6) fail('骰子数量或种类无效。');
    const check = target !== null;
    if (check && (sides !== 10 || count !== 1 || !Number.isInteger(target) || target < 1 || target > 99
      || (skill && !Object.hasOwn(skills, skill)) || !Number.isInteger(modifier) || Math.abs(modifier) > 99)) fail('检定参数无效。');
    const values = Array.from({ length: count }, () => randomInt(sides) + 1);
    const bonus = check && skill ? hero.skills[skill] : 0;
    const sum = values.reduce((total, value) => total + value, 0) + bonus + (check ? modifier : 0);
    const success = check ? values[0] === 10 || (values[0] !== 1 && sum >= target) : null;
    squad.checks = [{ id: body.id, seat, hero: hero.name, sides, values, skill: check ? skills[skill] || '' : '',
      bonus, modifier: check ? modifier : 0, target, sum, success, at: Date.now() }, ...squad.checks].slice(0, 30);
    return;
  }
  fail('未知的小队操作。');
}
