(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ATO_ROOM_DICE = api;
})(typeof window === 'object' ? window : this, function () {
  const faces = {
    red: [[1,1,0], [1,0,0], [0,1,0], [2,0,1], [1,1,0], [0,0,1]],
    black: [[2,2,1], [2,1,0], [0,1,1], [1,1,0], [2,0,1], [1,1,0]],
    white: [[1,2,1], [2,1,1], [1,1,1], [1,3,0], [2,3,0], [3,2,1]],
  };
  const pipLayouts = [[], [5], [1, 9], [1, 5, 9], [1, 3, 7, 9], [1, 3, 5, 7, 9], [1, 3, 4, 6, 7, 9]];
  const names = { d10: '数字骰', crit: '白色关键骰', red: '红威力骰', black: '黑威力骰', white: '白威力骰', armor: '普通 d6' };
  const limits = { d10: 6, armor: 20, red: 6, black: 4, white: 4 };
  const modes = {
    attack: { name: '攻击', kinds: ['d10'] },
    power: { name: '威力', kinds: ['red', 'black', 'white'], parentMode: 'attack' },
    dodge: { name: '闪避', kinds: ['d10'] },
    defense: { name: '护甲', kinds: ['red', 'black', 'white'], parentMode: 'dodge' },
    check: { name: '检定', kinds: ['d10'] },
    armor: { name: '普通 d6', kinds: ['armor'] },
  };

  function naturalFace(die) {
    const options = Object.hasOwn(faces, die.kind) ? faces[die.kind] : null;
    return options?.[die.face] || die.symbols || null;
  }

  function remainingFace(die) {
    const face = naturalFace(die);
    if (!face) return null;
    const potential = die.converted || 0;
    const dots = die.dotConverted || 0;
    return [face[0] + potential + dots, face[1] - potential, face[2] - dots];
  }

  function faceLabel([power, potential, dot]) {
    return power + ' 威力 · ' + potential + ' 潜力 · ' + dot + ' ●';
  }

  const woundResults = ['未造成伤口', '单次伤口', '二次伤口', '3 个伤口'];

  // Printed AT, ordered by card number within each Cycle I BP deck.
  const printedFields = {
    HEKATON: { I:[2,2,3,3,4,4], II:[5,4,6,5,5,4], III:[6,8,5,6,5,7] },
    LABYRINTHAUROS: { I:[4,2,4,2,3,3], II:[5,6,5,4,5,4], III:[7,8,6,5,5,6] },
    HERMESIAN_PURSUER: { I:[4,5,4,5,4,4], II:[7,6,8,7,8,6], III:[9,11,8,8,8,10] },
    ALPHA_TEMENOS: { I:[4,4,5,5,5,6], II:[7,6,8,8,7,6], III:[8,10,7,7,8,9] },
  };

  function printedField(src) {
    const card = /(?:^|\/)([A-Z_]+)_BP_(I{1,3})_(\d{3})\.jpg$/i.exec(src || '');
    return card && printedFields[card[1].toUpperCase()]?.[card[2].toUpperCase()]?.[Number(card[3]) - 1];
  }

  function powerTotals(roll) {
    return roll.dice.reduce((sum, die) => {
      const face = remainingFace(die);
      if (face) face.forEach((count, index) => { sum[index] += count; });
      return sum;
    }, [0, 0, 0]);
  }

  function rollSummary(roll) {
    const strengths = roll.dice.map(remainingFace).filter(Boolean);
    if (!strengths.length) return roll.dice.map(die => names[die.kind] + ' ' + die.value).join('、');
    if (roll.mode === 'defense') {
      const potential = roll.dice.reduce((sum, die) => sum + (naturalFace(die)?.[1] ?? 0), 0);
      return potential + ' 潜力 · 减免 ' + potential + ' 凶险';
    }
    return faceLabel(powerTotals(roll));
  }

  function responseSource(room, kind) {
    const { turn, projection } = room;
    if (!turn || room.closed) return null;
    const deck = room.deckRevision ?? room.battleDeck?.revision;
    if (kind === 'ai') {
      if (turn.bonusAttack || !['resolve', 'signature-resolve', 'hope-resolve', 'move', 'evade', 'effects', 'after'].includes(turn.aiGuide)) return null;
      const signature = turn.aiSignatureId || turn.aiGuide === 'hope-resolve';
      const src = signature ? projection?.signature : projection?.aiPending && turn.phase === 'apostle' && projection.ai?.src;
      return src && Number.isInteger(turn.aiTarget) ? { kind, seat: turn.aiTarget, label: signature ? '招牌技响应' : '指令技响应',
        key: JSON.stringify([room.round, deck, src, turn.aiGuide, turn.aiSignatureId, turn.aiTarget]) } : null;
    }
    if (kind !== 'bp') return null;
    const attack = turn.bonusAttack || turn.actions?.attack;
    const seat = turn.bonusAttack?.seat ?? turn.seat ?? room.bpSeat ?? room.battleDeck?.bpSeat;
    const settled = attack?.stage === 'cleanup' && attack.powerRoll && attack.powerRoll === room.secondAbility?.roll;
    return Number.isInteger(seat) && projection?.bp?.src && (projection.bpPending || settled) ? { kind, seat,
      label: '部位牌响应', key: JSON.stringify([room.round, deck, projection.bp.src, attack?.roll, settled && room.secondAbility.id]) } : null;
  }

  function canAttackNormally(turn, seat) {
    return !turn || (turn.phase === 'titans' && (turn.seat == null || turn.seat === seat)
      && !turn.finished?.includes(seat));
  }

  function canAdjustRoll(roll, turn, round) {
    return (roll.mode !== 'attack' && roll.mode !== 'power')
      || (roll.round === round && (roll.extraAttack === true || canAttackNormally(turn, roll.seat)));
  }

  function canReroll(die) {
    return Boolean(die?.id && !die.rerolled && !die.converted && !die.dotConverted);
  }

  function faceIndex(die) {
    if (Number.isInteger(die.face)) return die.face;
    return faces[die.kind]?.findIndex(face => face.every((value, index) => value === die.symbols?.[index])) ?? -1;
  }

  function criticalLabel(mode, die) {
    if (die.kind !== 'crit' || die.value !== 10) return '';
    return mode === 'attack' ? '关键命中' : mode === 'dodge' ? '关键闪避' : '';
  }

  function pipMarkup(number) {
    return (pipLayouts[number] || []).map(position => '<span class="room-pip" style="grid-area:'
      + Math.ceil(position / 3) + '/' + ((position - 1) % 3 + 1) + '"></span>').join('');
  }

  function faceMarkup(die, dir, artKind = die.kind) {
    const natural = naturalFace(die);
    const index = faceIndex(die);
    if (natural && index >= 0 && Object.hasOwn(faces, die.kind)) {
      return '<span class="room-die-face room-die-cube is-' + die.kind + '" data-dice-value="' + index + '" role="img" aria-label="' + faceLabel(natural)
        + '"><span class="room-die-pips" style="background-position:' + index % 3 * 50 + '% ' + (index < 3 ? 50 : 100)
        + '%"></span></span>';
    }
    const number = Number(die.value);
    if (!Number.isInteger(number) || number < 1 || number > 10) return '';
    if (die.kind === 'd10' || die.kind === 'crit') {
      return '<img class="room-die-face" data-dice-value="' + number + '" src="' + dir + artKind + '-' + number + '.svg" alt="' + names[die.kind] + ' ' + number + '">';
    }
    if (die.kind !== 'armor' || number > 6) return '';
    return '<span class="room-die-face room-die-cube is-armor" data-dice-value="' + number + '" role="img" aria-label="普通 d6 ' + number
      + '"><span class="room-die-pips">' + pipMarkup(number) + '</span></span>';
  }

  function storyFaces(roll) {
    return roll.values.map(value => ({ value, kind: roll.sides === 6 ? 'armor' : 'd10' }));
  }

  function rollOwner(roll, hostSeat) {
    return roll.by || (roll.seat === hostSeat ? 'host' : 'seat:' + roll.seat);
  }

  function pendingPowerRoll(room, seat) {
    const roll = room.rolls.find(entry => entry.seat === seat && entry.round === room.round && entry.mode === 'power');
    return roll?.bpOutcome === undefined ? roll : undefined;
  }

  function canSupplementPower(room, roll) {
    if (!roll || roll.mode !== 'power' || roll.wounds !== undefined || room.closed || room.turn?.responseWindow
        || room.turn?.aiSignatureId || !canAdjustRoll(roll, room.turn, room.round) || pendingPowerRoll(room, roll.seat)?.id !== roll.id) return false;
    const bonus = room.turn?.bonusAttack;
    if (roll.bonusId !== bonus?.id) return false;
    const attack = bonus || room.turn?.actions?.attack;
    return !attack || (attack.stage === 'power' && attack.powerRoll === roll.id);
  }

  function canUseBodyPart(room, seat, owner) {
    return owner == null || owner === seat || Boolean(pendingPowerRoll(room, seat) && !pendingPowerRoll(room, owner));
  }

  function latestByHero(rolls, latestId) {
    const latest = rolls.find(roll => roll.id && roll.id === latestId);
    const bySeat = new Map();
    for (const roll of latest ? [latest, ...rolls] : rolls) {
      if (!bySeat.has(roll.seat)) bySeat.set(roll.seat, roll);
    }
    return [...bySeat.values()];
  }

  function reactionGroups(roll, heroes, hostSeat) {
    return [
      { value: 'up', icon: '👍', label: '赞同' },
      { value: 'down', icon: '👎', label: '反对' },
    ].map(group => ({
      ...group,
      people: Object.entries(roll.reactions || {}).filter(([, choice]) => choice === group.value)
        .map(([by]) => {
          const seat = by === 'host' ? hostSeat : Number(by.slice(5));
          const hero = roll.reactionPeople?.[by] || heroes[seat];
          return { hero, name: hero?.player || hero?.name || (by === 'host' ? '房主' : '队友') };
        }),
    }));
  }

  return { printedField, powerTotals, faces, names, limits, modes, naturalFace, remainingFace, canReroll, canAttackNormally, canAdjustRoll, faceIndex, faceLabel, rollSummary, woundResults, criticalLabel, pipMarkup, faceMarkup, storyFaces, rollOwner, pendingPowerRoll, canSupplementPower, canUseBodyPart, responseSource, latestByHero, reactionGroups };
});
