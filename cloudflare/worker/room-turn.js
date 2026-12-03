import forced from '../../aibp/forced-movement.js';
import guide from '../../aibp/ai-turn-guide.js';
import { ApiError } from './campaign.js';

export function setTurnPhase(room, phase) {
  room.turn = { phase, seat: null, finished: [] };
  if (room.board) {
    delete room.board.titanMoves;
    delete room.board.forcedTitanMoves;
    delete room.board.abilityTitanMoves;
    delete room.board.apostleMovement;
  }
}

export function forcedTitanMove(room, body) {
  return room.turn?.phase === 'apostle' || body.forced === true;
}

export function canClaimTurn(room, seat) {
  const turn = room.turn;
  return turn?.phase === 'titans' && turn.seat === null && !turn.bonusAttack && room.heroes[seat]
    && !turn.responseWindow && !turn.aiSignatureId && room.heroes[seat].condition !== 'dead' && !turn.finished.includes(seat);
}

export function rejectKnockdown(hero) {
  if (hero?.condition === 'down') throw new ApiError(409, '倒地期间无法主动行动或响应。');
}

export function claimTurn(room, seat) {
  if (!canClaimTurn(room, seat)) return;
  room.turn.seat = seat;
  if (room.heroes[seat].condition === 'rising') room.heroes[seat].condition = 'standing';
  if (room.board) room.turn.actions = {};
  delete room.secondAbility;
}

export function finishAiMovement(room) {
  if (room.turn.aiMovement?.pending) throw new ApiError(409, '请先处理并确认本次冲撞。');
  delete room.turn.aiMovement;
  delete room.turn.aiManualMovementEnded;
  if (room.board) delete room.board.apostleMovement;
}

export function attackInProgress(turn) {
  const stage = turn?.actions?.attack?.stage;
  return Boolean(turn?.bonusAttack || (stage && stage !== 'done'));
}

function validAiTarget(room, target) {
  return target === null || (Number.isInteger(target) && room.heroes[target] && room.heroes[target].condition !== 'dead');
}

export function confirmInsertedSignature(room, action, retaliation = false) {
  const { turn } = room;
  const { value, target, signatureId } = action;
  const endStep = guide.stepFor(turn?.aiGuide);
  const apostleEnd = turn?.phase === 'apostle' && ['other', 'ready'].includes(endStep) && !room.projection?.aiPending;
  const fromAi = turn?.phase === 'apostle' && endStep === 'resolve' && room.projection?.aiPending
    && room.projection.ai?.src && action.sourceAi === room.projection.ai.src;
  if (!retaliation && turn?.phase !== 'titans' && !fromAi && !apostleEnd && !(turn?.phase === 'apostle' && turn.aiSignatureId)) {
    throw new ApiError(409, '请在骇物轮末或泰坦回合结算招牌技。');
  }
  if (value === 'signature-begin' && !turn.aiSignatureId) {
    const response = action.bpResponseId && forced.bpResponse(room);
    const attack = turn.bonusAttack || turn.actions?.attack;
    const fromCard = response && response.id === action.bpResponseId && response.seat === action.seat
      && (turn.bonusAttack?.seat ?? turn.seat) === action.seat && turn.phase === 'titans'
      && ['power', 'cleanup'].includes(attack?.stage);
    if (action.bpResponseId && !fromCard) throw new ApiError(409, '部位牌响应已变化，请重新打开。');
    if ((attackInProgress(turn) && !fromCard) || (turn.actions && room.board?.titanMoves?.[turn.seat])) throw new ApiError(409, '请先结束正在结算的移动或作战，再执行招牌技。');
    if (!room.board || !room.projection?.signature) throw new ApiError(409, '本场招牌技尚未同步。');
    if (fromAi) {
      if (turn.aiMovement?.pending || (room.board.apostleMovement && !turn.aiMovement)) throw new ApiError(409, '请先完成指令技的移动与冲撞。');
      turn.signatureReturnAi = { target: turn.aiTarget, movement: turn.aiMovement, manual: turn.aiManualMovementEnded };
      turn.signatureReturnStep = turn.aiGuide;
    }
    finishAiMovement(room);
    if (apostleEnd || (retaliation && turn.phase === 'apostle')) turn.signatureReturnStep = endStep;
    turn.aiSignatureId = action.id;
    turn.aiGuide = 'signature-target';
    delete turn.aiTarget;
    return;
  }
  if (turn.aiSignatureId && signatureId === turn.aiSignatureId && value === turn.aiGuide) {
    if (value === 'signature-target' && validAiTarget(room, target)) {
      turn.aiTarget = target;
      turn.aiGuide = 'signature-resolve';
      return;
    }
    if (value === 'signature-resolve') {
      finishAiMovement(room);
      if (turn.signatureReturnStep) turn.aiGuide = turn.signatureReturnStep;
      else delete turn.aiGuide;
      delete turn.signatureReturnStep;
      delete turn.aiTarget;
      if (turn.signatureReturnAi) {
        const { target, movement, manual } = turn.signatureReturnAi;
        turn.aiTarget = target;
        if (movement) turn.aiMovement = movement;
        if (manual) turn.aiManualMovementEnded = manual;
        delete turn.signatureReturnAi;
      }
      delete turn.aiSignatureId;
      return;
    }
  }
  throw new ApiError(409, '当前招牌技步骤已变化，请核对后继续。');
}

function confirmAiStep(room, actor, action) {
  const { turn } = room;
  if (actor.role !== 'host') throw new ApiError(403, '骇物行动由房主确认。');
  if (action.value === 'signature-begin' || guide.isInsertedSignature(action.value)) return confirmInsertedSignature(room, action);
  if (turn?.phase !== 'apostle' || !guide.bosses.includes(room.board?.apostle)) {
    throw new ApiError(409, '当前骇物轮次无法使用逐步结算。');
  }
  const step = guide.stepFor(turn.aiGuide);
  const pending = room.projection?.aiPending;
  const { value, target } = action;
  if (value === 'begin' && !step) {
    turn.aiGuide = pending ? 'target' : 'start';
    return;
  }
  if (value === 'start' && step === 'start') {
    turn.aiGuide = pending ? 'target' : 'draw';
    return;
  }
  if (value === 'extra' && step === 'other') {
    delete turn.aiTarget;
    turn.aiGuide = pending ? 'target' : 'draw';
    return;
  }
  if (value === 'hope' && step === 'other' && !pending && room.projection?.hopeEnds) {
    delete turn.aiTarget;
    turn.aiGuide = 'hope-target';
    return;
  }
  if (value === step && ['target', 'hope-target'].includes(step)
      && validAiTarget(room, target)) {
    turn.aiTarget = target;
    turn.aiGuide = step === 'target' ? 'resolve' : 'hope-resolve';
    return;
  }
  if (value === 'resolve' && step === 'resolve' && !pending) {
    finishAiMovement(room);
    turn.aiGuide = 'other';
    delete turn.aiTarget;
    return;
  }
  if (value === 'hope-resolve' && step === 'hope-resolve' && !pending) {
    finishAiMovement(room);
    turn.aiGuide = 'ready';
    delete turn.aiTarget;
    return;
  }
  throw new ApiError(409, '当前步骤、目标或指令技牌面已变化，请核对后继续。');
}

function finishTurn(room) {
  const { turn, board } = room;
  const seat = turn.seat;
  const hero = room.heroes[seat];
  if (hero.condition === 'down' && hero.knockdownRound !== room.round) hero.condition = 'rising';
  delete hero.knockdownRound;
  turn.finished.push(seat);
  turn.seat = null;
  delete turn.actions;
  if (board?.titanMoves) delete board.titanMoves[seat];
  if (room.secondAbility?.seat === seat) delete room.secondAbility;
}

export function finishSpentTurn(room) {
  const { turn, board } = room;
  if (turn?.phase !== 'titans' || !Number.isInteger(turn.seat) || turn.responseWindow || turn.bonusAttack
      || turn.aiSignatureId || turn.actions?.hold || board?.abilityTitanMoves?.[turn.seat]
      || !turn.actions?.movementUsed || turn.actions.attack?.stage !== 'done') return;
  finishTurn(room);
}

export function actionName(value) {
  if (typeof value !== 'string') throw new ApiError(400, '请填写牌面能力名称。');
  const label = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (!label || label.length > 64) throw new ApiError(400, '请填写 1 至 64 个字符的能力名称。');
  return { label, key: label.replace(/\s/g, '').toLowerCase() };
}

export function recordAbility(list, seat, value) {
  const entry = actionName(value);
  if (list.some(item => item.seat === seat && item.key === entry.key)) {
    throw new ApiError(409, '该泰坦已在本次结算中使用同名能力。');
  }
  if (list.length >= 64) throw new ApiError(409, '本次能力记录已达上限。');
  list.push({ seat, ...entry });
}

export function applyTurn(room, actor, action) {
  if (actor.role === 'viewer') throw new ApiError(403, '投屏只能查看回合。');
  const { turn, round } = room;
  const { seat, type, value } = action;
  if (action.round !== round || action.phase !== (turn?.phase ?? null)) throw new ApiError(409, '轮次已更新，请重试。');
  const bonusSignature = type === 'ai-guide' && (value === 'signature-begin' && action.bpResponseId || turn?.aiSignatureId && guide.isInsertedSignature(value));
  if (turn?.bonusAttack && !bonusSignature) throw new ApiError(409, '请先结束当前奖励攻击。');
  if (type === 'ai-guide') return confirmAiStep(room, actor, action);
  if (type === 'turn-phase') {
    if (actor.role !== 'host') throw new ApiError(403, '轮次由房主切换。');
    const step = guide.stepFor(turn?.aiGuide);
    if (step && (room.projection?.aiPending
      || (step !== 'ready' && !(step === 'other' && !room.projection?.hopeEnds)))) {
      throw new ApiError(409, '请先完成骇物轮次的逐步结算。');
    }
    if ((!turn && ['apostle', 'titans'].includes(value)) || (turn?.phase === 'apostle' && value === 'titans')) {
      setTurnPhase(room, value);
      return;
    }
    throw new ApiError(409, '当前无法切换轮次。');
  }
  if (!Number.isInteger(seat) || (actor.role === 'player' && actor.seat !== seat)) {
    throw new ApiError(403, '只能操作自己的英雄回合。');
  }
  if (type === 'turn-take' && canClaimTurn(room, seat)) {
    claimTurn(room, seat);
    return;
  }
  if (type === 'turn-finish' && turn?.phase === 'titans' && turn.seat === seat) {
    if (turn.actions?.hold) throw new ApiError(409, '请先处理已登记的牌面待办。');
    if (attackInProgress(turn) || (turn.actions && (room.board?.titanMoves?.[seat] || room.board?.abilityTitanMoves?.[seat])) || turn.aiSignatureId) {
      throw new ApiError(409, '请先结束正在结算的移动、作战或招牌技。');
    }
    finishTurn(room);
    return;
  }
  throw new ApiError(409, '该回合已被认领、已经结束，或当前是骇物轮次。');
}

const undoableTurnActions = new Set([
  'turn-phase', 'turn-take', 'turn-finish', 'ai-guide', 'ai-request', 'ai-guide-discard',
  'board-ai-route', 'board-ai-trample-confirm', 'board-apostle-move', 'board-apostle-end',
]);

export function captureTurnUndo(room, actor, action) {
  if (actor.role !== 'host' || !undoableTurnActions.has(action.type)) return null;
  if (action.type === 'ai-request' && !room.turn?.aiGuide && action.guidedDraw !== 'begin') return null;
  const fields = ['turn', 'board'];
  if (action.type === 'ai-request' || action.type === 'ai-guide-discard') fields.push('battleDeck', 'projection');
  if (action.type === 'turn-take') fields.push('secondAbility');
  if (['turn-take', 'turn-finish'].includes(action.type)) fields.push('heroes');
  return { revision: room.revision + 1, fields: structuredClone(Object.fromEntries(fields.map(key => [key, room[key]]))) };
}

export function canUndoTurn(room) {
  return Boolean(room.turnUndo && room.turnUndo.revision === room.revision);
}

export function undoTurn(room, actor, action) {
  if (actor.role !== 'host') throw new ApiError(403, '轮次操作由房主撤回。');
  if (!canUndoTurn(room) || action.revision !== room.revision) {
    throw new ApiError(409, '战斗状态已更新，无法安全撤回上一步。');
  }
  const { fields } = room.turnUndo;
  if (fields.battleDeck) {
    fields.battleDeck.revision = room.battleDeck.revision + 1;
    fields.battleDeck.operation = action.id;
  }
  if (fields.board && fields.board.layoutRevision !== room.board?.layoutRevision) {
    fields.board.layoutRevision = (room.board?.layoutRevision ?? -1) + 1;
  }
  Object.assign(room, fields);
}
