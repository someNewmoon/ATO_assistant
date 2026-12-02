const assert = require('node:assert/strict');
const test = require('node:test');
const terrain = require('../../ss/terrain-data.js');
const los = require('../battle_los.js');
const cards = require('../cycle1-target-cards.js');
const targeting = require('../cycle1-targeting.js');

function room(apostle = 'HEKATON') {
  return {
    heroes: Array.from({ length: 4 }, () => ({ condition: 'standing' })),
    priorityTarget: { seat: 3 },
    board: { apostle, level: 1, map: {
      terrain: [],
      pieces: { apostle: { column: 10.5, row: 7.5, facing: 90 },
        titans: [{ column: 12, row: 7 }, { column: 12, row: 8 }, { column: 8, row: 8 }, { column: 2, row: 2 }] },
    } },
  };
}

const suggest = (state, id) => targeting.recommend(state, cards.get(id), terrain, los);

test('all four Cycle I decks and signatures have ordered targeting clauses', () => {
  const bosses = ['HEKATON', 'LABYRINTHAUROS', 'HERMESIAN_PURSUER', 'ALPHA_TEMENOS'];
  const ids = bosses.flatMap(boss => ['I', 'II', 'III'].flatMap(tier => Array.from({ length: 6 }, (_, i) =>
    boss + '_AI_' + tier + '_00' + (i + 1))).concat(boss + '_SIGNATURE_X_001'));
  assert.deepEqual([...cards.ids].sort(), ids.sort());
  for (const id of ids) assert.ok(cards.get(id).lines.length);
  assert.equal(targeting.cardId('/aibp/ps/HEKATON/HEKATON_AI_I_001.jpg?v=3'), 'HEKATON_AI_I_001');
  assert.deepEqual(cards.get('ALPHA_TEMENOS_AI_I_003').lines.map(line => line.text),
    ['范围内的首要目标', '前方范围内最近的泰坦', '视线内最近的泰坦']);
});

test('first applicable clause, eligible priority tiebreak, and explicit player choice', () => {
  const state = room();
  const id = 'HEKATON_AI_I_001';
  assert.deepEqual(suggest(state, id).seats, [0, 1]);
  state.priorityTarget.seat = 1;
  assert.equal(suggest(state, id).seat, 1);
  state.heroes[1].condition = 'dead';
  assert.equal(suggest(state, id).seat, 0);
  state.heroes[0].condition = 'dead';
  assert.equal(suggest(state, id).line, 2);
  assert.equal(suggest(state, id).seat, 2);
});

test('named regions, multi-target selection and the printed signature fallback stay distinct', () => {
  const state = room();
  assert.equal(suggest(state, 'HEKATON_AI_II_003').kind, 'zone');
  assert.deepEqual(suggest(state, 'HEKATON_AI_II_001').seats, [0, 1]);
  state.heroes[0].condition = state.heroes[1].condition = 'dead';
  assert.equal(suggest(state, 'HEKATON_AI_II_001').kind, 'signature');
  assert.ok(cards.get('ALPHA_TEMENOS_AI_III_003').zone);
  assert.equal(suggest(room('ALPHA_TEMENOS'), 'ALPHA_TEMENOS_AI_I_004').line, 1);
});

test('only clauses that request line of sight filter sight-blocked targets', () => {
  const state = room();
  const masked = { ...los, buildLosOverlay: (...args) => {
    const overlay = los.buildLosOverlay(...args);
    return { ...overlay, visible: overlay.visible.filter(cell => cell.c !== 12 || cell.r !== 7) };
  } };
  state.priorityTarget.seat = 0;
  const sightCard = cards.get('HEKATON_AI_I_001');
  const priorityCard = cards.get('HEKATON_AI_I_006');
  assert.equal(targeting.recommend(state, sightCard, terrain, masked).seat, 1);
  assert.equal(targeting.recommend(state, priorityCard, terrain, masked).seat, 0);
});

test('nine Temenos diagrams rotate, clip at board edges and leave the boss footprint empty', () => {
  const anchor = { column: 10, row: 8 };
  const shapes = { I_001: 6, I_002: 6, I_003: 3, I_005: 4, II_003: 8, II_004: 4, III_001: 9, III_003: 72, III_005: 40 };
  for (const [suffix, count] of Object.entries(shapes)) {
    const { zone } = cards.get('ALPHA_TEMENOS_AI_' + suffix);
    for (const facing of [0, 90, 180, 270]) {
      const cells = targeting.zoneCells(zone, anchor, facing, los);
      assert.equal(cells.length, count, suffix);
      assert.ok(cells.every(cell => Math.abs(cell.column - 10) > 1 || Math.abs(cell.row - 8) > 1));
    }
  }
  const { zone } = cards.get('ALPHA_TEMENOS_AI_I_003');
  assert.deepEqual(targeting.zoneCells(zone, anchor, 270, los), [8, 7, 6].map(column => ({ column, row: 8 })));
  assert.equal(targeting.zoneCells(zone, { column: 17, row: 8 }, 90, los).length, 2);
});

test('Temenos targeting uses the zone at the end of legal movement and previews every covered Titan', () => {
  const state = room('ALPHA_TEMENOS');
  state.board.map.pieces.apostle = { column: 9, row: 7, facing: 90 };
  state.board.map.pieces.titans = [{ column: 13, row: 7 }, { column: 12, row: 6 }, { column: 14, row: 7 }, { column: 9, row: 8 }];
  state.heroes[2].condition = 'dead';
  state.priorityTarget.seat = 0;
  const card = cards.get('ALPHA_TEMENOS_AI_I_003');
  const stationary = { ...terrain, getApostleProfile: (...args) => ({ ...terrain.getApostleProfile(...args), speed: 0 }) };
  assert.equal(targeting.recommend(state, card, stationary, los).seat, 0);
  assert.equal(targeting.recommend(state, card, stationary, los).line, 1);
  assert.deepEqual(targeting.zonePreview(state, card, null, los).seats, [0]);
  const route = { finalCenter: { column: 10, row: 7 }, facing: 90 };
  const wide = cards.get('ALPHA_TEMENOS_AI_I_001');
  assert.deepEqual(targeting.zonePreview(state, wide, route, los).seats, [0, 1]);
  assert.ok(!targeting.zonePreview(state, wide, route, los).seats.includes(2));
});

test('AR0589 prefers furthest in front, then furthest in sight, independently of the priority marker', () => {
  const state = room('HERMESIAN_PURSUER');
  const id = 'HERMESIAN_PURSUER_AI_II_005';
  const pieces = state.board.map.pieces;
  pieces.titans = [{ column: 12, row: 7 }, { column: 15, row: 7 }, { column: 10, row: 2 }, { column: 10, row: 4 }];
  state.priorityTarget.seat = 0;
  assert.deepEqual(suggest(state, id), { kind: 'target', seat: 1, line: 1, text: '前方范围内最远的泰坦' });
  state.heroes[0].condition = state.heroes[1].condition = 'dead';
  assert.deepEqual(suggest(state, id), { kind: 'target', seat: 2, line: 2, text: '视线内范围内最远的泰坦' });
  const card = cards.get(id);
  for (const [facing, columns, rows] of [
    [90, [12, 13], [7, 8]], [270, [8, 9], [7, 8]], [0, [10, 11], [9, 10]], [180, [10, 11], [5, 6]],
  ]) {
    const cells = targeting.zoneCells(card.zone, pieces.apostle, facing, los);
    assert.deepEqual(new Set(cells.map(c => c.column + ',' + c.row)), new Set(columns.flatMap(x => rows.map(y => x + ',' + y))));
  }
});
