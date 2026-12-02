import statusCards from '../../aibp/room-status-cards.js';
import { ApiError } from './campaign.js';
import { priorityTarget } from './board.js';

export function setHeroCondition(room, seat, condition) {
  const hero = room.heroes[seat];
  if (condition === 'down' && hero.condition !== 'down' && room.turn?.phase === 'titans' && room.turn.seat === seat) {
    hero.knockdownRound = room.round;
  } else if (condition !== 'down') delete hero.knockdownRound;
  hero.condition = condition;
  if (condition === 'dead') {
    if (room.turn?.seat === seat && !room.turn.responseWindow) {
      room.turn.seat = null;
      delete room.turn.actions;
    }
    if (room.board?.titanMoves) delete room.board.titanMoves[seat];
    if (room.board?.abilityTitanMoves) delete room.board.abilityTitanMoves[seat];
    if (room.board?.forcedTitanMoves) delete room.board.forcedTitanMoves[seat];
    if (room.board?.lastTitanMove?.seat === seat) delete room.board.lastTitanMove;
  }
  room.priorityTarget = priorityTarget(room);
}

export function changeStatusCard(room, seat, id, operation, confirmDeath = false) {
  const { cards, held, gainResult } = statusCards;
  if (!Object.hasOwn(cards, id)) throw new ApiError(400, '未知状态卡牌。');
  const hero = room.heroes[seat];
  const { family, boss } = cards[id];
  const current = held(hero)[family];
  if (operation === 'discard') {
    if (current !== id) throw new ApiError(409, '这张状态牌已变化。');
    if (family === 'knockdown') setHeroCondition(room, seat, 'standing');
    else if (family === 'impaled') hero.impaled = false;
    else delete hero.statusCards[family];
    return '弃除' + cards[id].name;
  }
  if (operation === 'flip' && current === id && cards[id].flip && hero.condition !== 'dead') {
    const face = cards[id].flip;
    if (family === 'knockdown') setHeroCondition(room, seat, face);
    else hero.statusCards[family] = face;
    return '翻至' + cards[face].name;
  }
  if (operation !== 'gain' || hero.condition === 'dead' || (boss && (room.board?.apostle || room.tableBoss) !== boss)) {
    throw new ApiError(400, '当前泰坦无法获得或翻转这张状态卡牌。');
  }
  const result = gainResult(hero, id);
  if (result.duplicate) return '已持有' + cards[result.id].name + '，未重复放置';
  if (result.death) {
    if (!confirmDeath) throw new ApiError(409, '此状态牌的重复获得会导致死亡，请按牌面确认。');
    setHeroCondition(room, seat, 'dead');
    return '重复获得' + cards[id].name + ' · 按牌面记录死亡';
  }
  if (family === 'knockdown') setHeroCondition(room, seat, result.id);
  else if (family === 'impaled') hero.impaled = true;
  else (hero.statusCards ||= {})[family] = result.id;
  return (current ? '翻至' : '获得') + cards[result.id].name;
}
