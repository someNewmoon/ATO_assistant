(() => {
  const root = document.getElementById('battleRoom');
  const toggle = document.getElementById('battleRoomToggle');
  const content = root.querySelector('[data-room-content]');
  const summary = root.querySelector('[data-room-summary]');
  const status = root.querySelector('[role="status"]');
  const params = new URLSearchParams(location.search);
  const fragment = new URLSearchParams(location.hash.slice(1));
  const squadLink = window.ATO_SQUAD_LINK;
  const squadId = params.get('squad');
  const routeId = params.get('battle');
  let roomLanguage;
  const hostPersonalView = params.get('personal') === '1';
  const invite = fragment.get('invite') || '';
  const quickJoin = params.get('quick') === '1';
  const viewKey = fragment.get('view') || '';
  const memberProjection = params.get('projection') === '1';
  const isLink = /^[a-f0-9]{32}$/.test(routeId || '');
  const base = new URL('../api/battle-room/', location.href);
  const campaignUrl = new URL('../api/campaign-state.php', location.href);
  const tokenKey = id => 'ato-aibp-room-' + id;
  const { escape, heroPortrait, MNEMOS, FATED_MNEMOS } = window.ATO_HERO_CATALOG;
  const { gearState, findGearSlot } = window.ATO_ROOM_CARD_STATE;
  const memoryCatalog = new Map([...Object.values(MNEMOS).flat(), ...Object.values(FATED_MNEMOS).flat()]
    .map(card => [card.card, card]));
  const statNames = { rage: '怒气', fate: '命运', danger: '凶险' };
  const titanMarkerNames = { despair: '绝望', ambrosia: '神浆' };
  const poolNames = { opening: '伺机', break: '破势', diversion: '分神', rouse: '激励', black: '破坏', fire: '火焰', hope: '希望' };
  const conditionNames = { standing: '站立', down: '倒地', rising: '起身', dead: '死亡' };
  const aiGuide = window.ATO_AI_TURN_GUIDE;
  const dice = window.ATO_ROOM_DICE;
  const gearRolls = window.ATO_GEAR_ROLL_PROFILES;
  const { faceLabel, rollSummary } = dice;
  let id = isLink ? routeId : '';
  let credentials = null;
  let state = null;
  let lastProjectionSent = '';
  let projectionRetry;
  let hostDeckRevision = 0;
  let clearedRecap = null;
  let projectionAction;
  let turnAiAction;
  let readingState = false;
  let lobbyCampaign;
  let abilityDictionary;
  const battleConfig = window.ATO_BATTLE_CONFIG;
  let actor = null;
  let socket = null;
  let socketReady = false;
  let socketActions = false;
  let socketAction = null;
  let reconnectTimer;
  let reconnectDelay = 1000;
  const selectedDice = new Map();
  let rollMode = 'attack';
  let rollSeat = 0;
  let equipmentSeat = 0;
  let lastSecondAbility;
  let bonusReturn;
  let openedBonus;


  let parentRoll = '';
  let armedCard = '';
  let exportingLoadout = false;
  let pending = false;
  let writing = false;
  let failedAction = null;
  let pendingAttackDeclaration;
  let pendingFinish = null;
  let actionRetry;
  let actionRetryDelay = 1500;
  const actions = [];
  const cardActionLabels = {
    'turn-undo': '撤回轮次行动', 'ai-request': '揭示 AI', 'ai-guide': '确认骇物步骤', 'ai-guide-discard': '弃置 AI',
    'bp-request': '揭示部位牌', 'bp-settle': '确认部位牌结果', 'turn-finish': '结束回合',
  };
  const timingKey = 'ato-battle-card-timings';
  const actionTimings = new WeakMap();
  let activeCardAction;
  let timingHistory = [];
  try {
    const stored = JSON.parse(sessionStorage.getItem(timingKey));
    if (Array.isArray(stored)) timingHistory = stored.slice(-60);
  } catch { /* Diagnostics are optional. */ }
  window.getAibpCardActionTimings = () => structuredClone(timingHistory);
  let connection = '正在连接';
  let message = '';
  const boardMount = root.querySelector('[data-room-board]');
  boardMount.id = 'room-movement';
  const roomBoard = window.BattleRoomBoard?.create(boardMount, action =>
    send({ id: crypto.randomUUID(), ...action }), {
      inProgress: attackInProgress, tracked: usesTitanActions, stageLabel: attackStageLabel,
      weapon: chosenBoardWeapon, weapons: availableWeapons, rangeLabel: weaponRangeLabel,
      weaponArt: id => window.ATO_BATTLE_ASSETS?.gearThumbSrc(id, roomLanguage)
        || window.ATO_BATTLE_ASSETS?.gearSrc(id, roomLanguage),
      select: chooseWeapon, selectRange: chooseWeaponRange, openDice: openAttackDice, declare: declareAttack,
      declaring: () => Boolean(pendingAttackDeclaration),
      returnToDice: () => switchCombatView('dice', false),
      startBonus: startBonusAttack, canStartBonus: canStartBonusAttack, hostSeat: personalSeat,
      speed: seat => {
        const hero = state.heroes[seat], inventory = window.ATO_GEAR_INVENTORY;
        const base = window.ATO_TITAN_PANEL_REFERENCE?.forTitan(hero?.titan, inventory)?.movement ?? 5;
        return Math.max(0, Math.min(20, base + inventory.modifierValue(hero, 'speed')));
      },
    });

  function storageGet(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function storageSet(key, value) {
    try { localStorage.setItem(key, value); } catch { /* Keep this tab usable. */ }
  }

  function saved(id) {
    try { return JSON.parse(storageGet(tokenKey(id))); } catch { return null; }
  }

  function roomLink(mode, token) {
    const shareOrigin = location.hostname === 'ato-moon-assistant.pages.dev' ? 'https://moon.xuzizi.cn' : location.origin;
    const url = new URL(mode && window.ATO_LIGHT_ROOM ? '/aibp/room' : location.pathname, mode ? shareOrigin : location.origin);
    url.searchParams.set('battle', id);
    if (mode) url.hash = new URLSearchParams({ [mode]: token }).toString();
    else if (actor?.role === 'host' || credentials?.keys) {
      const current = new URL(location.href);
      const apostle = current.searchParams.get('apostle') || current.hash.slice(1);
      if (apostle) url.searchParams.set('apostle', apostle);
    }
    return url.href;
  }

  function updateStatus() {
    const queued = actions.find(action => actionTimings.has(action));
    const progress = activeCardAction ? '正在处理' + cardActionLabels[activeCardAction.type]
      : queued ? '等待发送' + cardActionLabels[queued.type] : '';
    const detail = activeCardAction ? progress : message || progress;
    const next = [state && connection, detail].filter(Boolean).join(' · ');
    if (status.textContent !== next) status.textContent = next;
    if (toolsDialog.open && toolsStatus.textContent !== detail) toolsStatus.textContent = detail;
    const turnStatus = turnWindow.querySelector('[data-turn-status]');
    if (turnStatus.textContent !== detail) turnStatus.textContent = detail;
  }

  function say(text) {
    message = text;
    updateStatus();
  }

  class RejectedAction extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }

  async function request(path, body, token = credentials?.token) {
    const url = new URL(path, base);
    if (memberProjection) url.searchParams.set('projection', '1');
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST', headers, cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let data;
    try { data = await response.json(); } catch { throw new TypeError('无法连接在线战斗室。'); }
    if (response.status >= 500) throw new TypeError(data.error || '战斗室暂时不可用。');
    if (!response.ok) throw new RejectedAction(data.error || '战斗室请求失败。', response.status);
    return data;
  }

  function accept(data) {
    if (data.room.id !== id || (state && data.room.revision < state.revision)) return;
    if (state?.revision === data.room.revision && actor) return;
    const first = !actor;
    const prior = state;
    state = data.room;
    actor = data.actor;
    window.ATO_BATTLE_ASSETS?.refreshZoomMarkers();
    const activeBattle = !state.closed && (!state.squad || state.squad.phase === 'battle');
    const phaseChanged = document.body.classList.contains('aibp-active-online-battle') !== activeBattle;
    document.body.classList.toggle('aibp-active-online-battle', activeBattle);
    if (phaseChanged && document.body.classList.contains('sidebar-collapsed') !== activeBattle) {
      document.getElementById('sidebarToggle')?.click();
    }
    if (first && actor.role === 'host') equipmentSeat = rollSeat = personalSeat() ?? 0;
    const language = state.squad?.language || state.language;
    if (language && language !== roomLanguage) { roomLanguage = language; squadLink?.language(language); }
    const requestedVoyage = window.ATO_VOYAGE?.current();
    if (actor.role === 'host' && requestedVoyage?.encounter && state.squad?.voyage !== requestedVoyage.id) {
      content.replaceChildren();
      const link = document.createElement('a');
      link.href = window.ATO_VOYAGE.returnUrl(requestedVoyage);
      link.dataset.roomVoyageReturn = '';
      link.dataset.pageRouterIgnore = 'true';
      link.textContent = '返回航行';
      content.append('此房间当前战斗与原遭遇不一致。 ', link);
      return;
    }
    if (actor.role === 'host' && state.squad?.battleNumber && state.board) {
      window.prepareAibpSquadDeck?.(id, state.squad.battleNumber);
    }
    if (state.squad?.phase === 'battle') roomVoyage();
    if (state.squad && (state.closed || state.squad.phase !== 'battle')) {
      if (hasHostRecap()) {
        if (state.board) window.setAibpRoomBattleLevel?.(state.board.apostle, state.board.level);
        const finalDeck = state.hostBattleDeck;
        const settled = ['loot', 'legacy-posted', 'skip'].includes(state.squad.recap.lootStatus);
        if (settled && clearedRecap !== state.squad.battleNumber
            && window.finishAibpSquadDeck?.(id, state.squad.battleNumber, state.board?.apostle)) clearedRecap = state.squad.battleNumber;
        if (!settled && finalDeck && finalDeck.revision !== hostDeckRevision
            && window.setAibpRoomBattleDeck?.(finalDeck.data)) hostDeckRevision = finalDeck.revision;
        renderRecap();
        return;
      }
      if (params.get('embed') === '1') return;
      location.replace(viewKey ? squadLink.link('/ss/', id, 'view', viewKey) : squadLink.link('/aibp/squad', id));
      return;
    }
    document.body.classList.toggle('aibp-room-only', actor.role !== 'host');
    if (actor.role === 'host' && state.board) window.setAibpRoomBattleLevel?.(state.board.apostle, state.board.level);
    const bonus = state.turn?.bonusAttack;
    const priorBonus = prior?.turn?.bonusAttack;
    const bonusChanged = bonus?.id !== priorBonus?.id;
    const ownsBonus = bonus && (actor.role === 'host' || actor.role === 'player' && actor.seat === bonus.seat);
    if (ownsBonus && bonusChanged) {
      bonusReturn = { seat: rollSeat, mode: rollMode, parent: parentRoll };
      if (actor.role === 'host') rollSeat = bonus.seat;
      rollMode = 'attack';
    } else if (!bonus && priorBonus && bonusReturn) {
      ({ seat: rollSeat, mode: rollMode, parent: parentRoll } = bonusReturn);
      bonusReturn = null;
    }
    const actingSeat = bonus?.seat ?? state.turn?.seat;
    const attack = activeAttackFor(actingSeat);
    const localSeat = actor.role === 'host' ? rollSeat : actor.seat;
    const follows = attack && localSeat === actingSeat;
    if (follows && (bonusChanged || !prior || (priorBonus || prior.turn?.actions?.attack)?.stage !== attack.stage)
        && (first || ['attack', 'power'].includes(rollMode))) {
      rollMode = attackDiceMode(attack.stage);
      parentRoll = attack.roll || '';
    }
    roomBoard?.sync(state, actor);
    render();
    if (ownsBonus && bonusChanged && openedBonus === bonus.id) {
      openedBonus = null;
      turnWindow.open = false;
      switchCombatView('board', false);
      roomBoard?.openBonusAttack(bonus.seat);
    }
    if (!first && prior && actor.role !== 'viewer') animateLatestRoll(prior);
    const second = state.secondAbility;
    if (!first && second?.criticalWounds > 0 && prior?.secondAbility?.id !== second.id) {
      squadLink?.celebrateCritical(state.heroes[second.seat]?.name, second.criticalWounds);
    }
    const mySecond = second && second.id !== lastSecondAbility
      && (actor.role === 'player' ? actor.seat === second.seat : actor.role === 'host' && rollSeat === second.seat);
    if (mySecond && !first && !activeAttackFor(second.seat)) {
      stickyPool.open = true;
      const target = stickyPool.querySelector('#room-kratos-pool');
      if (!combatTabs.hidden) switchCombatView('dice');
      else target?.scrollIntoView({ block: 'start' });
      target?.focus({ preventScroll: true });
    }
    if (prior?.turn?.phase === 'apostle' && state.turn?.phase === 'titans' && actor.role !== 'viewer') {
      closeTools();
      stickyPool.open = false;
      turnWindow.open = false;
      root.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      switchCombatView('board', false);
      history.replaceState(history.state, '', '#room-movement');
      boardMount.scrollIntoView({ block: 'start' });
    }
    lastSecondAbility = second?.id;
    if (actor.role === 'host' && (first || !lastProjectionSent || (state.deckRevision || 0) !== hostDeckRevision)) syncProjection();
  }

  function acceptUpdate(data) {
    if (data.room) return accept(data);
    const patch = data.roomPatch;
    if (!patch || (state && patch.revision <= state.revision)) return;
    if (!state || patch.baseRevision !== state.revision) {
      disconnectSocket?.();
      void refreshRoomState();
      return;
    }
    const room = { ...state, ...patch.room, revision: patch.revision };
    if (patch.room?.secondAbility === null) delete room.secondAbility;
    if (patch.hero) {
      const { seat, fields } = patch.hero;
      room.heroes = state.heroes.map((hero, index) => index === seat ? { ...hero, ...fields } : hero);
    }
    if (patch.rolls) {
      const { latest, removedId, linked } = patch.rolls;
      room.lastBattleRollId = latest.id;
      room.rolls = [latest, ...state.rolls
        .filter(roll => roll.id !== latest.id && (removedId === undefined || roll.id !== removedId))
        .map(roll => linked && linked.id === roll.id ? linked : roll)];
      if (state.squad) room.squad = { ...state.squad, lastBattleRoll: latest };
    } else if (patch.roll) {
      room.rolls = state.rolls.map(roll => roll.id === patch.roll.id ? patch.roll : roll);
      if (state.squad?.lastBattleRoll?.id === patch.roll.id) {
        room.squad = { ...state.squad, lastBattleRoll: patch.roll };
      }
    }
    if (patch.activity) room.activity = [patch.activity, ...(state.activity || [])].slice(0, 80);
    accept({ room, actor });
  }

  function lostSeat() {
    if (actor?.role !== 'player' || !state?.squad || !credentials) return false;
    credentials = null;
    const url = new URL(squadLink.link('/aibp/squad', id));
    if (state.publicLobby) url.searchParams.set('quick', '1');
    squadLink.forget(id);
    location.replace(url.href);
    return true;
  }

  async function refreshRoomState() {
    if (!state || state.closed || readingState || !credentials?.token || document.hidden
        || (state.squad && state.squad.phase !== 'battle')) return;
    readingState = true;
    try { accept(await request(id + '/state')); }
    catch (error) { if (error.status === 401) lostSeat(); }
    finally { readingState = false; }
  }

  window.setInterval(() => {
    if (!socketReady || socket?.readyState !== WebSocket.OPEN) void refreshRoomState();
  }, 5000);

  let disconnectSocket;
  function connect() {
    if (!credentials?.token || socket) return;
    const url = new URL(id + '/socket?patch=2&attackPatch=1', base);
    if (memberProjection) url.searchParams.set('projection', '1');
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const current = new WebSocket(url, ['ato-battle-v1', credentials.token]);
    socket = current;
    socketActions = false;
    let unwatch;
    const connectionTimer = setTimeout(() => disconnect(), 12000);
    function disconnect(code) {
      if (socket !== current) return;
      socket = null;
      socketReady = false;
      clearTimeout(connectionTimer);
      unwatch?.();
      socketActions = false;
      if (socketAction?.socket === current) {
        clearTimeout(socketAction.timer);
        socketAction.reject(new TypeError('战斗连接已断开。'));
        socketAction = null;
      }
      if (current.readyState < WebSocket.CLOSING) current.close();
      if (code === 4001 && lostSeat()) return;
      connection = '连接已断开，正在重连';
      updateStatus();
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 15000);
    }
    disconnectSocket = disconnect;
    current.onmessage = event => {
      if (current !== socket) return;
      const data = JSON.parse(event.data);
      if (data.type === 'action-result') {
        if (socketAction?.id !== data.id || socketAction.socket !== current) return;
        const pending = socketAction;
        socketAction = null;
        clearTimeout(pending.timer);
        if (data.status >= 500) pending.reject(new TypeError(data.data.error || '战斗室暂时不可用。'));
        else if (!data.data.ok) pending.reject(new RejectedAction(data.data.error || '战斗室请求失败。', data.status));
        else pending.resolve(data.data);
        return;
      }
      if (data.roomPatch) { acceptUpdate(data); return; }
      if (!data.room) return;
      const reconnected = !socketReady;
      if (reconnected) {
        socketReady = true;
        clearTimeout(connectionTimer);
        reconnectDelay = 1000;
        connection = '已连接 · 自动保存';
        updateStatus();
        if (data.socketHeartbeat) unwatch = squadLink?.watchSocket?.(current, disconnect);
      }
      if (data.socketActions === true) socketActions = true;
      accept(data);
      if (reconnected) retryFailedAction();
    };
    current.onclose = event => disconnect(event.code);
  }

  function buttons(type, key, count, seat, label, limit, enabled, min = 0) {
    const keyAttr = key ? ' data-key="' + escape(key) + '"' : '';
    const seatAttr = seat === undefined ? '' : ' data-seat="' + seat + '"';
    const button = (delta, symbol, disabled) => '<button type="button" data-action="' + type + '"' + keyAttr + seatAttr
      + ' data-delta="' + delta + '" aria-label="' + (delta < 0 ? '减少' : '增加') + escape(label) + '"'
      + (disabled ? ' disabled' : '') + '>' + symbol + '</button>';
    return '<span class="battle-room-counter">' + (enabled ? button(-1, '−', count <= min) : '')
      + '<strong>' + count + '</strong>' + (enabled ? button(1, '+', count >= limit) : '') + '</span>';
  }

  function cardImage(src, name, className = '', thumb = '') {
    if (!src) return '';
    const image = '<img src="' + escape(thumb || src) + '" alt="' + escape(name) + '" loading="lazy" decoding="async">';
    const tokens = currentCardTokens(src);
    const markers = tokens.length && window.ATO_BATTLE_ASSETS?.cardMarkerRows(tokens, true);
    const markerLabel = markers?.length ? '，' + tokens.map(token =>
      [token.name + token.count, token.label, token.perHit ? '每命中' : ''].filter(Boolean).join(' ')).join('、') : '';
    return '<button type="button" class="battle-room-card-art ' + className
      + '" data-room-art="' + escape(src) + '" aria-label="放大' + escape(name + markerLabel) + '">'
      + (markers?.length ? '<span class="room-card-marked-image">' + image
        + '<span class="room-zoom-markers room-card-compact-markers" aria-hidden="true">'
        + markers.map(row => row.outerHTML).join('') + '</span></span>' : image)
      + '</button>';
  }

  function marker(src, label) {
    return '<span class="battle-room-marker"><img src="' + src + '" alt="" decoding="async">' + label + '</span>';
  }

  function referenceCard(name, id, detail, memory) {
    const icons = [memory?.skill1, memory?.skill2].filter(Boolean)
      .map(skill => '<img alt="" src="../hero/assets/skill_' + escape(skill) + '.png">').join('');
    const thresholds = memory?.thresholds?.length ? '<span>' + memory.thresholds.join(' · ') + '</span>' : '';
    const passages = memory?.nodes?.length ? '<span>' + memory.nodes.map(escape).join(' · ') + '</span>' : '';
    return '<div class="battle-room-reference"><small>' + escape(id) + '</small><strong>' + escape(name)
      + '</strong><span class="battle-room-reference-icons">' + icons + '</span><span>' + escape(detail)
      + '</span>' + thresholds + passages + '</div>';
  }

  function cardStateTools({ item, type, seat, slot = 0, value, editable }) {
    const id = [type, seat, item.id, slot].join(':');
    if (!editable || value === 'discarded') return '';
    const armed = armedCard === id;
    const text = armed ? '横置并弃除' : value === 'exhausted' ? '回正' : '横置';
    const next = armed ? 'discarded' : value === 'exhausted' ? 'ready' : 'exhausted';
    return '<button type="button" data-action="' + type + '" data-key="' + escape(item.id)
      + '" data-seat="' + seat + '" data-slot="' + slot + '" data-value="' + next + '">' + text + '</button>'
      + '<button type="button" data-arm-card="' + escape(id) + '" aria-pressed="' + armed
      + '" aria-label="' + (armed ? '取消弃除' : '准备弃除') + escape(item.name) + '">' + (armed ? '取消' : '弃除') + '</button>';
  }

  function playableCard({ item, type, seat, slot = 0, value, detail, src, thumb, memory, editable }) {
    const id = [type, seat, item.id, slot].join(':');
    const actions = cardStateTools({ item, type, seat, slot, value, editable });
    return '<li class="battle-room-playable" data-card-state="' + value + '" data-card-id="' + escape(id)
      + '"><div class="battle-room-card-window">' + (src ? cardImage(src, item.name, '', thumb)
        : referenceCard(item.name, item.id, memory ? '旧忆资料卡' : '装备资料卡', memory)) + '</div>'
      + '<span class="battle-room-card-name">' + escape(item.name) + '</span>'
      + (detail ? '<small>' + escape(detail) + '</small>' : '')
      + (actions ? '<div class="battle-room-card-controls">' + actions + '</div>'
        : value !== 'ready' ? '<small class="battle-room-card-status">' + (value === 'discarded' ? '已弃除' : '已横置') + '</small>' : '') + '</li>';
  }

  const traumaDecks = window.ATO_GEAR_INVENTORY.TRAUMA_DECKS;
  const traumaDialog = document.createElement('dialog');
  traumaDialog.className = 'room-trauma-dialog';
  root.appendChild(traumaDialog);

  const toolNames = { rolls: '战斗掷骰记录', argo: '阿尔戈能力', apostle: '骇物面板', trauma: '创伤牌库', assign: '分配回合' };
  const fullBossPanel = document.getElementById('viewer');
  const dock = document.createElement('div');
  dock.className = 'room-tool-dock';
  dock.hidden = true;
  const toolLinks = document.createElement('div');
  toolLinks.className = 'room-tool-actions';
  toolLinks.id = 'room-tool-actions';
  toolLinks.setAttribute('role', 'group');
  toolLinks.setAttribute('aria-label', '战斗工具');
  const mobileTools = document.createElement('button');
  mobileTools.type = 'button';
  mobileTools.className = 'room-mobile-tools';
  mobileTools.textContent = '工具';
  mobileTools.setAttribute('aria-controls', toolLinks.id);
  function setMobileToolsOpen(open) {
    mobileTools.setAttribute('aria-expanded', String(open));
    toolLinks.classList.toggle('is-mobile-open', open);
  }
  setMobileToolsOpen(false);
  mobileTools.addEventListener('click', () => setMobileToolsOpen(mobileTools.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', event => {
    if (!mobileTools.contains(event.target) && !toolLinks.contains(event.target)) setMobileToolsOpen(false);
  });
  dock.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || mobileTools.getAttribute('aria-expanded') !== 'true') return;
    event.preventDefault();
    setMobileToolsOpen(false);
    mobileTools.focus({ preventScroll: true });
  });
  const toolsDialog = document.createElement('dialog');
  toolsDialog.className = 'room-tool-sheet';
  toolsDialog.id = 'room-tool-sheet';
  toolsDialog.setAttribute('aria-labelledby', 'room-tool-title');
  toolsDialog.innerHTML = '<header><h3 id="room-tool-title"></h3><button type="button" data-close-tools>收起</button></header>'
    + '<div data-tools-body></div><p data-tools-status role="status"></p>';
  const toolsBody = toolsDialog.querySelector('[data-tools-body]');
  const toolsStatus = toolsDialog.querySelector('[data-tools-status]');
  let activeTool;
  let activeToolButton;
  let toolsMarkup;

  function positionTools() {
    if (!toolsDialog.open && !turnWindow.open) return;
    const { bottom, right } = dock.getBoundingClientRect();
    const top = Math.ceil(bottom) + 'px';
    if (turnWindow.open) turnBar.style.setProperty('--room-turn-top', top);
    if (toolsDialog.open) {
      toolsDialog.style.setProperty('--room-tools-top', top);
      toolsDialog.style.setProperty('--room-tools-right', Math.max(8, document.documentElement.clientWidth - right) + 'px');
    }
  }

  function closeTools(restoreFocus = false) {
    if (!toolsDialog.open) return;
    toolsDialog.close();
    activeToolButton?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) {
      const trigger = activeToolButton?.getClientRects().length ? activeToolButton
        : mobileTools.getClientRects().length ? mobileTools : jump;
      trigger.focus({ preventScroll: true });
    }
    activeTool = null;
    activeToolButton = null;
    toolsMarkup = null;
    toolsBody.replaceChildren();
  }

  function toolButton(key, label = toolNames[key]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.tool = key;
    button.setAttribute('aria-controls', toolsDialog.id);
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      if (toolsDialog.open && activeTool === key) {
        closeTools(true);
        return;
      }
      activeToolButton?.setAttribute('aria-expanded', 'false');
      activeToolButton = button;
      button.setAttribute('aria-expanded', 'true');
      activeTool = key;
      setMobileToolsOpen(false);
      turnWindow.open = false;
      toolsDialog.querySelector('h3').textContent = toolNames[key];
      toolsStatus.textContent = '';
      renderTools();
      if (!toolsDialog.open) toolsDialog.show();
      positionTools();
      toolsDialog.scrollTop = 0;
      toolsDialog.querySelector('[data-close-tools]').focus({ preventScroll: true });
    });
    return button;
  }

  const bossShortcut = toolButton('apostle', '骇物');
  bossShortcut.className = 'room-turn-boss-link';
  const bossTool = toolButton('apostle');
  const bossJump = document.createElement('a');
  bossJump.href = '#viewer';
  bossJump.textContent = toolNames.apostle;
  bossJump.addEventListener('click', () => { turnWindow.open = false; });
  const assignTurnTool = toolButton('assign');
  assignTurnTool.hidden = true;
  toolLinks.append(assignTurnTool, toolButton('rolls'), toolButton('argo'), bossTool, toolButton('trauma'));

  const quick = document.createElement('nav');
  quick.className = 'room-primary-nav';
  quick.setAttribute('aria-label', '战斗导航');
  quick.innerHTML = '<a href="#room-movement">移动</a><a href="#room-dice">掷骰</a><a href="#room-status">状态</a><a href="#room-equipment">装备</a>';
  quick.append(bossJump);
  const movementShortcut = quick.querySelector('a[href="#room-movement"]');
  const diceShortcut = quick.querySelector('a[href="#room-dice"]');
  const combatTabs = document.createElement('div');
  combatTabs.className = 'room-combat-tabs';
  combatTabs.setAttribute('role', 'tablist');
  combatTabs.setAttribute('aria-label', '战斗视图');
  combatTabs.hidden = true;
  combatTabs.innerHTML = '<button type="button" id="room-board-tab" role="tab" aria-controls="room-movement" data-combat-tab="board">版图</button>'
    + '<button type="button" id="room-dice-tab" role="tab" aria-controls="room-dice" data-combat-tab="dice">掷骰</button>';
  movementShortcut.before(combatTabs);
  const combatStart = document.createElement('div');
  combatStart.className = 'room-combat-start';
  boardMount.before(combatStart);
  let combatView = location.hash === '#room-dice' ? 'dice' : 'board';
  const personalTurnButton = document.createElement('button');
  personalTurnButton.type = 'button';
  personalTurnButton.className = 'room-personal-turn-action';
  personalTurnButton.hidden = true;
  quick.append(personalTurnButton, mobileTools);
  let pendingTurnControl;

  function personalTurnAction() {
    const seat = personalSeat();
    const turn = state.turn;
    if (combatTabs.hidden || turn?.phase !== 'titans' || turn.bonusAttack || turn.finished.includes(seat) || !state.heroes[seat]) return;
    if (turn.seat === seat) return { type: 'turn-finish', seat, label: '结束回合', enabled: canFinishTitanTurn(seat) };
  }

  function renderPersonalTurn() {
    const action = personalTurnAction();
    personalTurnButton.hidden = !action;
    personalTurnButton.disabled = !action?.enabled || Boolean(pendingTurnControl);
    personalTurnButton.title = action && !action.enabled ? '请先结束正在结算的移动、作战或招牌技。' : '';
    if (action && personalTurnButton.textContent !== action.label) personalTurnButton.textContent = action.label;
  }

  function queueTurnControl(type, seat) {
    if (pendingTurnControl) return;
    pendingTurnControl = crypto.randomUUID();
    renderPersonalTurn();
    if (activeTool === 'assign') renderTools();
    send({ id: pendingTurnControl, type, seat, round: state.round, phase: state.turn.phase });
  }

  personalTurnButton.addEventListener('click', () => {
    const action = personalTurnAction();
    if (action?.enabled) queueTurnControl(action.type, action.seat);
  });

  function renderCombatTabs(personal) {
    combatTabs.hidden = !personal;
    diceShortcut.hidden = personal;
    if (personal) root.dataset.combatView = combatView;
    else delete root.dataset.combatView;
    for (const tab of combatTabs.children) {
      const selected = tab.dataset.combatTab === combatView;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      if (!panel) continue;
      if (personal) {
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', tab.id);
        panel.tabIndex = 0;
      } else {
        panel.removeAttribute('role');
        panel.removeAttribute('aria-labelledby');
        panel.removeAttribute('tabindex');
      }
    }
  }

  function switchCombatView(view, position = true) {
    const target = view === 'dice' ? content.querySelector('#room-dice') : boardMount;
    if (combatTabs.hidden) {
      if (position) target?.scrollIntoView({ block: 'start' });
      return;
    }
    combatView = view;
    renderCombatTabs(true);
    renderPilotView();
    if (position && combatStart.getBoundingClientRect().top < dock.getBoundingClientRect().bottom) {
      combatStart.scrollIntoView({ block: 'start' });
    }
  }

  combatTabs.addEventListener('click', event => {
    const tab = event.target.closest('[data-combat-tab]');
    if (tab) switchCombatView(tab.dataset.combatTab);
  });
  combatTabs.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const view = event.key === 'Home' ? 'board' : event.key === 'End' ? 'dice'
      : combatView === 'board' ? 'dice' : 'board';
    switchCombatView(view);
    combatTabs.querySelector('[aria-selected="true"]').focus({ preventScroll: true });
  });

  function forcedMovementSeat() {
    const seat = personalSeat();
    return state.turn?.phase === 'apostle' && !state.closed && Number.isInteger(seat)
      && state.heroes[seat]?.condition !== 'dead' ? seat : null;
  }
  movementShortcut.addEventListener('click', event => {
    const seat = forcedMovementSeat();
    if (seat !== null && roomBoard?.openForcedMovement(seat)) event.preventDefault();
  });
  dock.append(quick, toolLinks);
  toolsDialog.querySelector('[data-close-tools]').addEventListener('click', () => closeTools(true));
  toolsDialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeTools(true);
  });
  root.append(dock, toolsDialog);

  function personalSeat() {
    return actor.role === 'host' ? state.squad?.hostSeat : actor.seat;
  }

  const titanLink = document.createElement('section');
  titanLink.className = 'room-titan-link';
  titanLink.setAttribute('aria-label', '泰坦接合');
  titanLink.hidden = true;
  titanLink.innerHTML = '<img class="room-titan-link-art" alt=""><div class="room-titan-link-identity">'
    + '<img class="room-titan-link-avatar" alt="" hidden><div><strong></strong><span></span></div></div>';
  const opponent = document.createElement('div');
  opponent.className = 'room-duel-opponent';
  titanLink.append(opponent);
  summary.after(titanLink);
  const pilotImage = titanLink.querySelector('.room-titan-link-art');
  const pilotPortrait = titanLink.querySelector('.room-titan-link-avatar');
  const pilotName = titanLink.querySelector('strong');
  const pilotTitan = titanLink.querySelector('span');
  const titanLinkAssets = 'images/titan-link/';
  const pilotFallback = 'pilot-default-hands.jpg';
  let titanLinkManifest;
  let pilotArtwork;
  pilotImage.addEventListener('error', () => {
    if (pilotImage.getAttribute('src') !== titanLinkAssets + pilotFallback) {
      pilotImage.src = titanLinkAssets + pilotFallback;
    } else pilotImage.hidden = true;
  });

  const pilotStatus = document.createElement('section');
  pilotStatus.className = 'room-pilot-status';
  pilotStatus.setAttribute('aria-label', '当前泰坦状态');
  pilotStatus.hidden = true;
  const pilotStatusIdentity = document.createElement('span');
  pilotStatusIdentity.className = 'room-pilot-identity';
  const pilotStats = document.createElement('dl');
  const pilotValues = Object.fromEntries(Object.entries(statNames).map(([key, label]) => {
    const item = document.createElement('div');
    item.className = 'room-pilot-stat room-pilot-stat-' + key;
    item.innerHTML = '<dt><img alt="" src="../hero/assets/tri_' + key + '.png">' + label + '</dt><dd></dd>';
    pilotStats.append(item);
    return [key, item.querySelector('dd')];
  }));
  pilotStatus.append(pilotStatusIdentity, pilotStats);
  dock.append(pilotStatus);
  const turnStatus = document.createElement('div');
  turnStatus.className = 'room-persistent-turn';
  turnStatus.setAttribute('role', 'status');
  turnStatus.hidden = true;
  dock.prepend(turnStatus);
  const attackGuide = document.createElement('div');
  attackGuide.className = 'room-dock-attack-guide';
  turnStatus.after(attackGuide);
  const responsePanel = document.createElement('section');
  responsePanel.className = 'room-response-panel';
  responsePanel.id = 'room-response-panel';
  responsePanel.hidden = true;
  responsePanel.tabIndex = -1;
  const responseHeading = document.createElement('h3');
  const responseForm = document.createElement('form');
  const responseLog = document.createElement('ul');
  const responseControls = document.createElement('div');
  let responseReturn;
  responsePanel.append(responseHeading, responseForm, responseLog, responseControls);
  dock.append(responsePanel);

  function responseOpenButton(kind) {
    const context = dice.responseSource(state, kind);
    if (!context || state.turn.responseWindow || !(actor.role === 'host' || actor.seat === context.seat)) return '';
    return '<button type="button" data-response-open="' + kind + '">进入响应窗口</button>';
  }

  function responseSeat() {
    return state.turn?.responseWindow?.seat;
  }

  function showResponsePanel() {
    responsePanel.focus({ preventScroll: true });
  }

  function turnStatusMarkup(turn) {
    const response = turn?.responseWindow;
    if (response) return { title: '响应窗口开放', detail: response.label };
    if (!turn) return { title: '等待房主设置轮次' };

    const activeSeat = turn.bonusAttack?.seat ?? turn.seat;
    const hero = state.heroes[activeSeat];
    const mine = hero && activeSeat === personalSeat();
    const personalPerspective = actor.role === 'player' || hostPersonalView;
    const ownFinished = personalPerspective && turn.finished.includes(personalSeat()) && !mine;
    const remaining = state.heroes.filter((item, seat) => item.condition !== 'dead'
      && seat !== activeSeat && !turn.finished.includes(seat)).map(item => item.name);
    const signature = aiGuide.isInsertedSignature(turn.aiGuide);
    if (turn.phase === 'apostle' || signature) {
      const step = aiGuide.steps[aiGuide.stepFor(turn.aiGuide)]?.[0];
      const target = state.heroes[turn.aiTarget]?.name;
      return { title: signature ? '招牌技结算中' : '骇物轮', detail: [step || '等待结算', target && '目标 ' + target].filter(Boolean).join(' · ') };
    }
    if (!hero) {
      const detail = remaining.length ? '待行动 · ' + remaining.join('、') : '等待房主进入骇物轮';
      return { title: ownFinished ? '你已结束' : !remaining.length ? '全员已结束'
        : !turn.finished.length ? '等待首位泰坦行动' : '等待队友行动', detail };
    }

    const actions = turn.actions;
    const attack = turn.bonusAttack || actions?.attack;
    const moving = state.board?.titanMoves?.[activeSeat] || state.board?.abilityTitanMoves?.[activeSeat];
    const activity = hero.condition === 'down' ? '倒地 · 无法主动行动' : attack && attack.stage !== 'done' ? (attack.stage === 'select' ? '待宣告攻击' : attackStageLabel(attack.stage))
      : moving ? '移动进行中' : actions?.hold ? '等待结算牌面效果' : '等待选择行动';
    const tags = actions && !turn.bonusAttack && hero.condition !== 'down' ? [
      '移动' + (moving ? '进行中' : actions.movementUsed ? '已用' : '可用'),
      '作战' + (actions.attack?.stage === 'done' ? '已用' : actions.attack ? '进行中' : '可用'),
    ] : [];
    const title = ownFinished ? '你已结束' : turn.bonusAttack ? '奖励攻击'
      : mine && personalPerspective ? '轮到你' : personalPerspective ? '队友回合' : hero.name;
    const actingHero = ownFinished ? '队友回合 · ' + hero.name
      : title === hero.name || title === '轮到你' ? '' : hero.name;
    const detail = [actingHero, activity].filter(Boolean).join(' · ');
    return { title, detail, tags, mine };
  }

  function renderTurnStatus() {
    const turn = state.turn;
    const response = turn?.responseWindow;
    const status = turnStatusMarkup(turn);
    turnStatus.hidden = state.closed;
    turnStatus.classList.toggle('is-own-turn', Boolean(status.mine));
    turnStatus.classList.toggle('is-response', Boolean(response));
    const editable = actor.role !== 'viewer' && !state.closed;
    const roster = turn?.phase === 'titans'
      ? '<ul class="room-turn-roster" aria-label="泰坦行动状态">' + state.heroes.map((hero, seat) => {
        const current = turn.seat === seat;
        const rank = turn.finished.indexOf(seat) + 1 || (current ? turn.finished.length + 1 : 0);
        const phase = hero.condition === 'dead' ? '离场' : current ? '行动中' : turn.finished.includes(seat) ? '已结束' : '待行动';
        return '<li' + (current ? ' aria-current="true"' : '') + ' title="' + escape(hero.name + ' · ' + phase) + '">'
          + rollAvatar(seat) + (rank ? '<b class="room-order-rank">' + rank + '</b>' : '') + '<span>' + escape(phase) + '</span></li>';
      }).join('') + '</ul>' : '';
    renderMarkup(turnStatus, '<div class="room-turn-caption"><strong>' + escape(status.title) + '</strong>'
      + (status.detail ? '<span>' + escape(status.detail) + '</span>' : '') + '</div>'
      + (status.tags?.length ? '<div class="room-turn-action-tags" aria-label="行动余量">'
        + status.tags.map(tag => '<span>' + escape(tag) + '</span>').join('') + '</div>' : '')
      + (response && editable ? '<button type="button" data-response-show aria-controls="room-response-panel">查看响应</button>' : roster));
    const attackSeat = turn?.bonusAttack?.seat ?? turn?.seat;
    const attack = activeAttackFor(attackSeat);
    const showAttack = attack && attack.stage !== 'done' && !state.closed && !response && !turn.aiSignatureId;
    const canAct = actor.role === 'host' || (actor.role === 'player' && actor.seat === attackSeat);
    renderMarkup(attackGuide, showAttack ? titanAttackControls(attackSeat, true, canAct) : '');
    responsePanel.hidden = !editable || !response;
    if (!response || !editable) return;
    responseHeading.textContent = response.label + ' · 响应窗口';
    const canRespond = item => item && !['dead', 'down'].includes(item.condition);
    const hero = state.heroes[response.seat];
    const canRecord = canRespond(hero) && (actor.role === 'host' || actor.seat === response.seat);
    const groups = (hero?.gear || []).map(item => {
      const abilities = gearRolls.reactions[item.id] || [];
      const triggers = (gearRolls.defenseKeywords[item.id] || []).map(word =>
        (word.startsWith('格挡') ? '闪避投掷时' : '护甲投掷时') + ' · ' + word
      ).concat(gearRolls.defenseTriggers[item.id] || []);
      if (!abilities.length && !triggers.length) return '';
      const ready = findGearSlot(item, 'ready') >= 0;
      const choices = abilities.map(ability => {
        const reason = gearRolls.reactionReason(ability, state, response.seat) || (!ready && '装备未就绪');
        return '<button type="button" data-response-choice="' + escape(ability.name) + '" data-gear="' + escape(item.id) + '"'
          + (!canRecord || reason ? ' disabled' : '') + '>' + escape(ability.name + ' · ' + ability.effect)
          + (reason ? '（' + escape(reason) + '）' : '') + '</button>';
      }).join('');
      const assets = window.ATO_BATTLE_ASSETS;
      const art = assets?.gearThumbSrc(item.id, roomLanguage) || assets?.gearSrc(item.id, roomLanguage);
      return '<article class="room-response-equipment">' + (art ? '<img width="58" src="' + escape(art) + '" alt="">' : '<span></span>')
        + '<section><strong>' + escape(item.name) + '</strong>' + choices
        + (triggers.length ? '<details><summary>其他发动时机</summary><ul>'
          + triggers.map(text => '<li>' + escape(text) + '</li>').join('') + '</ul></details>' : '') + '</section></article>';
    }).join('');
    renderMarkup(responseForm, '<strong>响应泰坦 · ' + escape(hero?.name || '未指定目标') + '</strong>'
      + '<small>时机 · ' + escape(response.label.replace(/响应$/, '')) + '出现机会窗口符号时，在对应指示执行前发动。</small>'
      + (groups || '<small>当前装备没有已收录的响应能力。</small>'));
    renderMarkup(responseLog, response.used.map(entry => '<li>' + escape(state.heroes[entry.seat]?.name) + ' · '
      + (entry.source ? escape(entry.source) + ' · ' : '') + escape(entry.label) + '</li>').join(''));
    const canClose = actor.role === 'host' || response.opener === String(actor.seat);
    const moves = [...Object.values(state.board?.abilityTitanMoves || {}), ...Object.values(state.board?.forcedTitanMoves || {})];
    const active = moves.some(move => move.responseId === response.id);
    renderMarkup(responseControls, '<small>按牌面核对时点、状态与费用。同一泰坦同名能力在本窗口只记录一次。</small>'
      + (canRecord ? '<button type="button" data-response-move>结算牌面移动</button>' : '')
      + (canClose ? '<button type="button" data-response-close' + (active ? ' disabled' : '') + '>结束窗口并继续</button>' : ''));
  }

  turnStatus.addEventListener('click', event => {
    if (event.target.closest('[data-response-show]')) showResponsePanel();
  });
  responseForm.addEventListener('click', event => {
    const choice = event.target.closest('[data-response-choice]');
    const response = state.turn?.responseWindow;
    if (!response || !choice || choice.disabled) return;
    send({ id: crypto.randomUUID(), type:'response-use', seat:response.seat, name:choice.dataset.responseChoice,
      gearId:choice.dataset.gear, round:state.round, windowId:response.id });
  });
  responseControls.addEventListener('click', event => {
    if (event.target.closest('[data-response-close]') && state.turn?.responseWindow) {
      responseReturn = { id: state.turn.responseWindow.id, source: state.turn.responseWindow.kind };
      send({ id: crypto.randomUUID(), type: 'response-close', round: state.round, windowId: state.turn.responseWindow.id });
    } else if (event.target.closest('[data-response-move]')) {
      switchCombatView('board', false);
      roomBoard?.openResponseMovement(responseSeat());
    }
  });

  function renderPilotView() {
    const seat = actor.role !== 'host' ? actor.seat : combatView === 'dice' ? rollSeat
      : state.turn?.bonusAttack?.seat ?? state.turn?.seat ?? personalSeat();
    renderTitanLink(combatTabs.hidden ? null : state.heroes[seat]);
    renderPersonalTurn();
    renderTurnStatus();
  }

  function renderTitanLink(hero) {
    titanLink.hidden = pilotStatus.hidden = !hero;
    if (!hero) return;
    titanLinkManifest ||= fetch(titanLinkAssets + 'manifest.json')
      .then(response => response.ok ? response.json() : null)
      .catch(() => null);
    const inventory = window.ATO_GEAR_INVENTORY;
    const titan = hero.titan ? inventory.titanLabel(hero.titan) : '未分配泰坦';
    const portrait = heroPortrait(hero);
    const portraitSrc = portrait && '../hero/assets/' + portrait;
    pilotPortrait.hidden = !portraitSrc;
    if (portraitSrc && pilotPortrait.getAttribute('src') !== portraitSrc) pilotPortrait.src = portraitSrc;
    pilotName.textContent = hero.name;
    pilotTitan.textContent = titan;
    const boss = state.projection?.title || state.board?.apostle;
    const art = window.BattleBoardSprites?.forApostle(state.board?.apostle)?.restored;
    opponent.hidden = !boss;
    titanLink.classList.toggle('room-duel', Boolean(boss));
    renderMarkup(opponent, boss ? (art ? '<img src="' + escape(art) + '" alt="">' : '')
      + '<strong>' + escape(boss) + '</strong>' : '');
    pilotStatusIdentity.textContent = hero.name + ' · ' + titan;
    pilotStatusIdentity.title = pilotStatusIdentity.textContent;
    for (const [key, value] of Object.entries(pilotValues)) value.textContent = hero.stats?.[key] ?? 0;

    const view = combatView;
    const artKey = hero.argonaut + ':' + view;
    if (artKey === pilotArtwork) return;
    pilotArtwork = artKey;
    titanLinkManifest.then(manifest => {
      if (pilotArtwork !== artKey) return;
      const entry = manifest?.heroes?.[hero.argonaut];
      const image = (view === 'dice' && entry?.poses?.brace) || entry?.image
        || (view === 'dice' && manifest?.fallback?.poses?.rear) || manifest?.fallback?.image || pilotFallback;
      const src = titanLinkAssets + image;
      if (pilotImage.getAttribute('src') === src) return;
      pilotImage.hidden = false;
      pilotImage.src = src;
    });
  }

  const turnWindow = document.createElement('details');
  turnWindow.className = 'room-turn-window';
  turnWindow.innerHTML = '<summary><span class="room-round-collapse">收起</span><span data-round-heading></span><span data-card-cue hidden></span></summary><div data-turn-body></div><small data-turn-status role="status"></small>';
  const turnBar = document.createElement('div');
  turnBar.className = 'room-turn-bar';
  turnBar.hidden = true;
  turnBar.append(turnWindow, bossShortcut);
  root.append(turnBar);
  root.classList.add('room-style-preview');
  const jump = document.createElement('button');
  jump.type = 'button';
  jump.className = 'room-style-round-jump';
  jump.textContent = '轮次';
  turnWindow.id = 'room-style-round-window';
  jump.setAttribute('aria-controls', turnWindow.id);
  const syncRound = () => {
    jump.setAttribute('aria-expanded', String(turnWindow.open));
    if (turnWindow.open) positionTools();
  };
  turnWindow.addEventListener('toggle', syncRound);
  syncRound();
  jump.addEventListener('click', () => {
    closeTools();
    turnWindow.open = !turnWindow.open;
    syncRound();
    if (turnWindow.open) turnWindow.querySelector('summary')?.focus({ preventScroll: true });
  });
  turnWindow.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !turnWindow.open) return;
    turnWindow.open = false;
    jump.focus({ preventScroll: true });
  });
  quick.prepend(jump);

  dock.classList.add('room-style-dock');
  const stickyPool = document.createElement('details');
  stickyPool.className = 'room-dock-pool';
  stickyPool.innerHTML = '<summary></summary><div class="room-dock-pool-controls"></div>';
  dock.append(stickyPool);
  root.before(dock);
  const dockContainer = dock.parentElement;
  const toolsLayout = new ResizeObserver(() => {
    dockContainer.style.setProperty('--round-nav-height', dock.offsetHeight + 'px');
    positionTools();
  });
  toolsLayout.observe(dock);
  toolsLayout.observe(summary);
  toolsLayout.observe(turnWindow);
  window.addEventListener('scroll', positionTools, { passive: true });
  window.addEventListener('resize', positionTools);
  if (params.has('battle')) window.addEventListener('load', () => {
    const toolbox = document.querySelector('details.campaign-toolbox');
    if (toolbox) toolbox.open = false;
  }, { once: true });

  let turnHeading = '';
  let turnMarkup = '';
  let promptedRetaliation = '';
  let promptedAiRound = '';
  let aiRange = 1;
  let aiRouteId = '';
  let aiManualMovement = false;
  let aiPlanKey = '';
  turnWindow.addEventListener('change', event => {
    if (!event.target.matches('[data-ai-range]')) return;
    aiRange = Math.max(1, Math.min(20, Math.floor(Number(event.target.value) || 1)));
    aiRouteId = '';
    renderTurn();
  });
  turnWindow.addEventListener('click', event => {
    const button = event.target.closest('[data-turn-action], [data-ai-route]');
    if (!button || !state || state.closed) return;
    if (button.dataset.aiRoute) {
      aiRouteId = button.dataset.aiRoute;
      renderTurn();
      turnWindow.querySelector('[data-ai-route="' + aiRouteId + '"]')?.focus({ preventScroll: true });
      return;
    }
    const { turnAction: type, seat, value } = button.dataset;
    if (type === 'hekaton-retaliation') {
      send({ id: crypto.randomUUID(), type, value, round: state.round, phase: state.turn.phase, deckRevision: state.deckRevision });
      return;
    }
    if (type === 'bonus-attack-start') { startBonusAttack(Number(seat)); return; }
    if (type === 'bonus-attack-open') {
      turnWindow.open = false;
      if (state.turn.bonusAttack.stage === 'select') {
        switchCombatView('board', false);
        roomBoard?.openBonusAttack(Number(seat));
      }
      else openAttackDice(Number(seat));
      return;
    }
    if (type === 'turn-undo') {
      if (!state.canUndoTurn || actions.some(entry => entry.type === type)) return;
      send({ id: crypto.randomUUID(), type, revision: state.revision });
      return;
    }
    if (type === 'guide-defense') {
      if (actor.role !== 'host' || !canOpenGuidedDefense(state.turn)) return;
      const target = state.turn.aiTarget;
      if (Number.isInteger(target)) rollSeat = target;
      rollMode = 'dodge';
      parentRoll = '';
      turnWindow.open = false;
      render();
      const panel = content.querySelector('#room-dice');
      switchCombatView('dice');
      panel?.querySelector('form[data-roll] input:not([type="hidden"])')?.focus({ preventScroll: true });
      return;
    }
    if (type === 'ai-manual-movement') {
      aiManualMovement = !aiManualMovement;
      renderTurn();
      turnWindow.querySelector('[data-turn-action="ai-manual-movement"]')?.focus({ preventScroll: true });
      return;
    }
    const selection = button.dataset.aiTarget || '';
    if (type === 'ai-guide' && ['target', 'hope-target', 'signature-target'].includes(value) && !selection) {
      say('请选择本次目标，或选择按牌面处理。');
      return;
    }
    if (type === 'ai-face') {
      send({ id: crypto.randomUUID(), type: 'board-face', facing: Number(value) });
      return;
    }
    if (type === 'board-ai-route' || type === 'board-ai-trample-confirm') {
      if (actions.some(action => action.type === type)) return;
      send({ id: crypto.randomUUID(), type, ...(type === 'board-ai-route'
        ? { route: value, reach: aiRange, stamp: button.dataset.routeStamp }
        : { move: value }) });
      return;
    }
    if (type === 'ai-guide-discard') {
      send({ id: crypto.randomUUID(), type, card: state.projection?.ai?.src });
      return;
    }
    if (type === 'draw-ai') {
      if (turnAiAction || state.projection?.aiPending) return;
      const guidedDraw = button.dataset.guidedDraw;
      if (guidedDraw && (!state.supportsGuidedAiDraw || !state.deckRevision)) return;
      const apostle = state.board?.apostle;
      if (!state.deckRevision || ['DEMIDJINN', 'TITAN_X'].includes(apostle)) {
        if (projectionAction) { say('牌堆正在同步，请稍后再揭示 AI。'); return; }
        const result = window.drawAibpRoomCard?.('AI', apostle, { preview: !state.turn?.aiGuide });
        if (!result) { say('请在 AIBP 检查当前骇物和 AI 牌堆。'); return; }
        syncProjection();
        say('');
        return;
      }
      syncProjection();
      turnAiAction = crypto.randomUUID();
      renderTurn();
      say('正在揭示 AI…');
      send({ id: turnAiAction, type: 'ai-request',
        ...(guidedDraw && { guidedDraw, deckRevision: Number(button.dataset.deckRevision) }) });
      return;
    }
    send({ id: crypto.randomUUID(), type, round: state.round, phase: state.turn?.phase ?? null,
      ...(seat !== undefined && { seat: Number(seat) }), ...(value && { value }),
      ...(type === 'ai-guide' && aiGuide.isInsertedSignature(value) && { signatureId: state.turn.aiSignatureId }),
      ...(button.dataset.sourceAi && { sourceAi: button.dataset.sourceAi }),
      ...(selection && { target: selection === 'manual' ? null : Number(selection) }) });
  });

  const aiHeadings = { 0: '上', 90: '右', 180: '下', 270: '左' };

  function aiMovementResult(move, host, action) {
    const outOfRange = ['speed-limit', 'speed-zero'].includes(move.stopReason);
    const result = '<p>已执行 · ' + move.steps + ' 格 · 朝' + aiHeadings[move.facing]
      + (outOfRange ? ' · 目标仍在填写的攻击范围外，请核对是否跳过攻击' : '') + '</p>';
    if (!move.pending) return result;
    const heroes = move.crossedSeats.map(seat => '<li>' + rollAvatar(seat) + '<span>' + escape(state.heroes[seat]?.name || '')
      + (move.endSeats.includes(seat) ? ' · 骇物落点重叠，另结算绝对击退' : '') + '</span></li>').join('');
    return result + '<section class="room-ai-collisions"><strong>待结算冲撞</strong><ul>' + heroes + '</ul>'
      + '<p>每位受冲撞的泰坦获得 1 凶险并被击倒。按牌面核对例外后确认。</p>'
      + move.endSeats.filter(seat => state.heroes[seat]?.condition !== 'dead' && (host || actor.seat === seat)).map(seat =>
        '<button type="button" data-forced-context="collision" data-forced-seat="' + seat + '">结算 '
          + escape(state.heroes[seat].name) + ' 的绝对击退</button>').join('')
      + (host ? action('board-ai-trample-confirm', '确认冲撞已结算', ' data-value="' + escape(move.id) + '"') : '') + '</section>';
  }

  function renderAiTargetChoice(step, cardSrc, card) {
    const targeting = window.ATO_CYCLE1_TARGETING;
    const result = targeting?.recommend(state, card, window.BattleTerrain, window.BattleLOS);
    const signature = step === 'signature-target';
    const unique = !signature && result?.kind === 'target';
    const tied = !signature && result?.kind === 'choice';
    const candidates = unique ? [result.seat] : tied ? result.seats : [];
    const priority = state.priorityTarget?.seat;
    const button = (target, label, { portrait = '', primary = false } = {}) => {
      const suggested = candidates.includes(target);
      const marker = target === priority
        ? ' <span class="room-ai-priority-marker" role="img" aria-label="首要目标" title="首要目标">◎</span>' : '';
      return '<button type="button" data-turn-action="ai-guide" data-value="' + step + '" data-ai-target="' + target + '"'
        + (suggested ? ' data-ai-suggested' : '') + (primary ? ' class="room-ai-target-confirm"' : '')
        + '>' + portrait + '<span>' + escape(label) + marker + '</span></button>';
    };
    const choose = (seat, primary = false) => button(seat,
      (primary ? '确认目标 · ' : '') + state.heroes[seat].name, { portrait: rollAvatar(seat), primary });
    const details = (label, body) => '<details class="room-ai-target-details" data-ai-target-context="'
      + escape(step + ':' + cardSrc) + '"><summary>' + label + '</summary>' + body + '</details>';
    const manual = '<div class="room-ai-targets" role="group" aria-label="手动选择本次目标">'
      + state.heroes.map((hero, seat) => hero.condition === 'dead' || candidates.includes(seat) ? '' : choose(seat)).join('')
      + button('manual', '无单一目标／按牌面') + '</div>';
    if (!result) return manual;

    const explanation = result.text ? '<p>第 ' + result.line + ' 条 · ' + escape(result.text) + '</p>' : '';
    if (candidates.length) {
      const priorityName = !candidates.includes(priority) && state.heroes[priority]?.name;
      return '<div class="room-ai-target-suggestion"><strong>' + (unique ? '推荐目标' : '目标并列，请选择') + '</strong>'
        + explanation + (unique ? choose(result.seat, true)
          : '<div class="room-ai-targets" role="group" aria-label="并列目标">' + candidates.map(seat => choose(seat)).join('') + '</div>')
        + (priorityName ? '<p>首要目标 · ' + escape(priorityName) + ' <span aria-hidden="true">◎</span></p>' : '')
        + '</div>' + details('按牌面处理', manual);
    }

    const note = {
      target: '推荐目标',
      choice: '目标并列，请选择',
      routine: '没有合法目标，请核对是否执行惯用技',
      zone: '区域目标，请按牌面确认区域',
      multiple: '多个目标，请按牌面结算',
      signature: '无目标，按牌面执行招牌技',
      manual: '请按牌面核对本条目标条件',
    }[result.kind];
    const names = result.seats || (result.kind === 'target' ? [result.seat] : []);
    const suggestion = '<div class="room-ai-target-suggestion"><strong>' + escape(note) + '</strong>' + explanation
      + (names.length ? '<p>' + escape(names.map(seat => state.heroes[seat].name).join('、')) + '</p>' : '') + '</div>';
    return (signature ? details('按招牌技目标栏推荐',
      '<p>如果触发效果明确指定了目标，请直接选择对应泰坦。</p>' + suggestion) : suggestion) + manual;
  }

  function canOpenGuidedDefense(turn) {
    if (!aiGuide.resolvesMovement(turn?.aiGuide) || turn.aiMovement?.pending) return false;
    const target = turn.aiTarget;
    if (!Number.isInteger(target)) return true;
    return state.heroes[target]?.condition !== 'dead' && Boolean(turn.aiMovement || turn.aiManualMovementEnded);
  }

  function targetPair(turn, targeting) {
    const priority = state.heroes[state.priorityTarget?.seat];
    const target = Number.isInteger(turn.aiTarget) && !targeting ? state.heroes[turn.aiTarget] : null;
    const tag = (type, label, name) => '<div class="room-target-tag room-target-' + type + '">'
      + '<span class="room-target-sign" aria-hidden="true">' + (type === 'priority' ? '◎' : '') + '</span>'
      + '<span><small>' + label + '</small><strong>' + escape(name) + '</strong></span></div>';
    return '<div class="room-target-pair">' + tag('strike', '本次目标', target?.name || (targeting ? '待选择' : '按牌面裁定'))
      + tag('priority', '首要标记', priority?.name || '未设置') + '</div>';
  }

  function renderTurn() {
    turnBar.hidden = state.closed;
    if (state.closed) return;
    const turn = state.turn;
    const activeSeat = turn?.seat;
    const titans = turn?.phase === 'titans';
    const host = actor.role === 'host';
    const aiRound = (state.squad?.battleNumber || 0) + ':' + state.round;
    const signatureActive = titans && aiGuide.isInsertedSignature(turn.aiGuide);
    const bonus = !signatureActive && turn?.bonusAttack;
    const guideAvailable = signatureActive || (turn?.phase === 'apostle' && aiGuide.bosses.includes(state.board?.apostle));
    const step = guideAvailable && aiGuide.stepFor(turn.aiGuide);
    const shouldDrawAi = host && turn?.phase === 'apostle' && !state.projection?.aiPending
      && Boolean(window.drawAibpRoomCard || (guideAvailable && state.deckRevision));
    if (host && (guideAvailable || shouldDrawAi) && promptedAiRound !== aiRound) {
      promptedAiRound = aiRound;
      turnWindow.open = true;
    }
    const everyoneFinished = titans && state.heroes.every((hero, seat) => hero.condition === 'dead' || turn.finished.includes(seat));
    const label = !turn ? '等待房主设置轮次' : !titans ? '骇物轮次'
      : activeSeat !== null ? '泰坦轮次 · ' + state.heroes[activeSeat].name
        : everyoneFinished ? '泰坦轮次 · 全员已结束' : '泰坦轮次 · 等待行动';
    const heading = '第 ' + state.round + ' 轮 · ' + label
      + (signatureActive ? ' · 招牌技结算中' : '') + (turn?.aiMovement?.pending ? ' · 待结算冲撞' : '')
      + (bonus ? ' · 奖励攻击 · ' + state.heroes[bonus.seat].name : '');
    if (turnHeading !== heading) {
      turnHeading = heading;
      turnWindow.querySelector('[data-round-heading]').textContent = heading;
    }
    const action = (type, text, attr = '') => '<button type="button" data-turn-action="' + type + '"' + attr
      + (turn?.responseWindow && !['guide-defense', 'board-forced-effect'].includes(type) && !attr.includes(' disabled') ? ' disabled' : '')
      + '>' + text + '</button>';
    const roster = state.heroes.map((hero, seat) => {
      const dead = hero.condition === 'dead';
      const acted = turn?.finished.includes(seat);
      const current = activeSeat === seat;
      const editable = host || (actor.role === 'player' && actor.seat === seat);
      const actions = titans && editable && !acted ? current
        ? action('turn-finish', '结束回合', ' data-seat="' + seat + '"' + (canFinishTitanTurn(seat) ? '' : ' disabled'))
        : '' : '';
      return '<li' + (current ? ' aria-current="true"' : '') + '>' + rollAvatar(seat)
        + '<span>' + escape(hero.name) + '<small>' + (dead ? '死亡' : current ? '行动中' : acted ? '已结束' : '待行动')
        + '</small></span>' + actions + '</li>';
    }).join('');
    const canGuideDraw = state.supportsGuidedAiDraw && state.deckRevision && shouldDrawAi;
    const drawAi = (label = '抽取 AI', guidedDraw) => action('draw-ai', label,
      (guidedDraw ? ' data-guided-draw="' + guidedDraw + '" data-deck-revision="' + state.deckRevision + '"' : '')
      + (turnAiAction || !shouldDrawAi ? ' disabled' : ''));
    const guideAction = (value, label) => action('ai-guide', label, ' data-value="' + value + '"'
      + (aiGuide.resolvesMovement(value) && turn.aiMovement?.pending ? ' disabled' : ''));
    let controls = '';
    let guidance = '';
    const planKey = [state.squad?.battleNumber, state.round, step, turn?.aiSignatureId, turn?.aiTarget].join(':');
    if (aiPlanKey !== planKey) {
      aiPlanKey = planKey;
      aiRange = 1;
      aiRouteId = '';
      aiManualMovement = false;
    }
    let route, attackZone;
    let cueText = '';
    if (guideAvailable) {
      if (!step && host) {
        if (canGuideDraw) {
          guidance = '<p>' + aiGuide.steps.start[1] + '</p>';
          controls = drawAi('开始效果已处理，揭示 AI', 'begin');
        } else controls = guideAction('begin', '开始逐步结算');
      }
      if (step) {
        const [title, detail] = aiGuide.steps[step];
        const projection = state.projection;
        const signature = aiGuide.usesSignature(step);
        const current = signature ? { src: projection?.signature, label: '招牌技' } : projection?.ai;
        const targeting = ['target', 'hope-target', 'signature-target'].includes(step);
        const resolving = aiGuide.resolvesMovement(step);
        const targetingRules = window.ATO_CYCLE1_TARGETING;
        const targetCard = window.ATO_CYCLE1_TARGET_CARDS?.get(targetingRules?.cardId(current?.src));
        const zonePreview = path => targetingRules?.zonePreview(state, targetCard, path, window.BattleLOS);
        const cue = window.ATO_AI_CARD_CUE?.(current?.src);
        if (targeting || resolving) {
          const targetName = targeting ? '待选目标' : state.heroes[turn.aiTarget]?.name || '按牌面裁定';
          const nextAction = targeting ? '确定目标' : turn.aiMovement?.pending ? '待结算冲撞'
            : canOpenGuidedDefense(turn) ? '攻击与防御' : '待移动';
          cueText = [cue?.name || current?.label || title, targetName, nextAction].join(' · ');
        }
        guidance = '<div class="room-ai-guide">'
          + ((targeting || resolving) && current?.src ? cardImage('/aibp/' + current.src, cue?.name || current.label || '当前 AI') : '')
          + '<div class="room-ai-step"><strong>' + title + '</strong><p>' + detail + '</p>';
        if (targeting || resolving) {
          guidance += targetPair(turn, targeting);
          if (cue) {
            guidance += '<details class="room-card-condition"' + (targeting ? ' open' : '') + '><summary>牌面目标顺序</summary><ol>'
              + (targetCard?.lines.map(line => line.text) || cue.conditions).map(condition => '<li>' + escape(condition) + '</li>').join('') + '</ol></details>';
          }
        }
        if (resolving) guidance += statusOpenButton(turn.aiTarget);
        if (targeting && host) guidance += renderAiTargetChoice(step, current?.src, targetCard);
        if (resolving && state.board) {
          guidance += '<button type="button" data-forced-context="ai"'
            + (Number.isInteger(turn.aiTarget) ? ' data-forced-seat="' + turn.aiTarget + '"' : '')
            + '>结算击退／推斥／拖拽</button>';
        }
        if (resolving && Number.isInteger(turn.aiTarget)) {
          if (turn.aiMovement) {
            guidance += aiMovementResult(turn.aiMovement, host, action);
          } else if (turn.aiManualMovementEnded) {
            guidance += '<p>已结束本次手动移动。</p>';
          } else if (!host) {
            guidance += '<p>房主执行移动后，版图会同步路线和冲撞标记。</p>';
          } else if (aiManualMovement) {
            guidance += '<p>用版图上的「移动骇物」按牌面结算。</p>'
              + action('ai-manual-movement', '返回常规路线');
          } else {
            const routes = aiGuide.apostleRoutes(state, aiRange, window.BattleTerrain, window.BattleLOS);
            if (targetCard?.zone) {
              const includesTarget = path => Number(zonePreview(path)?.seats.includes(turn.aiTarget));
              routes.sort((a, b) => includesTarget(b) - includesTarget(a));
            } else {
              guidance += '<label>有效射程（近战 1 格） <input data-ai-range type="number" min="1" max="20" value="' + aiRange + '"></label>';
            }
            route = routes.find(path => path.id === aiRouteId) || routes[0];
            if (route) {
              guidance += '<div class="room-ai-route-options" role="group" aria-label="常规移动路线">' + routes.map((path, i) =>
                  '<button type="button" data-ai-route="' + path.id + '" aria-pressed="' + (route === path) + '">'
                  + '<strong>' + (path.steps ? path.label : '原地就位') + (i === 0 ? ' · 推荐' : '') + '</strong><small>'
                  + path.steps + ' 格 · ' + (path.collisions ? '冲撞 ' + path.collisions + ' 位泰坦' : '避开泰坦') + '</small></button>').join('')
                + '</div><small>最短正交路线，未对齐时逐格换轴。地形不影响路线。</small>';
              if (Object.hasOwn(aiHeadings, route.facing)) {
                const begin = route.firstFacing;
                guidance += '<p>' + (route.steps ? '起步朝' + aiHeadings[begin] + ' · ' : '')
                  + '落点／攻击前朝' + aiHeadings[route.facing] + '</p>';
                if (route.crossedSeats.length) guidance += '<p class="room-ai-collision-preview">冲撞预览：'
                  + route.crossedSeats.map(seat => escape(state.heroes[seat].name)
                    + (route.endSeats.includes(seat) ? '（落点重叠）' : '')).join('、') + '</p>';
                const routeAttrs = ' data-value="' + route.id + '" data-route-stamp="' + escape(aiGuide.routeStamp(state, route)) + '"';
                guidance += '<div class="room-ai-move-actions">'
                  + action('board-ai-route', route.steps ? '按所选路线移动' : '按推荐朝向就位', routeAttrs)
                  + (route.steps ? action('ai-face', '只转到起步朝向', ' data-value="' + begin + '"') : '') + '</div>';
              }
            } else if (state.board?.apostleMovement) {
              guidance += '<p>已走路线无法按当前目标和射程继续推荐。请撤回不符的步数，或按牌面手动处理。</p>';
            }
            guidance += action('ai-manual-movement', '按牌面手动移动');
          }
        }
        if (resolving && (host || turn.aiMovement || turn.aiManualMovementEnded)) {
          attackZone = zonePreview(route);
          if (attackZone) {
            const names = attackZone.seats.map(seat => state.heroes[seat].name).join('、');
            guidance += '<p class="room-ai-zone-summary"><strong>'
              + (route ? '落点区域预览' : '当前区域预览') + '</strong> · '
              + escape(names || '该区域内没有泰坦') + '</p>';
          }
        }
        if (host && canOpenGuidedDefense(turn)) {
          guidance += '<div class="room-ai-defense"><strong>攻击结算</strong>'
            + evasionStatsMarkup(cardEvasion(current))
            + action('guide-defense', '去闪避／防御')
            + '<small>先核对剩余命中，再按牌面决定护甲和攻击后效果。</small></div>';
        }
        const hope = projection?.hopeEnds;
        if (step === 'other' && hope) guidance += '<p>希望终结生效，处理完其他行动后执行招牌技。</p>';
        guidance += '</div></div>';
        if (host) {
          if (step === 'start' || step === 'draw') {
            if (projection?.aiPending) controls = guideAction('start', '确认已揭示');
            else controls = drawAi(step === 'start' ? '开始效果已处理，抽取 AI' : '抽取 AI');
            if (!shouldDrawAi && !projection?.aiPending) guidance += '<p>请先由房主在 AIBP 同步牌堆。</p>';
          } else if (step === 'resolve') {
            if (projection?.aiPending && state.deckRevision && current?.src) {
              controls = action('ai-guide-discard', '结算完毕，弃置 AI', turn.aiMovement?.pending ? ' disabled' : '');
            } else if (!projection?.aiPending) controls = guideAction('resolve', '牌面已处理');
          } else if (step === 'hope-resolve' || step === 'signature-resolve') controls = guideAction(step, '招牌技已结算');
          else if (!targeting) {
            if (step === 'other') controls = canGuideDraw ? drawAi('揭示额外 AI', 'extra') : guideAction('extra', '结算额外 AI');
            if (projection?.signature && !projection.aiPending && (step === 'ready' || step === 'other' && !hope)) {
              controls = guideAction('signature-begin', '结算招牌技') + controls;
            }
            if (step === 'other' && hope) controls = guideAction('hope', '结算招牌技 · 希望终结') + controls;
            else controls += action('turn-phase', '结束骇物轮次', ' data-value="titans"');
          }
        }
      }
    } else if (host) {
      controls = !turn ? action('turn-phase', '进入骇物轮次', ' data-value="apostle"')
        + action('turn-phase', '进入泰坦轮次', ' data-value="titans"')
      : !titans ? (shouldDrawAi ? drawAi() : '') + action('turn-phase', '结束骇物轮次', ' data-value="titans"')
        : action('round', '下一轮 · 骇物行动',
          ' title="开始下一轮，回正阿尔戈能力"' + (everyoneFinished ? '' : ' disabled'));
      if (titans && state.board && state.projection?.signature) controls = action('ai-guide', '结算招牌技',
        ' data-value="signature-begin"' + (attackInProgress(turn) || turn.actions && state.board.titanMoves?.[turn.seat] ? ' disabled' : '')) + controls;
    }
    const hint = !turn ? '' : !titans ? '<p>泰坦仍可结算闪避、击退和推斥。</p>'
      : everyoneFinished ? '<p>结算本轮结束效果后，由房主开启下一轮。</p>'
        : activeSeat === null ? '<p>可在版图直接开始第一项行动。</p>' : '';
    const back = host && turn ? action('turn-undo', '上一步', state.canUndoTurn ? ''
      : ' disabled title="仅可撤回刚才的轮次操作；其他战斗操作已发生时无法撤回。"') : '';
    const bonusSeatAttr = seat => ' data-seat="' + seat + '"';
    const ownsBonus = bonus && (host || actor.role === 'player' && actor.seat === bonus.seat);
    const bonusChoices = host ? state.heroes.map((hero, seat) => canStartBonusAttack(seat)
      ? action('bonus-attack-start', rollAvatar(seat) + escape(hero.name), bonusSeatAttr(seat)) : '').join('') : '';
    const bonusControls = ownsBonus ? action('bonus-attack-open', '继续奖励攻击', bonusSeatAttr(bonus.seat))
      : bonus ? '' : bonusChoices ? '<details class="room-turn-bonus"><summary>结算奖励攻击</summary><small>按牌面触发，选择攻击者。</small>'
        + '<div class="room-ai-targets">' + bonusChoices + '</div></details>'
        : actor.role === 'player' && canStartBonusAttack(actor.seat)
          ? action('bonus-attack-start', '结算奖励攻击', bonusSeatAttr(actor.seat)) : '';
    if (!guidance && !bonus && state.board && (state.projection?.aiPending || signatureActive)) {
      controls += statusOpenButton(turn?.aiTarget) + '<button type="button" data-forced-context="ai"'
        + (Number.isInteger(turn?.aiTarget) ? ' data-forced-seat="' + turn.aiTarget + '"' : '')
        + '>结算击退／推斥／拖拽</button>';
    }
    const actions = bonus ? (bonusControls ? '<div class="room-turn-controls">' + bonusControls + '</div>' : '')
      : controls || back || bonusControls ? '<div class="room-turn-controls">' + back + controls + bonusControls + '</div>' : '';
    const summary = turnWindow.querySelector('[data-card-cue]');
    if (summary.textContent !== cueText) summary.textContent = cueText;
    summary.hidden = !cueText;
    turnBar.classList.toggle('has-card-cue', Boolean(cueText));
    roomBoard?.setAiRoute(route, attackZone?.cells);
    const count = host && aiGuide.retaliationCount(state, state.hostBattleDeck?.data.tokens || state.projection?.tokens);
    let reminder = '';
    if (count && state.deckRevision) {
      const key = [aiRound, turn.phase, state.deckRevision].join(':');
      const deferred = turn.retaliationDeferred === state.deckRevision;
      if (!deferred && promptedRetaliation !== key) {
        promptedRetaliation = key;
        turnWindow.open = true;
      }
      reminder = '<section class="room-ai-collisions"><strong>以拳还拳 · ' + count + ' 枚标记</strong><p>'
        + (deferred ? '已暂缓，可在这里继续结算。' : '当前动作已结束。是否移除全部标记并执行招牌技？')
        + '</p>' + action('hekaton-retaliation', '移除标记并结算招牌技', ' data-value="resolve"')
        + (deferred ? '' : action('hekaton-retaliation', '暂不结算', ' data-value="defer"')) + '</section>';
    }
    const next = reminder + (bonus ? '' : guidance) + responseOpenButton('ai') + actions + (step && !signatureActive ? '' : '<ul>' + roster + '</ul>') + hint;
    if (turnMarkup !== next) {
      turnMarkup = next;
      const body = turnWindow.querySelector('[data-turn-body]');
      const bonusPickerOpen = body.querySelector('.room-turn-bonus')?.open;
      const conditionOpen = body.dataset.cueStep === planKey ? body.querySelector('.room-card-condition')?.open : undefined;
      body.dataset.cueStep = planKey;
      const targetDetailsOpen = body.querySelector('.room-ai-target-details[open]')?.dataset.aiTargetContext;
      body.innerHTML = next;
      const conditions = body.querySelector('.room-card-condition');
      if (conditions && conditionOpen !== undefined) conditions.open = conditionOpen;
      const bonusPicker = body.querySelector('.room-turn-bonus');
      if (bonusPicker) bonusPicker.open = Boolean(bonusPickerOpen);
      const targetDetails = body.querySelector('.room-ai-target-details');
      if (targetDetails && targetDetails.dataset.aiTargetContext === targetDetailsOpen) targetDetails.open = true;
      if (!bonus) renderApostleFlow(body, step, guideAvailable);
    }
  }

  function renderApostleFlow(body, step, guideAvailable) {
    if (!guideAvailable) return;
    let current = 0;
    if (step === 'other' || step === 'ready') current = 4;
    else if (step?.endsWith('target')) current = 1;
    else if (aiGuide.resolvesMovement(step)) {
      current = body.querySelector('[data-ai-range], [data-turn-action="ai-manual-movement"], .room-ai-collisions') ? 2 : 3;
    }

    const flow = document.createElement('div');
    flow.className = 'room-style-ai-flow';
    const progress = document.createElement('ol');
    progress.className = 'room-style-ai-progress';
    progress.setAttribute('aria-label', '指令技结算流程');
    for (const [i, name] of ['开始与揭示', '确定目标', '移动与冲撞', '攻击与效果', '弃牌与轮末'].entries()) {
      const item = document.createElement('li');
      item.textContent = name;
      if (i === current) item.setAttribute('aria-current', 'step');
      progress.append(item);
    }
    flow.append(progress);
    if (current === 3 && step === 'resolve') {
      const controls = body.querySelector('.room-turn-controls');
      if (actor.role === 'host' && controls && state.projection?.signature && state.projection.aiPending && state.projection.ai?.src) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'room-style-ai-settle';
        button.textContent = '结算招牌技';
        button.dataset.turnAction = 'ai-guide';
        button.dataset.value = 'signature-begin';
        button.dataset.sourceAi = state.projection.ai.src;
        button.disabled = Boolean(state.turn.responseWindow || state.turn.aiMovement?.pending || (state.board?.apostleMovement && !state.turn.aiMovement));
        controls.insertBefore(button, controls.querySelector('button:not([data-turn-action="turn-undo"])'));
      }
    } else if (current === 3 && aiGuide.usesSignature(step)) {
      const checklist = document.createElement('section');
      checklist.className = 'room-style-ai-checklist';
      checklist.id = 'room-style-ai-checklist';
      const label = document.createElement('h4');
      label.textContent = '攻击与后续结算顺序';
      const list = document.createElement('ol');
      for (const instruction of [
        '按牌面确认谁受到攻击，再投闪避并核对格挡后的剩余命中。',
        '有剩余命中且会获得凶险时，按需投护甲，再录入净凶险并核对创伤。',
        '按牌面核对攻击后效果，包括净凶险为 0 时仍会触发的效果。完成后再弃置指令技，或确认招牌技已结算。',
      ]) {
        const item = document.createElement('li');
        item.textContent = instruction;
        list.append(item);
      }
      checklist.append(label, list);
      const controls = body.querySelector('.room-turn-controls');
      if (controls) {
        const settle = document.createElement('button');
        settle.className = 'room-style-ai-settle';
        settle.type = 'button';
        settle.textContent = '招牌技结算顺序';
        settle.setAttribute('aria-controls', checklist.id);
        const update = open => {
          checklist.hidden = !open;
          settle.setAttribute('aria-expanded', String(open));
        };
        update(turnWindow.dataset.aiChecklistOpen === String(current));
        settle.addEventListener('click', () => {
          const open = checklist.hidden;
          turnWindow.dataset.aiChecklistOpen = open ? String(current) : '';
          update(open);
          if (open) {
            turnWindow.scrollTop += checklist.getBoundingClientRect().top - turnWindow.getBoundingClientRect().top
              - turnWindow.querySelector('summary').offsetHeight - 6;
          }
        });
        const firstAction = controls.querySelector('button:not([data-turn-action="turn-undo"])');
        controls.insertBefore(settle, firstAction);
        flow.append(checklist);
      }
    }
    body.prepend(flow);
  }

  function canAssignTurn(seat) {
    const turn = state.turn;
    const hero = state.heroes[seat];
    return actor.role === 'host' && !hostPersonalView && !state.closed && turn?.phase === 'titans'
      && turn.seat === null && !turn.responseWindow && !turn.bonusAttack && hero && hero.condition !== 'dead' && !turn.finished.includes(seat);
  }

  function turnAssignmentMarkup() {
    const turn = state.turn;
    const hint = pendingTurnControl ? '正在同步回合…' : turn?.phase !== 'titans' ? '进入泰坦轮次后可分配回合。'
      : turn.bonusAttack ? '请先结算奖励攻击。'
        : turn.seat !== null ? '等当前英雄结束回合后可分配。'
          : state.heroes.some((_, seat) => canAssignTurn(seat)) ? '选择下一位行动的英雄。' : '本轮没有可分配的英雄。';
    const heroes = state.heroes.map((hero, seat) => {
      const label = hero.condition === 'dead' ? '死亡' : turn?.finished.includes(seat) ? '本轮已结束'
        : turn?.seat === seat ? '行动中' : '';
      return '<li><button type="button" data-action="assign-turn" data-seat="' + seat + '"'
        + (!pendingTurnControl && canAssignTurn(seat) ? '' : ' disabled') + '>'
        + rollAvatar(seat) + '<strong>' + escape(hero.name) + '</strong>'
        + (label ? '<small>' + label + '</small>' : '') + '</button></li>';
    }).join('');
    return '<p class="room-turn-assignment-hint" role="status">' + hint
      + '</p><ul class="room-turn-assignment" aria-label="选择行动英雄">' + heroes + '</ul>';
  }

  function renderTools() {
    const personal = actor.role !== 'viewer' && !state.closed;
    const seat = personalSeat();
    root.classList.toggle('battle-room-personal', personal);
    dock.hidden = !personal;
    if (!personal) closeTools();
    movementShortcut.hidden = !state.board || !combatTabs.hidden;
    bossShortcut.hidden = !state.board;
    const canJumpToBoss = actor.role === 'host' && !hostPersonalView && fullBossPanel;
    bossJump.hidden = !state.board || !canJumpToBoss;
    bossTool.hidden = !state.board || Boolean(canJumpToBoss);
    assignTurnTool.hidden = !personal || actor.role !== 'host' || hostPersonalView;
    const forced = forcedMovementSeat() !== null;
    if (forced !== (movementShortcut.dataset.forced === 'true')) {
      movementShortcut.dataset.forced = String(forced);
      movementShortcut.textContent = forced ? '非主动移动' : '移动';
    }
    for (const href of ['#room-equipment', '#room-status']) {
      quick.querySelector('a[href="' + href + '"]').hidden = !state.heroes[actor.role === 'host' ? equipmentSeat : seat];
    }
    if (!personal || !activeTool) return;
    const markup = {
      rolls: latestHeroRolls,
      argo: () => argoAbilities() || '<p>本场尚未准备阿尔戈能力。</p>',
      apostle: () => roomProjection(true),
      trauma: traumaToolMarkup,
      assign: turnAssignmentMarkup,
    }[activeTool]();
    if (markup !== toolsMarkup) {
      const focused = toolsBody.contains(document.activeElement) ? document.activeElement : null;
      const focusKey = focused?.dataset.action || focused?.dataset.traumaDialog;
      toolsBody.innerHTML = markup;
      toolsMarkup = markup;
      if (focusKey) [...toolsBody.querySelectorAll('button:not(:disabled)')].find(button =>
        (button.dataset.action || button.dataset.traumaDialog) === focusKey
        && button.dataset.key === focused.dataset.key && button.dataset.seat === focused.dataset.seat
        && button.dataset.draw === focused.dataset.draw && button.dataset.rollId === focused.dataset.rollId
        && (focusKey === 'roll-reaction' ? button.getAttribute('aria-label') === focused.getAttribute('aria-label')
          : button.dataset.value === focused.dataset.value))?.focus({ preventScroll: true });
    }
  }

  const roomStatuses = window.ATO_ROOM_STATUS_CARDS;

  function traumaOptions(auto = false) {
    return (auto ? '<option value="auto">按泰坦创伤表</option>' : '')
      + Object.entries(traumaDecks).map(([key, name]) => '<option value="' + key + '">' + name + '</option>').join('');
  }

  function traumaCardList(seat, editable) {
    return (state.trauma?.drawn || []).filter(item => item.seat === seat
      && !(item.kept && item.card.return === 'retained_condition')).map(item => {
      const { card } = item;
      const data = ' data-seat="' + seat + '" data-draw="' + escape(item.id) + '"';
      const act = (operation, label) => '<button type="button" data-action="trauma-resolve" data-value="' + operation + '"' + data + '>' + label + '</button>';
      const shuffle = card.deck === 'obol' || card.return?.startsWith('shuffle');
      const grant = roomStatuses.cards[card.statusGrant];
      const retain = card.return === 'retained_condition';
      const actions = grant ? act('grant', '获得' + grant.name + '并归底') + act('bottom', '按牌面处理后归底')
        : retain ? act('keep', '保留为状态创伤') + act('bottom', '按牌面处理后归底')
          : (!item.kept ? act('keep', '保留') : '') + (card.return === 'temporary' ? act('bottom', '移除临时牌')
            : shuffle ? act('shuffle', '结算并洗回') : act('bottom', '结算并放回牌底') + act('shuffle', '按卡文洗回'));
      return '<li>' + (card.art ? cardImage('../aibp/images/trauma/' + card.art, card.name) : '<p>' + escape(card.note) + '</p>')
        + '<strong>' + escape(card.name) + '</strong><small>' + traumaDecks[card.deck] + ' · 凶险 ' + item.danger
        + (item.kept ? ' · 持续' : ' · 待结算') + '</small>'
        + (card.statusHint || card.statusNote ? '<small>' + escape(card.statusHint || card.statusNote) + '</small>' : '')
        + (editable ? '<div class="room-trauma-actions">' + actions + '</div>' : '') + '</li>';
    }).join('');
  }

  function traumaControls(hero, seat, editable) {
    if (!state.trauma) return '';
    const canDraw = editable && hero.condition !== 'dead';
    const button = (mode, label) => '<button type="button" data-trauma-dialog="' + mode + '" data-seat="' + seat + '">' + label + '</button>';
    const cards = traumaCardList(seat, editable);
    const track = state.trauma.tracks[seat];
    const level = track && window.ATO_GEAR_INVENTORY.traumaDeckLabel(track[hero.stats.danger - 1]);
    return '<section class="room-trauma-hero"><div class="room-trauma-actions">'
      + (canDraw ? button('hit', '结算受击') + button('draw', '抽创伤') + button('gain', '获得凶险') : '')
      + '</div>' + (canDraw && !track ? '<small>当前泰坦缺少创伤表。可在泰坦管理配置，或按卡文指定牌库。</small>'
        : level ? '<small>当前凶险对应 · ' + escape(level) + '</small>' : '')
      + (cards ? '<ul class="room-trauma-cards">' + cards + '</ul>' : '') + '</section>';
  }

  function roomTrauma() {
    if (!state.trauma) return actor.role === 'host' && !state.closed
      ? '<button type="button" data-trauma-dialog="setup">准备创伤牌库</button>' : '';
    const { cycle, tutorial, counts, latest: recent } = state.trauma;
    const latest = recent ? '<details class="room-trauma-latest"' + (root.querySelector('.room-trauma-latest')?.dataset.draw !== recent.id || root.querySelector('.room-trauma-latest')?.open ? ' open' : '')
      + ' data-draw="' + escape(recent.id) + '"'
      + '><summary>最近揭示 · ' + escape(state.heroes[recent.seat].name) + ' · ' + escape(recent.card.name) + '</summary>'
      + (recent.card.art ? cardImage('../aibp/images/trauma/' + recent.card.art, recent.card.name) : '<p>' + escape(recent.card.note) + '</p>')
      + '</details>' : '';
    return '<section class="room-trauma-summary"><h3>创伤牌库</h3><small>故事集 ' + escape(cycle.slice(1)) + (tutorial ? ' · 教程' : '')
      + ' · ' + Object.entries(counts).map(([deck, count]) => traumaDecks[deck] + ' ' + count).join(' · ') + '</small>'
      + (actor.role === 'host' && !state.closed ? '<button type="button" data-trauma-dialog="manage">调整本场牌库</button> <a href="/aibp/trauma" target="_blank" rel="noopener">存档牌库</a>' : '') + latest + '</section>';
  }

  function traumaToolMarkup() {
    const seat = personalSeat() ?? (actor.role === 'host' ? equipmentSeat : null);
    const hero = state.heroes[seat];
    return roomTrauma() + (hero ? traumaControls(hero, seat, !state.closed) : '');
  }

  function updateHitTraumaPreview() {
    const form = traumaDialog.querySelector('form[data-hit-trauma-seat]');
    if (!form) return;
    const seat = Number(form.dataset.hitTraumaSeat);
    const input = form.elements.namedItem('amount');
    const amount = input.valueAsNumber;
    const current = state.heroes[seat]?.stats.danger;
    form.querySelector('[data-trauma-step="-1"]').disabled = !Number.isFinite(amount) || amount <= Number(input.min);
    form.querySelector('[data-trauma-step="1"]').disabled = amount >= Number(input.max);
    let text = '输入净凶险以预览创伤牌库。';
    if (input.validity.valid && Number.isInteger(current)) {
      const danger = current + amount;
      const selected = form.elements.namedItem('deck').value;
      const inventory = window.ATO_GEAR_INVENTORY;
      const { deck } = inventory.traumaDrawTarget(danger, state.trauma?.tracks?.[seat], selected, 'hit');
      const label = inventory.traumaDeckLabel(deck);
      const preview = amount === 0 || deck === 'none' ? '不抽取创伤牌'
        : label ? '预计抽取：' + label : '缺少创伤表，请按牌面选牌库';
      text = '当前凶险 ' + current + ' → 结算凶险 ' + danger + ' · ' + preview;
    }
    const output = form.querySelector('[data-hit-trauma-preview]');
    if (output.textContent !== text) output.textContent = text;
  }

  function openTraumaDialog(mode, seat, defenseRoll) {
    const title = { setup: '准备创伤牌库', manage: '调整本场创伤牌库', hit: '结算受击', draw: '抽创伤', gain: '获得凶险' }[mode];
    const name = state.heroes[seat]?.name;
    let fields = '';
    if (mode === 'setup') {
      fields = '<label>故事集 <select name="cycle" required><option value="">请选择</option>'
        + [1,2,3,4,5].map(n => '<option value="c' + n + '">' + n + '</option>').join('')
        + '</select></label><label><input type="checkbox" name="tutorial"> 教程战</label>';
    } else if (mode === 'manage') {
      const catalog = state.trauma.catalog;
      const options = catalog.filter(card => !card.held).map(card =>
        '<option value="' + escape(card.id) + '">' + escape(card.name) + (catalog.filter(item => item.name === card.name).length > 1 ? ' [' + escape(card.id.split('_').pop().toUpperCase()) + ']' : '') + ' · ' + traumaDecks[card.deck] + (card.inPlay ? ' · 已加入' : ' · 未加入') + '</option>').join('');
      fields = '<p>本场调整随战斗结束清除。长期变更请到存档牌库设置。</p><p>按科技或事件指示操作。觉醒版和哈迪斯版会替换原牌；哈迪斯版仍在凶险达到 21 时入库。</p>'
        + '<button type="submit" name="awakening" value="1" formnovalidate>应用觉醒牌库变化（加入觉醒并替换你已死亡）</button>'
        + '<label>卡牌 <select name="card" required>' + options + '</select></label>'
        + '<label>操作 <select name="operation"><option value="add">加入或替换</option><option value="remove">移出牌库</option></select></label>';
    } else if (mode === 'draw') {
      fields = '<label>牌库 <select name="deck">' + traumaOptions(true) + '</select></label><small>当前凶险 ' + state.heroes[seat].stats.danger + '</small>';
    } else if (mode === 'hit') {
      fields = '<div class="room-trauma-amount"><label for="room-trauma-amount">护甲减免后的净凶险</label>'
        + '<div class="room-dice-stepper"><button type="button" data-trauma-step="-1" aria-label="减少净凶险">−</button>'
        + '<input id="room-trauma-amount" aria-describedby="room-hit-trauma-preview" name="amount" type="number" min="0" max="99" value="0" required autofocus>'
        + '<button type="button" data-trauma-step="1" aria-label="增加净凶险">＋</button></div></div>'
        + '<label>牌库 <select name="deck">' + traumaOptions(true) + '</select></label>'
        + '<p id="room-hit-trauma-preview" class="room-hit-trauma-preview" data-hit-trauma-preview role="status"></p>';
    } else {
      fields = '<label>增加的凶险 <input name="amount" type="number" min="0" max="99" required></label>'
        + '<small>非攻击来源，只有超过 9 才触发抽取。</small>';
    }
    traumaDialog.innerHTML = '<form' + (mode === 'hit' ? ' data-hit-trauma-seat="' + seat + '"' : '')
      + '><h3>' + title + (name ? ' · ' + escape(name) : '') + '</h3>' + fields
      + '<div class="room-trauma-actions"><button type="button" data-trauma-cancel>取消</button><button type="submit">确认</button></div></form>';
    traumaDialog.querySelector('[data-trauma-cancel]').onclick = () => traumaDialog.close();
    const form = traumaDialog.querySelector('form');
    if (mode === 'hit') {
      const input = form.elements.namedItem('amount');
      form.oninput = updateHitTraumaPreview;
      form.onclick = event => {
        const button = event.target.closest('[data-trauma-step]');
        if (!button) return;
        const value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0;
        input.value = Math.max(Number(input.min), Math.min(Number(input.max), Math.round(value) + Number(button.dataset.traumaStep)));
        updateHitTraumaPreview();
      };
      updateHitTraumaPreview();
    }
    form.onsubmit = event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const action = { id: crypto.randomUUID(), seat };
      if (mode === 'setup') Object.assign(action, { type: 'trauma-setup', cycle: fields.get('cycle'), tutorial: fields.has('tutorial') });
      else if (mode === 'manage') Object.assign(action, event.submitter?.name === 'awakening' ? { type: 'trauma-awakening' }
        : { type: 'trauma-deck', card: fields.get('card'), operation: fields.get('operation') });
      else Object.assign(action, { type: 'trauma-draw', mode, deck: fields.get('deck') || 'auto', amount: Number(fields.get('amount')) });
      if (mode === 'hit' && defenseRoll) action.defenseRoll = defenseRoll;
      traumaDialog.close();
      send(action);
    };
    traumaDialog.showModal();
    window.ATO_LANGUAGE?.refresh();
  }

  function heldStatusTrauma(seat) {
    return (state.trauma?.drawn || []).filter(item => item.seat === seat && item.kept && item.card.return === 'retained_condition');
  }

  function statusOpenButton(seat, label = '获得状态牌') {
    if (state.closed || !['host', 'player'].includes(actor.role) || (actor.role === 'host' && state.tableBoss)) return '';
    const target = actor.role === 'player' ? actor.seat : seat;
    return '<button type="button" data-status-open data-seat="' + (target ?? '') + '">' + label + '</button>';
  }

  function statusCards(hero, seat, editable) {
    const held = Object.values(roomStatuses.held(hero)).filter(id => roomStatuses.cards[id]);
    const button = (id, action, label) => '<button type="button" data-status-card="' + action + '" data-status-key="' + id
      + '" data-seat="' + seat + '">' + label + '</button>';
    const cards = held.map(id => {
      const card = roomStatuses.cards[id];
      const src = id === 'impaled' ? '/aibp/ps/MIDASCORE/MIDASCORE_STATUS_X_001.jpg'
        : window.ATO_BATTLE_ASSETS?.conditionSrc(id);
      return '<li>' + cardImage(src, card.name) + '<div><strong>' + card.name + '</strong>'
        + (card.note ? '<small>' + card.note + '</small>' : '')
        + (editable ? '<div class="room-trauma-actions">' + (card.flip && hero.condition !== 'dead'
          ? button(id, 'flip', '翻至' + roomStatuses.cards[card.flip].name) : '')
          + (hero.condition !== 'dead' || card.family !== 'knockdown' ? button(id, 'discard', '弃除') : '') + '</div>' : '') + '</div></li>';
    });
    const trauma = heldStatusTrauma(seat).map(({ card, id }) => '<li>'
      + cardImage(card.art && '/aibp/images/trauma/' + card.art, card.name)
      + '<div><strong>' + escape(card.name) + '</strong><small>状态创伤</small>'
      + (card.statusNote ? '<small>' + escape(card.statusNote) + '</small>' : '')
      + (editable ? '<button type="button" data-action="trauma-resolve" data-value="discard-status" data-seat="' + seat
        + '" data-draw="' + escape(id) + '">弃除并归底</button>' : '') + '</div></li>');
    const gain = editable && hero.condition !== 'dead' ? statusOpenButton(seat) : '';
    if (!gain && !cards.length && !trauma.length) return '';
    return '<section class="room-status-cards"><header><h5>状态卡牌</h5>' + gain + '</header>'
      + (cards.length || trauma.length ? '<ul>' + cards.concat(trauma).join('') + '</ul>' : '') + '</section>';
  }

  function confirmStatusDeath(seat, key) {
    if (!roomStatuses.gainResult(state.heroes[seat], key)?.death) return false;
    return window.confirm('重复获得' + roomStatuses.cards[key].name + '会导致死亡。已按牌面核对免疫及其他效果，确认记录死亡吗？')
      ? true : null;
  }

  function changeStatusCard(seat, key, operation) {
    const confirmDeath = operation === 'gain' && confirmStatusDeath(seat, key);
    if (confirmDeath === null) return false;
    send({ id: crypto.randomUUID(), type: 'status-card', seat, key, operation, confirmDeath });
    return true;
  }

  function openStatusFrom(event) {
    const button = event.target.closest('[data-status-open]');
    if (!button || !state || state.closed) return false;
    event.stopPropagation();
    const requestedSeat = button.dataset.seat === '' ? null : Number(button.dataset.seat);
    const seats = state.heroes.map((hero, seat) => ({ hero, seat })).filter(({ hero, seat }) =>
      hero.condition !== 'dead' && (actor.role === 'host' || actor.role === 'player' && actor.seat === seat));
    if (!seats.length) return true;
    const options = Object.entries(roomStatuses.cards).filter(([, card]) => !card.boss || card.boss === (state.board?.apostle || state.tableBoss));
    const dialog = document.createElement('dialog');
    dialog.className = 'room-trauma-dialog';
    dialog.setAttribute('aria-label', '获得状态牌');
    dialog.innerHTML = '<form><h3>获得状态牌</h3><label>泰坦<select name="seat">'
      + seats.map(({ hero, seat }) => '<option value="' + seat + '"' + (seat === requestedSeat ? ' selected' : '')
        + '>' + escape(hero.name) + '</option>').join('')
      + '</select></label><label>牌面指定状态<select name="card" required><option value="">请选择</option>'
      + options.map(([id, card]) => '<option value="' + id + '">' + card.name + '</option>').join('')
      + '</select></label><p aria-live="polite"></p><footer class="room-trauma-actions"><button type="button" data-cancel>取消</button>'
      + '<button type="submit">确认获得</button></footer></form>';
    const form = dialog.querySelector('form');
    form.onchange = () => {
      const id = form.elements.card.value;
      const result = roomStatuses.gainResult(state.heroes[Number(form.elements.seat.value)], id);
      form.querySelector('p').textContent = result?.death ? '按牌面核对重复获得引发的死亡。'
        : result?.duplicate ? '已持有这类状态牌。' : result ? '结算后持有' + roomStatuses.cards[result.id].name + '。' : '';
    };
    form.onsubmit = event => {
      event.preventDefault();
      if (changeStatusCard(Number(form.elements.seat.value), form.elements.card.value, 'gain')) dialog.close();
    };
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    root.append(dialog);
    dialog.showModal();
    return true;
  }

  function heroCard(hero, seat, { equipmentOnly = false } = {}) {
    const own = seat === (actor.role === 'host' ? equipmentSeat : personalSeat());
    const editable = !state.closed && ((actor.role === 'host' && !state.tableBoss) || (actor.role === 'player' && actor.seat === seat));
    const art = window.ATO_BATTLE_ASSETS;
    const titan = hero.titan ? escape(window.ATO_GEAR_INVENTORY.titanLabel(hero.titan)) : '未分配泰坦';
    const titanArt = hero.titan && art?.titanArt(hero.titan);
    const inventory = window.ATO_GEAR_INVENTORY;
    const patterns = inventory.TITAN_PATTERNS.filter(pattern => hero.titan?.patternIds?.includes(pattern.id));
    const patternCards = patterns.map(item => playableCard({ item, type: 'pattern-card', seat,
      value: hero.patternCards?.[item.id] || 'ready', src: '../' + item.art, editable })).join('');
    const titanImage = titanArt ? cardImage(titanArt.src, titanArt.name, 'battle-room-titan-art', art.thumbSrc(titanArt.name)) : '';
    const portrait = heroPortrait(hero);
    const avatar = portrait ? '<img class="battle-room-avatar" src="../hero/assets/' + portrait + '" alt="">' : '';
    const gearCards = item => Array.from({ length: Math.min(item.count, 48) }, (_, slot) => playableCard({
      item, type: 'gear-card', seat, slot, value: gearState(item, slot),
      src: art?.gearSrc(item.id, roomLanguage), thumb: art?.gearThumbSrc(item.id, roomLanguage), editable, detail: item.count > 1 ? String(slot + 1) + '/' + item.count : '',
    })).join('') + (item.count > 48 ? '<li>' + escape(item.name) + ' 另有 ' + (item.count - 48) + ' 件</li>' : '');
    const gear = inventory.groupGear(hero.gear, item => item.category).map(group => '<div class="room-card-group"><h5>'
      + group.label + (own ? ' <small>' + group.items.reduce((count, item) => count + item.count, 0) + ' 件</small>' : '') + '</h5><ul class="battle-room-card-list">' + group.items.map(gearCards).join('') + '</ul></div>').join('');
    const mnemos = hero.mnemos.map(item => playableCard({
      item, type: 'mnemos-card', seat, value: item.state || 'ready', src: art?.mnemosSrc(item.id), thumb: art?.thumbSrc(item.id),
      memory: memoryCatalog.get(item.id), editable, detail: item.fated ? '命业旧忆' : item.progress + '/' + item.limit,
    })).join('');
    const stats = Object.entries(statNames).map(([key, label]) => '<div>'
      + marker('../hero/assets/tri_' + key + '.png', label)
      + buttons('stat', key, hero.stats[key], seat, label, 30, editable) + '</div>').join('');
    const markerGlyph = { despair: 'M3 4h10l-2 7-3 3-3-3z M9 4 6.5 8h3L7 12', ambrosia: 'M8 1C7 5 3 7 3 10a5 5 0 0 0 10 0C13 7 9 4 8 1z M5.5 10a2.5 2.5 0 0 0 2.5 2.5' };
    const markers = Object.entries(titanMarkerNames).map(([key, label]) => '<div data-titan-marker="' + key + '">'
      + '<span class="room-titan-marker-name"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="' + markerGlyph[key] + '"/></svg>' + label + '</span>'
      + buttons('titan-marker', key, hero.markers?.[key] ?? 0, seat, label, 99, editable) + '</div>').join('');
    const conditionField = editable ? '<select data-condition="' + seat + '" aria-label="' + escape(hero.name) + '的泰坦状态">'
      + Object.entries(conditionNames).map(([key, label]) => '<option value="' + key + '"' + (key === hero.condition ? ' selected' : '') + '>' + label + '</option>').join('')
      + '</select>' : '<small>' + conditionNames[hero.condition] + '</small>';
    const conditionPaths = {
      standing: 'M8 6v5m-3-3 3-2 3 2M6 14l2-3 2 3',
      down: 'M5 10h6l3 2M8 10l2 3M2 14h12',
      rising: 'M6 7l3 3-3 2-1 2m4-4 3 1m0-7V1m-2 2 2-2 2 2',
      dead: 'M5 11H3V6a5 5 0 0 1 10 0v5h-2v3H5zM6 8h.1m3.9 0h.1M8 12v2',
    };
    const conditionKey = Object.hasOwn(conditionNames, hero.condition) ? hero.condition : 'standing';
    const conditionSrc = art?.conditionSrc(conditionKey);
    const conditionIcon = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="' + conditionPaths[conditionKey] + '"/>'
      + ({ standing: '<circle cx="8" cy="3.2" r="1.3"/>', down: '<circle cx="3.1" cy="9" r="1.3"/>',
        rising: '<circle cx="5" cy="4.6" r="1.3"/>' }[conditionKey] || '') + '</svg>';
    const condition = '<span class="room-titan-condition" data-titan-condition="' + conditionKey + '">'
      + (conditionSrc ? cardImage(conditionSrc, '击倒 · ' + conditionNames[conditionKey], 'room-titan-condition-art') : conditionIcon)
      + conditionField + '</span>';
    const last = state.rolls.find(roll => roll.seat === seat);
    const summary = last && (!own || !editable) ? '<p class="battle-room-result" data-dice-summary="' + escape(last.id) + '">最近一次掷骰 · ' + rollSummary(last) + '</p>' : '';
    const hasExhausted = hero.gear.some(item => findGearSlot(item, 'exhausted') >= 0)
      || hero.mnemos.some(card => card.state === 'exhausted') || Object.values(hero.patternCards || {}).includes('exhausted');
    const readyGear = editable && (hero.gear.length || hero.mnemos.length || patterns.length)
      ? '<button type="button" data-action="gear-ready-all" data-seat="' + seat
        + '"' + (hasExhausted ? '' : ' disabled') + '>一键回正</button>' : '';
    const deck = (name, cards) => cards ? '<section class="room-card-group"><h4>' + name + '</h4>'
      + '<ul class="battle-room-card-list">' + cards + '</ul></section>' : '';
    const equipment = '<section class="room-card-group room-loadout-equipment"><h4>' + (own ? '已配装备' : '装备') + '</h4>'
      + (gear || '<p>未分配装备</p>') + '</section>';
    const slotCard = (item, type, slot, value, src, part, detail, thumb) => ({
      key: [type, seat, item.id, slot].join(':'), gearId: type === 'gear-card' ? item.id : '', name: item.name, state: value, src, part, thumb,
      detail: [detail, value === 'discarded' ? '已弃除' : value === 'exhausted' ? '已横置' : ''].filter(Boolean).join(' · '),
      actions: cardStateTools({ item, type, seat, slot, value, editable }),
    });
    const fitting = window.ATO_TITAN_FITTING;
    const loadout = own && fitting ? fitting.render({
      key: 'battle:' + id + ':' + seat, mode: 'battle', titan: hero.titan,
      name: hero.titan ? inventory.titanLabel(hero.titan) : '', panel: titanArt?.src, argonaut: hero.argonaut, zoom: true,
      gear: hero.gear.flatMap(item => Array.from({ length: Math.min(item.count, 48) }, (_, slot) =>
        slotCard(item, 'gear-card', slot, gearState(item, slot), art?.gearSrc(item.id, roomLanguage),
          fitting.part(item.category), item.count > 1 ? (slot + 1) + '/' + item.count : '', art?.gearThumbSrc(item.id, roomLanguage)))),
      references: [
        { key: 'hero', name: hero.name, detail: '英雄', src: portrait && '../hero/assets/' + portrait },
        ...(titanArt ? [{ key: 'titan', name: titanArt.name, detail: '泰坦面板', src: titanArt.src }] : []),
        ...hero.mnemos.map(item => slotCard(item, 'mnemos-card', 0, item.state || 'ready', art?.mnemosSrc(item.id),
          '', item.fated ? '命业旧忆' : '旧忆 · ' + item.progress + '/' + item.limit)),
        ...patterns.map(item => slotCard(item, 'pattern-card', 0, hero.patternCards?.[item.id] || 'ready',
          '../' + item.art, '', item.track ? '创伤样式' : '克拉托斯样式')),
      ],
      kratos: hero.titan && window.ATO_KRATOS_TABLES.preview(window.ATO_KRATOS_TABLES.forHero(hero), hero.stats.rage),
    }) : deck('旧忆', mnemos) + deck('样式卡牌', patternCards) + equipment;
    const exportButton = own && actor.role !== 'viewer'
      ? '<button type="button" class="room-export-loadout" data-export-loadout="' + seat + '"'
        + (exportingLoadout ? ' disabled' : '') + '>' + (exportingLoadout ? '正在生成…' : '导出图片') + '</button>' : '';
    const equipmentPanel = '<section class="room-card-groups"' + (own ? ' id="room-equipment"' : '') + '><div class="room-equipment-head"><h4>'
      + (own ? '战斗配装' : '战斗卡牌') + '</h4><div class="room-loadout-actions">' + readyGear + exportButton
      + '</div></div>' + loadout + '</section>';
    if (equipmentOnly) return '<article class="battle-room-hero" data-hero-seat="' + seat + '">' + equipmentPanel + '</article>';
    return '<article class="battle-room-hero" data-hero-seat="' + seat + '"><header><div class="battle-room-identity">'
      + avatar + '<div><h3>' + escape(hero.name) + '</h3><small>' + escape(hero.player || '待认领') + '</small></div></div>'
      + (own ? '' : titanImage) + '<div class="battle-room-titan-status"><span>' + titan + '</span>' + condition + '</div></header>'
      + '<section class="room-hero-status"' + (own ? ' id="room-status"' : '') + '><h4>状态</h4>'
      + '<div class="room-status-counters"><div class="battle-room-stats" role="group" aria-label="三曲盘">' + stats + '</div>'
      + '<div class="battle-room-stats room-titan-markers" role="group" aria-label="泰坦状态标记">'  + markers + '</div></div>'
      + '<details class="room-modifiers"><summary>属性修正标记</summary><table><thead><tr><th>属性</th><th>剧情永久</th><th>本场持续</th><th>临时</th><th>合计</th></tr></thead><tbody>'
      + Object.entries(inventory.modifierLabels).map(([key,label]) => '<tr><th>' + label + '</th><td>' + (hero.storyModifiers?.[key] || 0)
        + '</td>' + ['battle-', 'temp-'].map(prefix => '<td>' + buttons('titan-marker', prefix + key, hero.markers?.[prefix + key] || 0, seat, label, 99, editable, -99) + '</td>').join('')
        + '<td><b>' + inventory.modifierValue(hero,key) + '</b></td></tr>').join('')
      + '</tbody></table><small>临时标记生效后按牌面移除。本场标记在下一场战斗重置。剧情永久标记在英雄配装中调整。</small></details>'
      + traumaControls(hero, seat, editable) + statusCards(hero, seat, editable) + '</section>'
      + equipmentPanel
      + summary + '</article>';
  }

  async function exportBattleLoadout(seat) {
    const hero = state?.heroes[seat];
    if (!hero || exportingLoadout) return;
    const art = window.ATO_BATTLE_ASSETS;
    const inventory = window.ATO_GEAR_INVENTORY;
    const portrait = heroPortrait(hero);
    const titan = hero.titan && art?.titanArt(hero.titan);
    const titanLabel = hero.titan ? inventory.titanLabel(hero.titan) : '未分配泰坦';
    const gear = inventory.groupGear(hero.gear, item => item.category).flatMap(group => group.items.map(item => ({
      name: item.name, quantity: item.count, art: art?.gearSrc(item.id, roomLanguage), category: group.label,
    })));
    const patterns = inventory.TITAN_PATTERNS.filter(pattern => hero.titan?.patternIds?.includes(pattern.id))
      .map(pattern => ({ name: pattern.name, art: '../' + pattern.art }));
    const memories = hero.mnemos.map(item => item.name + ' · ' + (item.fated ? '命业旧忆' : item.progress + '/' + item.limit));
    exportingLoadout = true;
    render();
    try {
      await window.ATO_LOADOUT_IMAGE.download([{
        name: hero.name, avatar: portrait ? '../hero/assets/' + portrait : '', titanLabel, gear, patterns, memories,
        titan: titan ? { name: titanLabel, art: titan.src } : null,
      }]);
    } catch (error) {
      say(error.message || '导出配装失败，请重试。');
    } finally {
      exportingLoadout = false;
      render();
    }
  }

  function diceDraftKey(seat, mode) {
    return 'ato-room-dice-' + id + '-' + seat + '-' + mode;
  }

  function readDiceDraft(seat, mode) {
    try {
      const draft = JSON.parse(storageGet(diceDraftKey(seat, mode))) || {};
      const context = diceDraftContext(seat, mode);
      return context && draft.attackContext !== context ? {} : draft;
    } catch { return {}; }
  }

  function saveDiceDraft(seat, mode, fields) {
    const context = diceDraftContext(seat, mode);
    const draft = context ? { ...fields, attackContext: context } : fields;
    storageSet(diceDraftKey(seat, mode), JSON.stringify(draft));
  }

  function currentEvasionCard() {
    const projection = state.projection;
    return aiGuide.usesSignature(aiGuide.stepFor(state.turn?.aiGuide))
      ? { src: projection?.signature, label: '当前招牌技' } : projection?.aiPending ? projection.ai : null;
  }

  const signedModifier = n => n > 0 ? '+' + n : String(n);
  function cardEvasion(card, seat = state.turn?.aiTarget) {
    const printed = window.ATO_AI_CARD_CUE?.evasion?.(card?.src, state.projection?.tokens);
    const mod = window.ATO_GEAR_INVENTORY.modifierValue(state.heroes[seat], 'evasion');
    return printed && { ...printed, difficulty:printed.difficulty - mod, modifier:mod };
  }

  function evasionStatsMarkup(evasion) {
    if (!evasion) return '';
    const { dice: count, difficulty, baseDice, baseDifficulty } = evasion;
    const modified = count !== baseDice || difficulty !== baseDifficulty;
    return '<div class="room-evasion-stats"><strong><img class="evasion-stat-icon" src="room-dice-art/d10-1.svg" alt="">闪避骰 ' + count + ' 枚 · <img class="evasion-stat-icon" src="room-dice-art/dodge.webp" alt="">闪避难度 ' + difficulty + '+</strong>'
      + (modified ? '<small>牌面 ' + baseDice + ' 枚 · ' + baseDifficulty + '+，已计入修正标记。' + (evasion.modifier ? '泰坦闪避 ' + signedModifier(evasion.modifier) : '') + '</small>' : '')
      + (count > dice.limits.d10 ? '<small>超过骰盘上限，请按牌面手动处理。</small>' : '')
      + (evasion.condition ? '<small>' + escape(evasion.condition) + '</small>' : '')
      + '</div>';
  }

  function diceDraftContext(seat, mode) {
    if (mode === 'power') return powerDraftContext(seat);
    if (mode !== 'dodge') return '';
    const { aiDeck } = state.projection || {};
    return JSON.stringify([state.squad?.battleNumber, state.round, currentEvasionCard()?.src,
      aiDeck?.count, aiDeck?.discard, state.turn?.aiSignatureId]);
  }

  function powerDraftContext(seat) {
    const attack = attackForPower(seat);
    return attack?.round === state.round ? attack.id : `round-${state.squad?.battleNumber || 0}-${state.round}`;
  }

  function titanPowerDice(seat) {
    return window.ATO_TITAN_PANEL_REFERENCE?.forTitan(state.heroes[seat]?.titan, window.ATO_GEAR_INVENTORY)?.powerDice || {};
  }

  function faceArt(die) {
    return dice.faceMarkup(die, '../aibp/room-dice-art/');
  }

  function animateLatestRoll(prior) {
    const latest = state.rolls.find(roll => roll.id === state.lastBattleRollId);
    if (!latest) return;
    const previous = prior.rolls.find(roll => roll.id === latest.id);
    const rerolled = die => die.rerolled && previous?.dice.some(old => old.id === die.id && !old.rerolled);
    const changed = new Set(latest.dice.filter(die => !previous || rerolled(die)).map(die => die.id));
    if (!changed.size) return;
    const id = CSS.escape(latest.id);
    const cards = [...root.querySelectorAll('.room-roll[data-motion-roll="' + id + '"]')];
    const card = cards.find(node => toolsDialog.open && toolsBody.contains(node) && node.getClientRects().length)
      || cards.find(node => node.getClientRects().length);
    if (!card) return;
    const faces = Array.from(card.querySelectorAll('[data-motion-die]'))
      .filter(die => changed.has(die.dataset.motionDie)).map(die => die.querySelector('.room-die-face'));
    const summaries = root.querySelectorAll('[data-dice-summary="' + id + '"]');
    const activity = state.activity?.[0];
    const activityDetail = activity && ['roll', 'reroll'].includes(activity.kind)
      && activity.id !== prior.activity?.[0]?.id
      ? content.querySelector('[data-dice-activity="' + CSS.escape(activity.id) + '"]') : null;
    void window.ATO_DICE_MOTION?.play(faces.filter(Boolean), [
      ...cards.filter(node => node !== card), ...card.querySelectorAll('[data-dice-reveal]'), ...summaries, activityDetail,
    ]);
  }

  function rollAvatar(seat) {
    const path = heroPortrait(state.heroes[seat]);
    return path ? '<img class="roll-hero-avatar" src="../hero/assets/' + escape(path) + '" alt="">' : '';
  }

  function heroSeatButtons(seat, purpose) {
    const label = purpose === 'roll' ? '选择掷骰英雄' : '选择英雄装备';
    return '<div class="room-seat-tabs" role="group" aria-label="' + label + '">'
      + state.heroes.map((hero, index) => '<button type="button" data-' + purpose + '-seat="' + index + '" aria-pressed="'
        + (index === seat) + '">' + rollAvatar(index) + escape(hero.name) + '</button>').join('') + '</div>';
  }

  function reactions(roll, latest) {
    const by = actor.role === 'host' ? 'host' : 'seat:' + actor.seat;
    const editable = !state.tableBoss && roll.id && actor.role !== 'viewer' && !state.closed && dice.rollOwner(roll, state.squad?.hostSeat) !== by;
    return '<div class="room-roll-reactions">' + dice.reactionGroups(roll, state.heroes, state.squad?.hostSeat)
      .map(({ value, icon, label, people }) => {
        if (!editable && !people.length) return '';
        const own = roll.reactions?.[by] === value;
        const voters = latest ? people.map(({ hero, name }) => {
          const picture = heroPortrait(hero);
          return '<span class="room-reaction-voter" title="' + escape(name) + '" aria-label="' + escape(name) + '">'
            + (picture ? '<img src="../hero/assets/' + escape(picture) + '" alt="">' : escape([...name][0] || ''))
            + '</span>';
        }).join('') : '';
        const labelText = icon + ' ' + people.length;
        const control = editable ? '<button type="button" data-action="roll-reaction" data-roll-id="' + escape(roll.id)
          + '" data-value="' + (own ? 'clear' : value) + '" aria-label="' + label + '" aria-pressed="' + own + '">' + labelText + '</button>'
          : '<span aria-label="' + label + '">' + labelText + '</span>';
        return '<span class="room-reaction-group">' + control + voters + '</span>';
      }).join('') + '</div>';
  }

  function teamActivity() {
    const recent = (state.activity || []).slice(0, 20);
    if (actor.role === 'viewer' || !recent.length) return '';
    const lastMove = state.board?.lastForcedEffect;
    const movementDetails = entry => lastMove && entry.id === lastMove.id
      ? '<details><summary>查看移动详情</summary>' + window.ATO_FORCED_MOVEMENT_UI.logDetail(state, lastMove) + '</details>' : '';
    return '<section class="battle-room-rolls room-team-activity"><h3>队友操作</h3><ol>'
      + recent.map(entry => '<li>' + (entry.seat === null ? '' : rollAvatar(entry.seat))
        + '<div><strong>' + escape(entry.by || '队友') + '</strong> · ' + escape(entry.label)
        + (entry.detail ? '<span data-dice-activity="' + escape(entry.id) + '"> · ' + escape(entry.detail) + '</span>' : '')
        + movementDetails(entry) + '</div></li>').join('') + '</ol></section>';
  }

  function powerSummary(roll) {
    const symbols = ['ϟ', '△', '●'];
    const labels = ['威力', '潜力', '圆点'];
    return '<p class="room-power-totals" data-dice-reveal>' + dice.powerTotals(roll).map((n, i) =>
      '<span><i aria-hidden="true">' + symbols[i] + '</i>' + labels[i] + ' <b>' + n + '</b></span>'
    ).join('') + '</p>';
  }

  function rollCard(roll, latest, { quickFeedback = false, showBpControls = true, readOnly = false } = {}) {
    const editable = !readOnly && Boolean(roll.id) && !state.closed && (actor.role === 'host' || (actor.role === 'player' && actor.seat === roll.seat));
    const selection = selectedDice.get(roll.id);
    const attrs = ' data-roll-id="' + escape(roll.id) + '" data-seat="' + roll.seat + '"';
    const mode = dice.modes[roll.mode]?.name;
    const attack = activeAttackFor(roll.seat);
    const bonus = state.turn?.bonusAttack;
    const canAdjust = editable && dice.canAdjustRoll(roll, state.turn, state.round)
      && (!['attack', 'power'].includes(roll.mode) || (!roll.bonusId && !bonus) || Boolean(roll.bonusId && bonus?.id === roll.bonusId))
      && (!attack || (roll.id !== attack.roll || attack.stage === 'rolled')
        && (roll.id !== attack.powerRoll || attack.stage === 'power'));
    const rerollable = canAdjust && roll.mode !== 'defense';
    const faces = roll.dice.map(die => {
      const result = dice.remainingFace(die);
      const canSelect = rerollable && dice.canReroll(die);
      const dieAttrs = attrs + ' data-die-id="' + escape(die.id) + '"';
      const original = result ? dice.faces[die.kind]?.[die.original] : die.original;
      const originalLabel = Array.isArray(original) ? faceLabel(original) : original;
      const art = faceArt(die);
      const critical = dice.criticalLabel(roll.mode, die);
      return '<div class="room-die" data-motion-die="' + escape(die.id) + '"><small>' + dice.names[die.kind] + '</small>'
        + (canSelect ? '<button type="button" data-select-die' + dieAttrs + ' aria-pressed="' + Boolean(selection?.has(die.id))
          + '" aria-label="选中' + dice.names[die.kind] + '重掷">' + art + '</button>' : art)
        + '<span data-dice-reveal>' + (result ? result.map((n, i) => n + ['ϟ', '△', '●'][i]).join(' ') : die.value) + '</span>'
        + (critical ? '<strong class="room-critical-result" data-dice-reveal>' + critical + '</strong>' : '')
        + (die.rerolled ? '<small data-dice-reveal>已重掷 · 原掷 ' + escape(originalLabel) + '</small>' : '')
        + (canAdjust && result && roll.mode !== 'defense' ? '<div class="room-die-conversions" data-dice-reveal>'
          + (result[1] ? '<button type="button" data-action="convert" data-symbol="potential"' + dieAttrs + ' title="将一枚潜力转为威力">△ → ϟ</button>' : '')
          + (result[2] ? '<button type="button" data-action="convert" data-symbol="dot"' + dieAttrs + ' title="将一枚●转为威力">● → ϟ</button>' : '') + '</div>' : '')
        + '</div>';
    }).join('');
    const followup = roll.mode === 'dodge' && !roll.defenseRoll && (latest || roll.defenseCount);
    const wounds = roll.wounds ?? 0;
    const pendingPower = dice.pendingPowerRoll(state, roll.seat);
    const showBp = showBpControls && state.deckRevision && editable && pendingPower?.id === roll.id
      && (state.projection?.bpPending ? canSettleBp(roll.seat) : canRequestBp(roll.seat));
    const outcome = ['失败', '伤口', '暴击'];
    const result = !state.tableBoss && roll.mode === 'power' ? '<div class="room-wound-result" data-dice-reveal>'
      + '<span>击破结果 · ' + (roll.bpOutcome === undefined ? (roll.wounds === undefined ? '待确认' : dice.woundResults[wounds]) : outcome[roll.bpOutcome])
      + '</span>'
      + (showBp ? '<div class="room-bp-actions">'
        + (state.projection?.bpPending ? bpOutcomeButtons(roll) : bpDrawButton(roll.seat))
        + '</div>' : '')
      + (editable && !state.projection ? '<div role="group" aria-label="记录伤口">' + dice.woundResults.map((label, value) =>
          '<button type="button" data-action="roll-wounds" data-value="' + value + '"' + attrs
          + ' aria-pressed="' + (roll.wounds === value) + '">' + label + '</button>').join('') + '</div>' : '')
      + '</div>' : '';
    const feedback = readOnly ? '' : reactions(roll, latest);
    const attackFollowup = roll.mode === 'attack' && roll.round === state.round && !attack && !roll.bonusId
      && (roll.extraAttack || dice.canAttackNormally(state.turn, roll.seat));
    const rollLabel = roll.bonusId ? (roll.mode === 'attack' ? '奖励攻击' : '奖励攻击威力')
      : roll.extraAttack ? (roll.mode === 'attack' ? '额外攻击' : '额外攻击威力') : mode;
    const heading = '<h4>' + rollAvatar(roll.seat) + escape(roll.hero) + (rollLabel ? ' · ' + rollLabel : '')
      + ' <small>第 ' + roll.round + ' 轮</small></h4>';
    const supplement = editable && dice.canSupplementPower(state, roll)
      ? '<details class="room-supplement"><summary>补投漏掉的威力骰</summary>'
        + dice.modes.power.kinds.map(kind => '<button type="button" data-action="supplement-power" data-kind="' + kind + '"' + attrs
          + (roll.dice.filter(die => die.kind === kind).length >= dice.limits[kind] ? ' disabled' : '')
          + '>补投 1 枚' + dice.names[kind] + '</button>').join('') + '</details>' : '';
    const rerollControls = rerollable && roll.dice.some(dice.canReroll) ? '<div class="room-reroll-controls" data-dice-reveal><button type="button" data-action="reroll"' + attrs
        + (selection?.size ? '' : ' disabled') + '>重掷所选骰子' + (selection?.size ? '（' + selection.size + '）' : '') + '</button>'
        + (['attack', 'dodge'].includes(roll.mode) ? '<div class="room-reroll-fate">'
          + marker('../hero/assets/tri_fate.png', '命运') + buttons('stat', 'fate', state.heroes[roll.seat].stats.fate, roll.seat, '命运', 30, true)
          + '</div>' : '') + '</div>' : '';
    return '<li class="room-roll" data-motion-roll="' + escape(roll.id) + '">' + (quickFeedback ? '<div class="room-roll-head">' + heading + feedback + '</div>' : heading)
      + supplement + rerollControls + '<div class="room-dice-results">' + faces + '</div>'
      + (roll.mode === 'power' ? powerSummary(roll) : '<p data-dice-reveal>' + rollSummary(roll) + '</p>')
      + (editable && (attackFollowup || followup) ? '<button type="button" data-dice-reveal data-roll-followup="'
        + (followup ? 'defense' : 'power') + '"' + attrs + '>' + (followup ? '仍受命中时结算护甲' : '命中后准备投掷威力骰') + '</button>' : '')
      + result + (quickFeedback ? '' : feedback) + '</li>';
  }

  function latestHeroRolls() {
    const rolls = dice.latestByHero(state.rolls, state.lastBattleRollId);
    const seats = new Set(rolls.map(roll => roll.seat));
    return '<ol class="room-last-rolls">' + rolls.map(roll => rollCard(roll, true, { quickFeedback: true })).join('')
      + state.heroes.map((hero, seat) => seats.has(seat) ? '' : '<li class="room-roll room-roll-empty"><h4>'
        + rollAvatar(seat) + escape(hero.name) + '</h4><small>本场尚未掷骰</small></li>').join('') + '</ol>';
  }

  function diceCountField(kind, label, min, max, value, unit = '枚') {
    const button = (delta, text) => '<button type="button" data-dice-step="' + kind + '" data-delta="' + delta
      + '" aria-label="' + (delta < 0 ? '减少' : '增加') + escape(label) + '"'
      + ((delta < 0 ? Number(value) <= min : Number(value) >= max) ? ' disabled' : '') + '>' + text + '</button>';
    return '<label>' + escape(label) + '<small>上限 ' + max + ' ' + unit + '</small><span class="room-dice-stepper">' + button(-1, '−')
      + '<input type="number" min="' + min + '" max="' + max + '" name="' + kind + '" value="' + escape(value)
      + '" required aria-label="' + escape(label) + '">' + button(1, '+') + '</span></label>';
  }

  function canRequestBp(seat) {
    const turn = state.turn;
    if (turn?.bonusAttack) return turn.bonusAttack.seat === seat && turn.bonusAttack.stage === 'bp'
      && state.heroes[seat].condition !== 'dead' && dice.canUseBodyPart(state, seat, state.bpSeat);
    const inTurn = turn?.phase !== 'apostle'
      && (turn?.seat == null || turn.seat === seat) && !turn?.finished?.includes(seat);
    const tracked = usesTitanActions(seat) && !dice.pendingPowerRoll(state, seat)?.extraAttack;
    return Boolean(state.heroes[seat]) && state.heroes[seat].condition !== 'dead'
      && (!tracked || activeAttackFor(seat)?.stage === 'bp')
      && !(state.projection?.sharedDeck && state.projection.aiPending)
      && dice.canUseBodyPart(state, seat, state.bpSeat) && (inTurn || dice.pendingPowerRoll(state, seat));
  }

  function canSettleBp(seat) {
    const bonus = state.turn?.bonusAttack;
    return (!bonus || bonus.seat === seat && bonus.stage === 'power')
      && Boolean(state.projection?.bpPending && state.projection.bp?.src && state.heroes[seat])
      && dice.canUseBodyPart(state, seat, state.bpSeat);
  }

  function bpDrawButton(seat) {
    return '<button type="button" data-bp-request="' + seat + '"'
      + (state.deckRevision ? '>揭示 BP' : ' disabled>等待初始化牌堆') + '</button>';
  }

  function bpOutcomeButtons(roll) {
    return ['失败', '伤口', '暴击'].map((label, value) =>
      '<button type="button" data-bp-settle="' + value + '" data-roll-id="' + escape(roll.id)
      + '" data-seat="' + roll.seat + '"' + (state.turn?.responseWindow || state.turn?.aiSignatureId ? ' disabled' : '') + '><span class="bp-outcome-mark" aria-hidden="true">' + ['×', '╱', '✷'][value] + '</span>' + label + '</button>').join('');
  }

  function bpFieldGuide(bp, roll, seat) {
    const base = dice.printedField(bp.src);
    const known = Number.isFinite(base);
    const delta = bossTokenAdjustment(state.projection.tokens, 'AT');
    const field = base + delta;
    const heading = !known ? '<small>永世力场按牌面核对</small>' : '<strong>永世力场 ' + field + '</strong>'
      + (delta ? '<small>牌面 ' + base + (delta > 0 ? ' + ' : ' − ') + Math.abs(delta) + ' 修正</small>' : '');
    const active = activeAttackFor(seat);
    if (!roll || (active && active.powerRoll !== roll.id) || !canSettleBp(seat)) return heading;
    const parent = state.rolls.find(entry => entry.id === roll.parentRoll && entry.seat === seat && entry.mode === 'attack');
    const profile = gearRolls.weapons[parent?.weapon];
    const hits = active?.roll === parent?.id ? active?.hits : null;
    const raw = profile && hits ? gearRolls.power(profile[1] || '', profile[2] || '', hits).raw : 0;
    const total = dice.powerTotals(roll)[0] + raw;
    const critical = parent?.dice.some(die => dice.criticalLabel('attack', die));
    const markerCount = Math.max(0, (state.pool.break || 0) - (roll.breakUsed || 0));
    const die = roll.dice.find(d => dice.remainingFace(d)?.[1] > 0);
    const convert = markerCount && (actor.role === 'host' || actor.seat === seat) && dice.canSupplementPower(state, roll)
      ? '<button type="button" data-break-die="' + escape(die?.id || '') + '" data-roll="' + escape(roll.id)
        + '" data-seat="' + seat + '" data-used="' + (roll.breakUsed || 0) + '"' + (die ? '' : ' disabled')
        + '>破势 · 1 潜力 → 1 威力（可用 ' + markerCount + '）</button>' : '';
    const verdict = !known ? '' : total < field ? '差 ' + (field - total) + ' 威力 · 预计失败'
      : (critical ? '已达力场 · 有关键机会，预计暴击' : '已达力场 · 预计伤口');
    return heading + '<span>当前威力 ' + total + (raw ? '（含原始威力 ' + raw + '）' : '') + '</span>' + convert + '<b>' + verdict + '</b>';
  }

  function powerPartCard(seat, roll) {
    const projection = state.projection;
    const response = window.ATO_FORCED_MOVEMENT.bpResponse(state);
    const currentResponse = response && (response.seat == null || response.seat === seat);
    const settled = currentResponse && response.settled;
    const bp = projection?.bpPending || settled ? projection?.bp : null;
    const back = projection?.bpDeck?.back;
    const outcome = state.deckRevision && bp && roll && canSettleBp(seat)
      ? '<div class="room-bp-actions">' + bpOutcomeButtons(roll) + '</div>' : '';
    let control = '';
    if (settled) {
      control = '<small>部位牌结果已记录。可先结算牌面响应，再清空克拉托斯池。</small>';
    } else if (!projection?.bpPending) {
      control = canRequestBp(seat) ? bpDrawButton(seat) : '<small>'
        + (projection?.sharedDeck && projection.aiPending ? '请先结算当前 AI' : '投掷威力骰后可揭示 BP') + '</small>';
    } else if (roll && !canSettleBp(seat)) {
      control = '<small>等待当前部位牌结算</small>';
    }
    const attack = activeAttackFor(seat);
    const signature = actor.role === 'host' && state.turn?.phase === 'titans' && projection?.signature
      && ['power', 'cleanup'].includes(attack?.stage) && state.board && currentResponse && response.seat === seat
      ? '<button type="button" data-bp-signature="' + escape(response.id) + '" data-seat="' + seat + '"'
        + (state.turn.responseWindow ? ' disabled' : '') + '>' + (state.turn.aiSignatureId ? '继续招牌技' : '结算招牌技') + '</button>' : '';
    const helpers = currentResponse && (actor.role === 'host' || actor.seat === seat)
      ? (state.board ? '<button type="button" data-forced-context="bp" data-forced-seat="' + seat + '">结算非主动移动</button>' : '')
        + responseOpenButton('bp') + statusOpenButton(seat) + signature : '';
    return '<aside class="room-power-card" tabindex="-1"><h4>' + (settled ? '已结算部位牌' : bp?.src ? '当前部位牌' : '部位牌') + '</h4>'
      + (bp?.src ? cardImage('/aibp/' + bp.src, bp.label || '部位牌')
        : (back?.src ? cardImage('/aibp/' + back.src, back.label || '部位牌牌背') : '')
          + '<small>' + (projection ? '等待揭示本次部位牌' : '等待房主同步') + '</small>')
      + (bp?.src && !settled ? '<div class="room-bp-field" data-dice-reveal>' + bpFieldGuide(bp, roll, seat) + '</div>' : '')
      + control + (outcome ? '<section class="room-bp-group"><h5>击破结果</h5>' + outcome + '</section>' : '')
      + (helpers ? '<details class="room-bp-helpers"><summary>响应辅助</summary><div>' + helpers + '</div></details>' : '') + '</aside>';
  }

  function kratosReminder(hero, seat, attack, windowOnly = false) {
    const kratos = window.ATO_KRATOS_TABLES;
    const table = kratos?.forHero(hero);
    if (!table) return '';
    const rage = hero.stats.rage;
    const unlocked = table.rows.filter(([threshold]) => threshold <= rage);
    const next = table.rows.find(([threshold]) => threshold > rage);
    const forbidsPlacement = ['hatred', 'frenzy'].includes(roomStatuses.held(hero).hatred);
    const canPlace = !forbidsPlacement && (actor.role === 'host' || actor.role === 'player' && actor.seat === seat)
      && attack?.stage === 'second' && hero.condition !== 'dead' && !state.turn?.responseWindow && !state.turn?.aiSignatureId;
    function rowMarkup([threshold, options]) {
      const chosen = attack?.kratosChoices?.[threshold];
      const sameTable = !attack?.kratosTables?.[threshold] || attack.kratosTables[threshold] === table.id;
      const entries = options.map((effects, option) => {
          if (windowOnly) {
            const eligible = attack.stage === 'first' ? ['provoke','vault','pushback']
              : ['opening','break','diversion','reposition','vault','pushback','motivate','overbreak','black','despairElation','ambrosiaElation'];
            if (!effects.some(effect => eligible.includes(effect)) || (attack.stage === 'first' && kratos.movementEffect(effects))) return '';
          }
          const markers = kratos.markerPlacement(effects);
          const interactive = state.supportsKratosPlacement && attack?.stage === 'second' && markers;
          const applied = sameTable && option === chosen;
          const movement = kratos.movementEffect(effects);
          const chooseLanding = interactive && movement && canPlace && chosen === undefined;
          const start = chooseLanding ? '<details class="room-kratos-move"><summary class="room-kratos-option">' : interactive ? '<button type="button" class="room-kratos-option" data-kratos-threshold="' + threshold
            + '" data-kratos-option="' + option + '" data-kratos-table="' + escape(table.id) + '" data-seat="' + seat + '"'
            + (applied ? ' data-kratos-applied' : '') + (!canPlace || chosen !== undefined ? ' disabled' : '') + '>'
            : '<span class="room-kratos-option">';
          function landingButtons() {
            const from = state.board.map.pieces.titans[seat];
            const choices = kratos.destinations(state, seat, movement, window.BattleTerrain, window.BattleLOS);
            return [...choices, null].map(point => '<button type="button" data-kratos-threshold="' + threshold
              + '" data-kratos-option="' + option + '" data-kratos-table="' + escape(table.id) + '" data-seat="' + seat
              + '" data-landing="' + (point ? [point.column, point.row].join(',') : '') + '" data-origin="'
              + (from ? [from.column, from.row].join(',') : '') + '">' + (point ? kratos.labels[movement] + ' · ' + point.label
                + ' (' + point.column + ', ' + point.row + ')' : '留在原位，仅放标记') + '</button>').join('');
          }
          return start + effects.map(effect => {
            const icon = kratos.icons[effect];
            const label = escape(kratos.labels[effect]);
            const visual = markers?.[effect] ? '<img alt="" src="images/battle-markers/' + effect + '.webp">'
              : icon ? '<img alt="" src="images/' + icon + '">'
              : '<span class="room-kratos-glyph" aria-hidden="true">' + escape(kratos.glyphs[effect]) + '</span>';
            return '<span class="room-kratos-effect">' + visual + '<span>' + label + '</span></span>';
          }).join('<b class="room-kratos-plus" aria-label="加">+</b>')
            + (chooseLanding ? '<small>选择落点 ▾</small></summary><div>' + landingButtons() + '</div></details>' : interactive ? (applied ? '<small>' + (movement ? '已结算 · '
              + (attack.kratosLandings?.[threshold] ? '落点 (' + attack.kratosLandings[threshold].column + ', ' + attack.kratosLandings[threshold].row + ')' : '原位') : '已放置')
              + '</small>' : '') + '</button>' : '</span>');
        }).filter(Boolean).join('<small class="room-kratos-or">或</small>');
      if (!entries) return '';
      return '<li' + (threshold === unlocked.at(-1)?.[0] ? ' class="room-kratos-latest"' : '') + '><strong>怒气 ' + threshold
        + '</strong><div class="room-kratos-options">' + entries + (sameTable ? '' : '<small>本档已按先前的表放置</small>') + '</div></li>';
    }
    if (windowOnly) {
      const rows = unlocked.map(rowMarkup).join('');
      return rows ? '<ul class="room-phase-kratos">' + rows + '</ul>' : '';
    }
    return '<section class="room-kratos-reminder" aria-label="克拉托斯表能力">'
      + '<h4>克拉托斯表 · ' + escape(table.source + ' · ' + table.name) + '</h4><p aria-live="polite">当前怒气 ' + rage
      + ' · 解锁 ' + unlocked.length + ' 档' + (next ? ' · 下一档怒气 ' + next[0] : ' · 全部档位已解锁') + '</p>'
      + (forbidsPlacement && attack?.stage === 'second' ? '<p>当前憎恨或狂乱状态禁止使用放置克拉托斯标记的能力。</p>' : '')
      + (unlocked.length ? '<ul>' + unlocked.map(rowMarkup).join('') + '</ul>'
        + '<small>每档选一项，带「+」的效果一起结算。'
        + (attack?.stage === 'second' ? '走位或腾跃选定落点后，与标记一起结算。'
          : '放标与移动组合可在第二能力时段结算。') + '</small>' : '')
      + '</section>';
  }

  function updateDiceSteps(input) {
    for (const button of input.parentElement.querySelectorAll('[data-dice-step]')) {
      button.disabled = Number(button.dataset.delta) < 0
        ? Number(input.value) <= Number(input.min) : Number(input.value) >= Number(input.max);
    }
  }

  function restoreDiceDraft(form, seat) {
    const draft = readDiceDraft(seat, rollMode);
    for (const input of form.querySelectorAll('input[type="number"]')) {
      const weapon = rollMode === 'attack' && selectedWeapon(seat);
      input.value = weapon && input.name === 'd10' && draft.weapon !== weapon.id
        ? gearProfile(weapon)?.[0] ?? input.defaultValue : draft[input.name] ?? input.defaultValue;
      updateDiceSteps(input);
    }
  }

  function isWeapon(item) { return item.category?.split('_')[0] === 'arm'; }

  function gearProfile(item) {
    // An ascended card can have a different printed panel.
    return gearRolls.weapons[item?.id];
  }

  function gearCardReference(item) {
    const art = window.ATO_BATTLE_ASSETS;
    const source = art?.gearSrc(item.id, roomLanguage);
    return source ? cardImage(source, item.name, '', art.gearThumbSrc(item.id, roomLanguage)) : '';
  }

  function attackInProgress(turn) {
    const stage = turn?.actions?.attack?.stage;
    return Boolean(turn?.bonusAttack || (stage && stage !== 'done'));
  }

  function activeAttackFor(seat) {
    const turn = state.turn;
    if (turn?.bonusAttack) return turn.bonusAttack.seat === seat ? turn.bonusAttack : null;
    return turn && turn.seat === seat ? turn.actions?.attack : null;
  }

  function bonusContext(seat) {
    const bonus = state.turn?.bonusAttack;
    return bonus && bonus.seat === seat ? { bonusId: bonus.id } : {};
  }

  function canStartBonusAttack(seat) {
    const turn = state.turn;
    const moving = index => state.board?.titanMoves?.[index] || state.board?.abilityTitanMoves?.[index] || state.board?.forcedTitanMoves?.[index];
    return Boolean(turn && state.board && state.deckRevision && !state.closed && state.heroes[seat]
      && !['dead', 'down'].includes(state.heroes[seat].condition) && !attackInProgress(turn) && !turn.aiSignatureId
      && !turn.aiMovement?.pending && !state.projection?.bpPending && !(state.projection?.sharedDeck && state.projection.aiPending)
      && !moving(turn.seat) && !moving(seat));
  }

  function startBonusAttack(seat) {
    if (!canStartBonusAttack(seat) || actions.some(action => action.type === 'bonus-attack-start')) return;
    openedBonus = crypto.randomUUID();
    send({ id: openedBonus, type: 'bonus-attack-start', seat });
  }

  function usesTitanActions(seat) {
    const turn = state.turn;
    const legacy = turn?.seat === seat && !turn.actions && state.rolls.some(roll =>
      roll.seat === seat && roll.round === state.round && roll.mode === 'attack' && !roll.extraAttack);
    return Boolean(state.board && (turn?.bonusAttack?.seat === seat || turn?.phase === 'titans' && !legacy));
  }

  function canFinishTitanTurn(seat) {
    return !state.turn?.responseWindow && !state.turn?.actions?.hold && !attackInProgress(state.turn) && !state.board?.titanMoves?.[seat]
      && !state.board?.abilityTitanMoves?.[seat] && !state.turn?.aiSignatureId;
  }

  function attackStageLabel(stage) {
    return ({ declared: '待投掷攻击', rolled: '确认命中', first: '第一能力时段', bp: '部位牌与威力',
      power: '威力与骇物响应', cleanup: '待清空克拉托斯池', second: '第二能力时段', miss: '完全失手', done: '已结束' })[stage] || '';
  }

  function availableWeapons(seat) {
    return (state.heroes[seat]?.gear || []).filter(isWeapon).map(item => ({ ...item,
      ready: Array.from({ length: item.count }, (_, slot) => gearState(item, slot)).includes('ready'),
    }));
  }

  function weaponRangeLabel(range) {
    return range.kind === 'melee' ? '近战 · 1 格' : range.kind === 'reach' ? '远触 · 1–' + range.max + ' 格'
      : (range.adjacentMelee ? '相邻按近战 · ' : '') + '远程 · '
        + (range.min === range.max ? range.min : range.min + '–' + range.max) + ' 格';
  }

  function selectedWeapon(seat) {
    const id = activeAttackFor(seat)?.weapon || readDiceDraft(seat, 'attack').weapon;
    return availableWeapons(seat).find(item => item.id === id);
  }

  function chosenBoardWeapon(seat) {
    const item = selectedWeapon(seat);
    if (!item) return null;
    const attack = activeAttackFor(seat);
    const saved = readDiceDraft(seat, 'attack');
    const range = attack?.range || gearRolls.range(item.id, saved.weapon === item.id ? saved.range : null);
    return { ...item, printedRange: gearRolls.range(item.id), manual: gearRolls.canAdjustRange(item.id), range };
  }

  function chooseWeapon(seat, id) {
    const attack = activeAttackFor(seat);
    if (attack && attack.stage !== 'select') return;
    const item = availableWeapons(seat).find(weapon => weapon.id === id);
    const draft = readDiceDraft(seat, 'attack');
    const validRange = draft.weapon === id ? draft.range : null;
    saveDiceDraft(seat, 'attack', { weapon: item?.id, d10: gearProfile(item)?.[0] ?? draft.d10, range: validRange });
    roomBoard?.render();
    render();
  }

  function chooseWeaponRange(seat, range) {
    const item = selectedWeapon(seat);
    const resolved = gearRolls.range(item?.id, range);
    if (!item || !resolved || resolved.kind !== range.kind || resolved.min !== range.min || resolved.max !== range.max) {
      say('请填写合法的牌面射程。');
      return;
    }
    saveDiceDraft(seat, 'attack', { ...readDiceDraft(seat, 'attack'), range });
    roomBoard?.render();
    render();
  }

  function attackDiceMode(stage) {
    return ['bp', 'power', 'cleanup', 'second'].includes(stage) ? 'power' : 'attack';
  }

  function openAttackDice(seat) {
    if (actor.role === 'host') rollSeat = seat;
    const attack = activeAttackFor(seat);
    rollMode = attackDiceMode(attack?.stage);
    parentRoll = attack?.roll || '';
    render();
    switchCombatView('dice');
  }

  function declareAttack(seat) {
    const weapon = chosenBoardWeapon(seat);
    if (!weapon?.ready || !weapon.range || pendingAttackDeclaration || state.heroes[seat]?.condition === 'down') return;
    if (actor.role === 'host') rollSeat = seat;
    rollMode = 'attack';
    if (weapon.id !== readDiceDraft(seat, 'attack').weapon) chooseWeapon(seat, weapon.id);
    pendingAttackDeclaration = crypto.randomUUID();
    roomBoard?.render();
    send({ id: pendingAttackDeclaration, type: 'attack-declare', seat, weapon: weapon.id, range: weapon.range,
      ...bonusContext(seat) });
  }

  function attackForPower(seat) {
    const relevant = state.rolls.find(roll => roll.id === parentRoll && roll.mode === 'attack' && roll.seat === seat)
      || state.rolls.find(roll => roll.mode === 'attack' && roll.round === state.round && roll.seat === seat);
    if (state.turn?.bonusAttack?.seat === seat) return state.rolls.find(roll => roll.id === state.turn.bonusAttack.roll) || null;
    if (parentRoll && relevant?.extraAttack && !relevant.bonusId && relevant.id === parentRoll) return relevant;
    return state.rolls.find(roll => roll.id === activeAttackFor(seat)?.roll) || relevant || null;
  }

  function powerRollParent(seat) {
    const prior = attackForPower(seat);
    return prior?.round === state.round
      && (activeAttackFor(seat)?.roll === prior.id || parentRoll === prior.id || state.rolls.find(roll => roll.seat === seat)?.id === prior.id) ? prior : null;
  }

  function canRevealBpWithPower(seat) {
    const attack = activeAttackFor(seat);
    return rollMode === 'power' && attack?.stage === 'bp' && state.deckRevision
      && !(state.projection?.bpPending && state.bpSeat === seat) && canRequestBp(seat);
  }

  function canSubmitRoll(seat) {
    if (state.heroes[seat]?.condition === 'down' && ['attack', 'power', 'dodge'].includes(rollMode)) return false;
    if (rollMode !== 'attack' && rollMode !== 'power') return true;
    if (state.turn?.responseWindow) return false;
    if (state.heroes[seat]?.condition === 'dead' || state.turn?.aiSignatureId) return false;
    const readyForPower = (state.projection?.bpPending && state.bpSeat === seat) || canRevealBpWithPower(seat);
    if (state.turn?.bonusAttack) {
      const attack = activeAttackFor(seat);
      return rollMode === 'attack' ? attack?.stage === 'declared'
        : attack?.stage === 'bp' && readyForPower;
    }
    const source = rollMode === 'power' && powerRollParent(seat);
    if (source?.extraAttack && !source.bonusId && !attackInProgress(state.turn)) return true;
    if (!dice.canAttackNormally(state.turn, seat)) return false;
    if (!usesTitanActions(seat)) return true;
    const attack = activeAttackFor(seat);
    return rollMode === 'attack' ? attack?.stage === 'declared'
      : attack?.stage === 'bp' && readyForPower;
  }

  function confirmedHits(seat) {
    const active = activeAttackFor(seat);
    return active?.roll && active.roll === attackForPower(seat)?.id ? active.hits : undefined;
  }

  function weaponPowerPool(profile, hits, titanDice, seat) {
    if (!profile?.[1] || !Number.isInteger(hits) || hits < 1) return null;
    const total = gearRolls.power(profile[1], profile[2] || '', hits, titanDice);
    if (activeAttackFor(seat)?.focusPower) total.red++;
    for (const [lower, higher] of [['red', 'black'], ['black', 'white']]) {
      const excess = Math.max(0, total[lower] - dice.limits[lower]);
      const upgrades = Math.ceil(excess / 2);
      total[lower] -= upgrades * 2;
      total[higher] += upgrades;
    }
    return total.white <= dice.limits.white ? total : null;
  }

  function weaponPowerReference(seat) {
    const attack = attackForPower(seat);
    const item = attack ? state.heroes[seat].gear.find(gear => gear.id === attack.weapon) : selectedWeapon(seat);
    const profile = gearProfile(item);
    const titanDice = titanPowerDice(seat);
    const text = (totals) => ['red', 'black', 'white', 'raw'].filter(kind => totals[kind])
      .map(kind => (dice.names[kind] || '原始威力') + ' ' + totals[kind]).join(' · ');
    const expression = (value) => text(gearRolls.power(value, '', 1));
    const titanSummary = text(titanDice);
    const titanLine = titanSummary ? '<p>泰坦面板 · ' + titanSummary + '（每次威力投掷加一次）</p>' : '';
    const hits = confirmedHits(seat);
    const pool = weaponPowerPool(profile, hits, titanDice, seat);
    const heading = item ? '激活武器 · ' + escape(item.name) : '威力骰';
    const summary = !item ? '<p>攻击时选择武器后，这里会显示该次攻击的武器面板。</p>'
      : profile?.[1] ? '<p>每次命中 · ' + expression(profile[1])
        + (profile[2] ? '</p><p>有命中时另加 · ' + expression(profile[2]) : '') + '</p>'
        : '<p>武器威力请按牌面填写。</p>';
    return '<section class="room-roll-reference" data-power-context="' + escape(powerDraftContext(seat)) + '"><h4>'
      + heading + '</h4><div>' + (item ? gearCardReference(item) : '') + '<div>' + titanLine + summary
      + (profile?.[1] ? diceCountField('weaponHits', '命中数', 1, attack?.dice.length ?? dice.limits.d10, hits ?? '', '次')
        + ' <button type="button" data-fill-weapon-power>' + (pool ? '按命中数重算' : titanSummary ? '带入泰坦与武器威力骰' : '带入武器威力骰') + '</button>'
        + '<small>' + (titanSummary ? '其他能力与牌面修正请手动补入。' : '泰坦面板骰及其他修正请按牌面补入。')
        + '原始威力单独计入。</small><p data-weapon-power-status role="status">'
        + (hits ? '已确认 ' + hits + ' 次命中。' + (pool ? '骰池已预填，可直接投掷或调整。'
          + (pool.raw ? '另计 ' + pool.raw + ' 原始威力。' : '') : '请按牌面调整骰池。') : '请填写实际命中数。') + '</p>' : '')
      + '</div></div></section>';
  }

  function rollReference(seat) {
    const hero = state.heroes[seat];
    if (!hero) return '';
    if (rollMode === 'attack') {
      const weapon = chosenBoardWeapon(seat);
      const tracked = usesTitanActions(seat);
      const attack = activeAttackFor(seat);
      const cards = availableWeapons(seat).map(item => {
        const profile = gearProfile(item);
        const range = weapon?.id === item.id ? weapon.range : gearRolls.range(item.id);
        return '<li><button type="button" data-attack-weapon="' + escape(item.id) + '" aria-pressed="' + (weapon?.id === item.id)
          + '"' + (attack && attack.stage !== 'select' || !item.ready && tracked ? ' disabled' : '') + '>' + escape(item.name) + '<small>'
          + (profile ? '攻击骰 ' + profile[0] : '骰数按牌面') + (range ? ' · ' + weaponRangeLabel(range) : '') + '</small></button>'
          + gearCardReference(item) + '</li>';
      }).join('');
      const rage = hero.stats.rage;
      return '<section class="room-roll-reference"><h4>武器</h4><div>'
        + (tracked ? ((!attack || attack.stage === 'select') && '<a href="#room-movement">返回版图核对射程并宣告</a>') || ''
          : '<button type="button" data-action="stat" data-key="rage" data-delta="1" data-seat="' + seat
            + '"' + (rage >= 30 || hero.condition === 'dead' ? ' disabled' : '') + '>怒气 +1</button>')
        + '<span>' + (Number.isInteger(attack?.rageBefore) ? '宣告怒气 ' + attack.rageBefore + ' → ' + attack.rageAfter
          + (rage !== attack.rageAfter ? ' · 当前 ' + rage : '') : tracked && (!attack || attack.stage === 'select')
          ? '宣告后怒气 ' + rage + ' → ' + Math.min(30, rage + 1) : '当前怒气 ' + rage) + '</span></div>'
        + (cards ? '<ul class="room-weapon-options">' + cards + '</ul>' : '<p>该英雄未装备武器。</p>') + '</section>';
    }
    if (rollMode === 'power') return weaponPowerReference(seat);
    if (rollMode === 'dodge' || rollMode === 'defense') {
      const card = currentEvasionCard();
      const defenseCards = hero.gear.map(item => {
        const keywords = gearRolls.defenseKeywords[item.id];
        return keywords || item.category?.split('_')[0] === 'armor' || /盾|shield/i.test(item.name)
          ? '<li>' + gearCardReference(item) + '<span>' + escape(item.name)
            + (keywords ? '<small>' + escape(keywords.join(' · ')) + '</small>' : '<small>护甲按牌面</small>') + '</span></li>' : '';
      }).join('');
      return '<section class="room-roll-reference"><h4>本次闪避参考</h4>'
        + evasionStatsMarkup(cardEvasion(card, seat))
        + (card?.src ? cardImage('/aibp/' + card.src, window.ATO_AI_CARD_CUE?.(card.src)?.name || card.label || '当前指令技')
          : '<p>目前没有待结算的指令技。</p>')
        + (defenseCards ? '<div class="room-defense-cards"><strong>格挡、加固与护甲装备</strong><ul>' + defenseCards + '</ul></div>' : '')
        + (rollMode === 'dodge' ? '<button type="button" data-roll-mode="defense">只投护甲</button>' : '')
        + '</section>';
    }
    return '';
  }

  function fillWeaponPower(button) {
    const seat = actor.role === 'host' ? rollSeat : actor.seat;
    const attack = attackForPower(seat);
    const item = attack ? state.heroes[seat].gear.find(gear => gear.id === attack.weapon) : selectedWeapon(seat);
    const profile = gearProfile(item);
    const reference = button.closest('.room-roll-reference');
    const hitInput = reference.querySelector('[name="weaponHits"]');
    if (!profile?.[1] || !hitInput.reportValidity()) return;
    const status = reference.querySelector('[data-weapon-power-status]');
    const hits = Number(hitInput.value);
    const titanDice = titanPowerDice(seat);
    const total = weaponPowerPool(profile, hits, titanDice, seat);
    if (!total) {
      status.textContent = '超出白骰上限，请按规则手动调整。';
      return;
    }
    const form = content.querySelector('#room-dice form[data-roll]');
    const counts = Object.fromEntries(dice.modes.power.kinds.map(kind => [kind, total[kind]]));
    saveDiceDraft(seat, 'power', counts);
    restoreDiceDraft(form, seat);
    const applied = Object.keys(titanDice).length ? '已带入泰坦与武器骰。' : '已带入武器骰。';
    status.textContent = applied + (total.raw ? '另计 ' + total.raw + ' 原始威力。' : '');
  }

  function titanAttackControls(seat, docked = false, canAct = true) {
    const attack = activeAttackFor(seat);
    if (!attack || attack.stage === 'done') return '';
    const bonus = state.turn?.bonusAttack?.seat === seat;
    const finishLabel = bonus ? '结束奖励攻击' : '结束作战';
    const control = (type, label, value = '') => '<button type="button" data-titan-attack="' + type
      + '" data-seat="' + seat + '" data-value="' + value + '"' + (state.turn?.responseWindow ? ' disabled' : '') + '>' + label + '</button>';
    const go = (target, label) => '<button type="button" data-attack-focus="' + target + '" data-seat="' + seat + '">' + label + '</button>';
    const attackRoll = state.rolls.find(roll => roll.id === attack.roll);
    let abilities = '';
    if (['first', 'second'].includes(attack.stage)) {
      const hero = state.heroes[seat], weapon = hero.gear.find(item => item.id === attack.weapon);
      const printed = gearRolls.attackWindows[weapon?.id]?.[attack.stage];
      const kratos = kratosReminder(hero, seat, attack, true);
      const powerRoll = state.rolls.find(r => r.id === attack.powerRoll);
      const wound = powerRoll?.wounds ?? Number(powerRoll?.bpOutcome > 0);
      const carving = weapon?.id === 'AJ0273' && attack.stage === 'second' && wound > 0
        ? '<p><b>切削 1</b> · 检定智慧 8+，成功时从该部位牌额外获得 1 个非核心资源。</p>' : '';
      const speed = attack.stage === 'second' && gearRolls.weaponReposition(weapon?.id, hero.stats.danger);
      let move = '';
      if (speed && canAct) {
        const routes = gearRolls.weaponMoveRoutes(state, seat, attack, window.BattleTerrain, window.BattleLOS);
        const from = state.board?.map.pieces.titans[seat];
        move = attack.weaponMove ? '<small>已走位至（' + attack.weaponMove.column + '，' + attack.weaponMove.row + '）</small>'
          : routes.length ? '<label>走位落点 <select data-weapon-landing><option value="">选择最多 ' + speed + ' 格的落点</option>'
            + routes.map(path => { const p = path.at(-1); return '<option value="' + p.column + ',' + p.row + '">'
              + p.column + ' 列 ' + p.row + ' 行 · ' + (path.length - 1) + ' 格</option>'; }).join('')
            + '</select></label><button type="button" data-weapon-move data-seat="' + seat + '" data-origin="' + from.column + ',' + from.row + '" data-roll="' + escape(attack.roll) + '">执行走位</button>'
          : '<small>当前没有可走位的落点。</small>';
      }
      const firstEffect = attack.stage === 'first' && gearRolls.firstWeaponEffects[weapon?.id];
      const settle = !firstEffect ? '' : attack.firstWeaponUsed ? '<small>武器能力已结算</small>'
        : firstEffect.minDanger > hero.stats.danger ? '<small>凶险不足，尚未解锁</small>'
        : canAct ? control('attack-weapon-first', firstEffect.focus ? '结算聚焦' : firstEffect.dangerCost
          ? '获得 1 凶险并放置 1 破势' : '放置 ' + firstEffect.breaks + ' 破势') : '';
      abilities = (printed ? '<p>' + escape(weapon.name + ' · ' + printed) + '</p>' : '') + settle + move + carving + (weapon?.id === 'AJ0273' && state.board?.apostle === 'HERMESIAN_PURSUER' ? '<small>无视赫尔墨斯追踪者的「玩弄」特性。</small>' : '') + kratos;
      if (!abilities) abilities = '<small>本时段暂无已识别的可结算能力。</small>';
    }
    const controls = {
      declared: go('dice', '前往攻击投掷'),
      bp: (attack.weapon === 'AJ0273' && state.heroes[seat].stats.danger >= 5 ? '<small>钻心 · 可按牌面费用查看顶端两张部位牌，选择一张，另一张洗回。</small>' : '') + go('dice', '前往揭示与投掷'),
      rolled: '<small>核对精准、关键命中和重掷后确认结果。</small>'
        + diceCountField('confirmedHits', '实际命中数', 1, attackRoll?.dice.length ?? dice.limits.d10, 1, '次')
        + control('attack-check', '确认有命中', 'hit') + control('attack-check', '确认完全失手', 'miss'),
      first: abilities + control('attack-first', '第一能力时段结算完毕'),
      power: go('bp', '前往部位牌结算') + '<small>核对威力、潜力与永世力场，按牌面处理当前攻击的骇物响应，再确认部位牌结果。需要开启新一次攻击的招牌技在本次作战结束后执行。</small>',
      cleanup: '<small>处理伤口及激化后清空克拉托斯池。需保留的牌面标记可在清池后手动补回。</small>'
        + control('attack-clear', '清池并进入第二能力时段'),
      second: abilities + control('attack-finish', '第二能力时段完成 · ' + finishLabel),
      miss: '<small>克拉托斯池已清空。按牌面处理完全失手效果后结束本次攻击。</small>' + control('attack-finish', finishLabel),
      select: '<a href="#room-movement">回版图选择武器并宣告</a>',
    };
    const inMode = rollMode === attackDiceMode(attack.stage);
    const step = !canAct ? '' : docked && attack.stage === 'rolled' ? go('progress', '核对骰面并确认命中') : docked || inMode || ['select', 'declared', 'bp', 'power'].includes(attack.stage)
      ? controls[attack.stage] : go('progress', '返回本次作战结算');
    return '<section class="room-attack-progress" aria-label="攻击进度" tabindex="-1"><strong>' + (bonus ? '奖励攻击 · ' : '攻击 · ')
      + (attack.stage === 'select' ? '待宣告' : attackStageLabel(attack.stage)) + '</strong>'
      + (step || (!canAct ? abilities : '')) + '</section>';
  }

  function renderDicePanel(panel, powerPool) {
    const seat = actor.role === 'host' ? rollSeat : actor.seat;
    const previousForm = panel.querySelector('form[data-roll]');
    const titanDice = rollMode === 'power' ? titanPowerDice(seat) : {};
    const powerWeapon = rollMode === 'power' && attackForPower(seat)?.weapon;
    const basePower = powerWeapon && weaponPowerPool(gearRolls.weapons[powerWeapon], confirmedHits(seat), titanDice, seat) || titanDice;
    const evasion = rollMode === 'dodge' ? cardEvasion(currentEvasionCard()) : null;
    const fields = dice.modes[rollMode].kinds.map(kind => {
      const label = kind === 'd10' ? (rollMode === 'dodge' ? '闪避骰数量（含 1 枚白色关键骰）' : '总数量（含 1 枚白色关键骰）') : dice.names[kind];
      const minimum = kind === 'd10' || kind === 'armor' ? 1 : 0;
      const suggested = kind === 'd10' && evasion ? (evasion.dice <= dice.limits.d10 ? evasion.dice : '') : undefined;
      return diceCountField(kind, label, minimum, dice.limits[kind],
        rollMode === 'defense' && kind === 'red' ? 1 : suggested ?? basePower[kind] ?? minimum);
    }).join('');
    const attack = activeAttackFor(seat);
    const attackResult = rollMode === 'attack' ? attack?.roll : rollMode === 'power' ? attack?.powerRoll : null;
    const last = state.rolls.find(roll => roll.id === attackResult)
      || dice.latestByHero(state.rolls, state.lastBattleRollId).find(roll => roll.seat === seat);
    const dodgeId = rollMode === 'defense' && parentRoll
      || (last?.mode === 'defense' && last.parentRoll);
    const dodge = dodgeId && state.rolls.find(roll => roll.id === dodgeId && roll.seat === seat && roll.mode === 'dodge');
    const confirmBesideRoll = rollMode === 'attack' && attack?.stage === 'rolled' && last?.id === attack.roll;
    const resultList = last
      ? '<ol class="room-last-rolls">' + rollCard(last, true, { showBpControls: false }) + '</ol>' : '<p>该英雄本场尚未掷骰。</p>';
    const latestResult = dodge && dodge !== last
      ? '<div class="room-armor-results"><section><h5>本次闪避结果</h5><ol class="room-last-rolls">'
        + rollCard(dodge, false, { readOnly: true }) + '</ol></section><section><h5>'
        + (last?.mode === 'defense' ? '本次护甲结果' : '最新投掷') + '</h5>' + resultList + '</section></div>'
      : resultList;
    const notes = {
      attack: '宣告武器，增加 1 怒气并检查首要目标，再按武器牌投攻击骰。命中后先结算第一能力时段，再揭示部位卡牌。',
      dodge: '先投闪避并按牌面结算格挡。仍受命中且会获得凶险时，再投护甲。',
      defense: '按有效装备和加固效果填写护甲骰。护甲每点潜力（△）减免 1 凶险。同一次攻击只激活一件防御武器。',
      power: '第一能力时段结束后，可以一并揭示部位牌和投掷威力。重掷和转换潜力后，对照永世力场选结果，再按牌面结算骇物响应、伤口和激化。结算后清空克拉托斯池，再进入第二能力时段。',
    };
    const weapon = rollMode === 'attack' && selectedWeapon(seat);
    const canSubmit = canSubmitRoll(seat);
    const rollLabel = canRevealBpWithPower(seat) ? '揭示并投掷威力' : '投掷' + dice.modes[rollMode].name;
    const form = '<form data-roll data-dice-seat="' + seat + '" class="battle-room-dice"'
      + (rollMode === 'power' ? ' data-power-context="' + escape(powerDraftContext(seat)) + '"' : '')
      + (rollMode === 'dodge' ? ' data-evasion-context="' + escape(diceDraftContext(seat, 'dodge')) + '"' : '') + '>'
      + (weapon ? '<input type="hidden" name="weapon" value="' + escape(weapon.id) + '">' : '')
      + (rollMode === 'attack' ? attackDifficultyMarkup(seat) : '')
      + '<div>' + fields + '<button type="submit"' + (canSubmit ? '' : ' disabled') + '>' + rollLabel + '</button></div>'
      + '</form>';
    const combatMode = ['attack', 'power'].includes(rollMode);
    const unavailable = !canSubmit ? (state.heroes[seat]?.condition === 'down' ? '倒地期间无法投掷攻击、威力或闪避骰。仍可结算护甲。'
          : state.heroes[seat]?.condition === 'dead' ? '该泰坦已死亡。' : usesTitanActions(seat)
          ? rollMode === 'attack' ? (attack?.stage === 'done' ? '本回合作战行动已使用。' : attack ? '请继续结算当前作战。' : '请从版图选武器、核对射程并宣告攻击。')
            : '请处理第一能力时段，并揭示本次攻击的部位牌。'
          : rollMode === 'attack' ? '普通攻击须等该泰坦的回合。' : '威力须在该泰坦回合结算，或从本轮的额外攻击结果进入。') : '';
    const guided = usesTitanActions(seat) || Boolean(attack);
    const steps = combatMode ? ['攻击投掷', '确认命中', '第一能力', '部位与威力', '击破响应', '清池', '第二能力']
      : rollMode === 'dodge' || rollMode === 'defense' ? ['闪避', '按需护甲'] : ['检定投掷'];
    const index = combatMode ? ({ declared: 0, rolled: 1, first: 2, bp: 3, power: 4, cleanup: 5, second: 6 })[attack?.stage]
      ?? (guided ? -1 : rollMode === 'power' ? 3 : 0) : Number(rollMode === 'defense');
    const stepTrack = '<span class="room-dice-steps" aria-label="结算顺序">'
      + steps.map((name, i) => '<span' + (i === index ? ' aria-current="step"' : '') + '>' + name + '</span>').join('')
      + (combatMode && index === -1 ? '<b>' + (attackStageLabel(attack?.stage) || '待宣告') + '</b>' : '') + '</span>';
    const modes = '<div class="room-dice-modes" role="group" aria-label="投掷用途">' + Object.entries(dice.modes)
      .filter(([key]) => !['armor', 'defense', 'power'].includes(key))
      .map(([key, entry]) => '<button type="button"' + (key === 'attack' ? ' title="' + escape([unavailable, notes[combatMode ? rollMode : 'attack']].filter(Boolean).join(' ')) + '"' : '') + ' data-roll-mode="' + (key === 'attack' && attack ? attackDiceMode(attack.stage) : key) + '" aria-pressed="'
        + (key === 'attack' ? combatMode : key === (rollMode === 'defense' ? 'dodge' : rollMode)) + '">'
        + (key === 'dodge' ? '<img class="room-mode-icon" src="room-dice-art/dodge.webp" alt="">'
          : '<span class="room-mode-icon" aria-hidden="true"></span>') + (key === 'attack' ? '作战' : key === 'dodge' ? '闪避／防御' : entry.name) + '</button>').join('')
      + (actor.role === 'host' && state.turn?.phase === 'apostle' && aiGuide.stepFor(state.turn.aiGuide) === 'resolve'
        && state.deckRevision && state.projection?.aiPending && state.projection.ai?.src
        ? '<button type="button" data-dice-discard-ai="' + escape(state.projection.ai.src) + '"'
          + (state.turn.aiMovement?.pending || state.turn.responseWindow || state.turn.bonusAttack ? ' disabled' : '')
          + '>结算完毕，弃置 AI 牌</button>' : '')
      + (combatMode && !guided ? '<button type="button" data-roll-mode="' + (rollMode === 'attack' ? 'power' : 'attack') + '">'
        + (rollMode === 'attack' ? '手动投威力' : '返回攻击投掷') + '</button>' : '')
      + (state.turn?.phase === 'titans' && state.turn.seat === seat
        ? '<button class="room-dice-end-turn" type="button" data-action="turn-finish" data-seat="' + seat + '"'
          + (canFinishTitanTurn(seat) ? '' : ' disabled') + '>结束回合</button>' : '')
      + '</div>';
    const showFirstAbility = ['attack', 'power'].includes(rollMode);
    const pendingPower = dice.pendingPowerRoll(state, seat);
    renderSections(panel, [
      '<h3 class="room-dice-heading">掷骰' + stepTrack + '</h3>', actor.role === 'host' && !hostPersonalView && heroSeatButtons(seat, 'roll'), modes, rollReference(seat),
      form, !combatMode && unavailable && '<p class="room-dice-help">' + unavailable + '</p>', showFirstAbility && powerPool, '<section class="room-personal-result"></section>',
      state.tableBoss ? '<p class="room-dice-help">骰果会同步到桌边。请按实际战况调整人物状态。</p>'
        : !combatMode && notes[rollMode] && '<p class="room-dice-help">' + notes[rollMode] + '</p>',
      !state.tableBoss && (showFirstAbility || attack?.stage === 'second') && kratosReminder(state.heroes[seat], seat, attack), !showFirstAbility && powerPool,
    ]);
    const incoming = (rollMode === 'dodge' || rollMode === 'defense')
      && last?.round === state.round && (last.mode === 'dodge' || last.mode === 'defense');
    const canResolveTrauma = !state.closed && (actor.role === 'host' || (actor.role === 'player' && actor.seat === seat));
    const traumaCards = incoming ? traumaCardList(seat, canResolveTrauma) : '';
    const outgoing = rollMode === 'power' && last?.mode === 'power' && last.bpOutcome !== undefined
      && state.secondAbility?.seat === seat && state.secondAbility.round === state.round;
    const results = panel.querySelector('.room-personal-result');
    renderSections(results, [
      '<h4>' + (dodge === last && dodge ? '本次闪避结果' : dodge ? '闪避与护甲' : '最新投掷') + '</h4>',
      confirmBesideRoll ? '<div class="room-hit-review">' + latestResult + titanAttackControls(seat) + '</div>' : latestResult,
      !state.tableBoss && (rollMode === 'power' || pendingPower) && powerPartCard(seat, pendingPower),
      incoming && ((dodge || last).hitResult ? '<p class="room-roll-next-defense" role="status">受击已结算 · 净凶险 '
        + (dodge || last).hitResult.amount + ' · ' + ((dodge || last).hitResult.drew ? '已抽取创伤牌' : '未抽取创伤牌') + '</p>'
        : canResolveTrauma && state.trauma && state.heroes[seat].condition !== 'dead'
        && '<div class="room-roll-next room-roll-next-defense"><button type="button" data-trauma-dialog="hit" data-defense-roll="'
        + escape((dodge || last).id) + '" data-seat="' + seat
        + '">录入净凶险并结算创伤</button><small>完全闪避时跳过护甲。有命中但净凶险为 0 时，仍按牌面核对其他效果。</small></div>'),
      traumaCards && '<section class="room-trauma-result"><h5>当前创伤</h5><ul class="room-trauma-cards">'
        + traumaCards + '</ul></section>',
      outgoing && !attack && '<div class="room-roll-next room-roll-next-defense"><a href="#room-kratos-pool">结算响应后前往清池与第二能力时段</a></div>',
    ]);
    const currentForm = panel.querySelector('form[data-roll]');
    if (currentForm !== previousForm) restoreDiceDraft(currentForm, seat);
  }

  window.getAibpBattleRecap = () => squadLink?.recapMarkup(state?.squad?.recap?.battleNumber === state?.squad?.battleNumber
    && state?.squad?.phase === 'story' ? state.squad.recap : null);

  function roomVoyage() {
    if (actor?.role !== 'host' || !state.squad?.voyage) return null;
    const voyage = window.ATO_VOYAGE;
    const entry = voyage?.read(state.squad.voyage);
    const battle = 'online-' + id + '-' + state.squad.battleNumber;
    return voyage?.bind(entry, battle) ? { voyage, entry, battle } : null;
  }

  window.getAibpVoyageSettlement = () => {
    const squad = state?.squad;
    if (actor?.role !== 'host' || squad?.phase !== 'story' || squad.recap?.battleNumber !== squad.battleNumber) return null;
    const trip = roomVoyage();
    if (squad.voyage && !trip) throw new Error('找不到原遭遇，请从战役主控台重新打开本场战斗。');
    if (squad.recap.lootStatus === 'skip' || trip?.voyage.read(trip.entry.id)?.result === 'skip') {
      throw new Error('本场已确认跳过战利品。');
    }
    const target = trip ? { accountId: trip.entry.accountId, userId: trip.entry.profileId, activeCycle: trip.entry.cycle } : squad.lootTarget;
    if (!target?.accountId || !target.userId || !/^c[1-5]$/.test(target.activeCycle)) {
      throw new Error('无法确认本场所属的账号、存档或循环，请从原战役的联机小队重新打开复盘。');
    }
    const battleNumber = squad.battleNumber;
    return { id: trip?.battle || 'online-' + id + '-' + battleNumber, battleNumber, ...target,
      status: squad.recap.lootStatus || trip?.entry.result,
      legacyReview: !trip && !squad.recap.lootVersion && !squad.recap.legacyLootReviewed && !squad.recap.lootStatus };
  };

  async function setRecapLoot(status, battleNumber = state.squad.battleNumber) {
    if (state.squad.phase === 'story' && state.squad.recap?.battleNumber === battleNumber
        && state.squad.recap.lootStatus === 'loot' && ['loot', 'recording', 'legacy-receipt'].includes(status)) return 'loot';
    const update = await squadLink.request(id, 'action', credentials.token, {
      id: crypto.randomUUID(), type: 'squad-loot', battleNumber, status,
    });
    accept(update);
    return update.room.squad.recap.lootStatus;
  }

  window.reviewAibpSquadLoot = (operation, status) => setRecapLoot(status, operation.battleNumber);
  window.beginAibpSquadLoot = operation => setRecapLoot('recording', operation.battleNumber);
  window.finishAibpVoyageLoot = operation => setRecapLoot('loot', operation.battleNumber);

  function syncVoyageRecap() {
    const trip = roomVoyage();
    const recap = state.squad.recap;
    const result = recap.lootStatus || trip?.voyage.read(trip.entry.id)?.result;
    const legacyReview = !state.squad.voyage && !recap.lootVersion && !recap.legacyLootReviewed && !result;
    const complete = ['loot', 'skip', 'legacy-posted'].includes(result);
    if (trip && complete) trip.voyage.settle(trip.entry, trip.battle, result);
    const status = content.querySelector('[data-recap-loot-status]');
    if (!status) return;
    status.textContent = legacyReview ? '旧版复盘，请先核对历史入账。' : result === 'legacy-posted' ? '已确认旧账，本次未发放资源'
      : result === 'loot' ? '战利品已入账' : result === 'skip' ? '已跳过战利品'
      : result === 'recording' ? '战利品待确认入账，可继续处理' : '战利品待结算';
    const loot = content.querySelector('[data-open-loot]');
    loot.hidden = result === 'skip' || !window.openAibpLoot;
    loot.textContent = legacyReview ? '核对历史入账' : ['legacy-posted', 'loot'].includes(result) ? '查看入账回执' : '计算战利品';
    content.querySelector('[data-voyage-skip]').hidden = complete || legacyReview || result === 'recording';
    const link = content.querySelector('[data-voyage-return]');
    if (link) {
      link.href = trip.voyage.returnUrl(trip.entry);
      link.hidden = !complete;
    }
    for (const continuation of content.querySelectorAll('[data-recap-continue]')) continuation.hidden = !complete;
  }

  function hasHostRecap() {
    const squad = state.squad;
    return actor.role === 'host' && !state.closed && squad?.phase === 'story'
      && squad.recap && squad.recap.battleNumber === squad.battleNumber;
  }

  function renderRecap() {
    if (content.querySelector('[data-squad-loot-recap]')) return syncVoyageRecap();
    dock.hidden = true;
    closeTools();
    boardMount.hidden = true;
    renderCombatTabs(false);
    renderTitanLink(null);
    summary.innerHTML = '';
    const trip = roomVoyage();
    const route = window.ATO_VOYAGE;
    const story = route?.storyUrl(trip?.entry.story);
    const back = squadLink.link('/aibp/squad', id);
    content.innerHTML = squadLink.recapMarkup(state.squad.recap)
      + '<section class="room-recap-actions" data-squad-loot-recap><h3>战后结算</h3><p data-recap-loot-status role="status"></p>'
      + '<div><button type="button" data-open-loot>计算战利品</button> <button type="button" data-voyage-skip>跳过战利品</button>'
      + (trip ? ' <a data-voyage-return data-page-router-ignore="true">返回航行</a>' : '')
      + (story ? ' <a data-recap-continue href="' + escape(route.carry(story, trip?.entry)) + '">返回战后剧情</a>' : '')
      + ' <a href="' + escape(back) + '">返回联机小队</a></div></section>';
    const skip = content.querySelector('[data-voyage-skip]');
    skip.addEventListener('click', async () => {
      if (skip.disabled || !window.confirm('确认结束本场，跳过战利品入账？')) return;
      skip.disabled = true;
      try { await setRecapLoot('skip'); }
      catch (error) { say(error.message); }
      finally { skip.disabled = false; }
    });
    content.querySelector('[data-voyage-return]')?.addEventListener('click', event => {
      event.preventDefault();
      void route.navigate(event.currentTarget.href);
    });
    content.querySelector('[data-open-loot]').addEventListener('click', () => window.openAibpLoot?.());
    syncVoyageRecap();
  }

  async function followFinishedBattle(action) {
    if (pendingFinish?.id !== action.id) return;
    const { choice } = pendingFinish;
    pendingFinish = null;
    if (actor?.role !== 'host' || state.closed || state.squad?.phase !== 'story'
        || state.squad.recap?.battleNumber !== action.battleNumber) return;
    if (choice === 'loot') {
      await window.openAibpLoot?.();
    } else if (choice === 'skip-return') {
      const trip = roomVoyage();
      if (trip) await setRecapLoot('skip', action.battleNumber);
      if (!trip || !trip.voyage.settle(trip.entry, trip.battle, 'skip')
          || trip.voyage.read(trip.entry.id)?.result !== 'skip') {
        syncVoyageRecap();
        say('战利品状态已更新，请在复盘中核对后返航。');
        return;
      }
      await trip.voyage.navigate(trip.voyage.returnUrl(trip.entry), false, { sameTab: trip.entry.sameTab === true });
    }
  }

  function battleEndStatusNames() {
    return state.heroes.flatMap((hero, seat) => [
      ...Object.values(roomStatuses.held(hero)).map(id => roomStatuses.cards[id]).filter(card => card?.end),
      ...heldStatusTrauma(seat).map(item => item.card).filter(card => card.statusEnd),
    ].map(card => hero.name + ' · ' + card.name));
  }

  function finishSquadBattle() {
    const statusNames = battleEndStatusNames();
    if (pendingFinish || root.querySelector('.room-battle-finish[open]')) return;
    const battleNumber = state.squad?.battleNumber;
    const trip = roomVoyage();
    const dialog = document.createElement('dialog');
    dialog.className = 'room-trauma-dialog room-battle-finish';
    dialog.innerHTML = '<form><h3>结束战斗</h3><p>已按部位牌结算累计损伤。</p><ul>'
      + state.heroes.map((hero, seat) => '<li>' + escape(hero.name) + ' · ' + (state.damageBySeat?.[seat] ?? 0) + '</li>').join('')
      + '</ul>' + (statusNames.length ? '<p>结束前请先按牌面结算战斗结束效果。</p><ul>'
        + statusNames.map(name => '<li>' + escape(name) + '</li>').join('') + '</ul>' : '')
      + '<details><summary>调整其他来源造成的损伤</summary>'
      + state.heroes.map((hero, seat) => '<label>' + escape(hero.name)
        + '<input type="number" min="0" max="999" step="1" name="damage-' + seat
        + '" placeholder="' + (state.damageBySeat?.[seat] ?? 0) + '"></label>').join('')
      + '</details><footer><button type="submit" value="recap">结束并查看复盘</button>'
      + (window.openAibpLoot ? '<button type="submit" value="loot">结束并计算战利品</button>' : '')
      + (trip && !trip.entry.result ? '<button type="submit" value="skip-return">跳过战利品并返回航行</button>' : '')
      + '<button type="button" data-cancel>取消</button></footer></form>';
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      if (pendingFinish || actor?.role !== 'host' || state.closed || state.squad?.phase !== 'battle'
          || state.squad.battleNumber !== battleNumber) { dialog.close(); return; }
      const fields = new FormData(event.currentTarget);
      const damage = state.heroes.map((_, seat) => {
        const value = fields.get('damage-' + seat);
        return value === '' ? null : Number(value);
      });
      pendingFinish = { id: crypto.randomUUID(), choice: event.submitter?.value || 'recap' };
      dialog.close();
      send({ id: pendingFinish.id, type: 'end', ...(damage.some(value => value !== null) && { damage }) });
    };
    root.append(dialog);
    dialog.showModal();
  }

  function syncProjection() {
    if (state?.turn?.responseWindow) return;
    if (actor?.role !== 'host' || state.closed || !state.board || (state.squad && state.squad.phase !== 'battle')) return;
    const authoritative = state.hostBattleDeck;
    if (authoritative && authoritative.revision !== hostDeckRevision) {
      if (authoritative.operation !== projectionAction
          && !window.setAibpRoomBattleDeck?.(authoritative.data)) return;
      hostDeckRevision = authoritative.revision;
      if (authoritative.operation !== projectionAction) {
        lastProjectionSent = JSON.stringify([window.getAibpRoomProjection?.(), window.getAibpRoomBattleDeck?.()]);
      }
    }
    if (projectionAction) return;
    const projection = window.getAibpRoomProjection?.();
    if (!projection || projection.apostle !== state.board.apostle) return;
    const deck = state.squad && window.getAibpRoomBattleDeck?.();
    const key = JSON.stringify([projection, deck]);
    if (key === lastProjectionSent) return;
    lastProjectionSent = key;
    projectionAction = crypto.randomUUID();
    send({ id: projectionAction, type: 'room-projection', projection, ...(deck && { deck, deckRevision: hostDeckRevision }) });
  }

  window.submitAibpRoomBp = mode => {
    if (actor?.role !== 'host' || !state.deckRevision || state.closed || state.squad?.phase !== 'battle') return false;
    const seat = state.bpSeat ?? state.turn?.bonusAttack?.seat ?? state.turn?.seat ?? rollSeat;
    if (!mode) {
      const activeSeat = state.turn?.bonusAttack?.seat ?? state.turn?.seat;
      const drawSeat = state.bpSeat ?? activeSeat ?? (dice.pendingPowerRoll(state, rollSeat) ? rollSeat : undefined);
      if (drawSeat !== undefined && !canRequestBp(drawSeat)) { say('请在对应的泰坦回合揭示部位牌。'); return true; }
      send({ id: crypto.randomUUID(), type: 'bp-request', seat: drawSeat, round: state.round, ...bonusContext(drawSeat) });
      return true;
    }
    const value = ['discard', 'defeat', 'critical'].indexOf(mode);
    if (value < 0 || (!state.turn?.bonusAttack && state.projection?.sharedDeck && state.projection.aiPending)) return false;
    if (!canSettleBp(seat)) {
      say('请先揭示并核对当前部位牌。');
      return true;
    }
    const roll = dice.pendingPowerRoll(state, seat);
    send({ id: crypto.randomUUID(), type: 'bp-settle', seat, round: state.round, ...bonusContext(seat),
      ...(roll && { roll: roll.id }), value, card: state.projection.bp.src });
    return true;
  };

  function bossIdentityArt() {
    const logo = window.BattleBoardSprites?.forApostle?.(state.board?.apostle)?.icon;
    return logo ? '<img class="boss-identity-art" src="' + escape(logo) + '" alt="">' : '';
  }

  const bossTokenLabels = {
    AT: '永世力场', DA: '凶险', ED: '闪避骰', HT: '命中难度',
    SP: '速度', ps: '闪避难度', py: '命运',
  };
  function currentCardTokens(path) {
    const projection = state?.projection;
    if (!projection) return [];
    const matchesCard = src => src && path === '/aibp/' + src;
    const relevant = matchesCard(projection.bp?.src) ? /^AT[+-]\.png$/
      : [projection.ai?.src, projection.signature].some(matchesCard) ? /^(?:(?:DA|ED|ps)[+-]|py\+)\.png$/ : null;
    if (!relevant) return [];
    return (projection.tokens || []).filter(token => token.count > 0 && relevant.test(token.file))
      .map(token => ({ ...token, name: bossTokenLabels[token.file.slice(0, 2)] + (token.file.includes('-') ? ' −' : ' +') }));
  }

  function bossTokenAdjustment(tokens, code, perHit = false) {
    return (tokens || []).reduce((total, token) => {
      if (Boolean(token.perHit) !== perHit || token.demidjinnWishArmor) return total;
      return total + (token.file === code + '+.png' ? token.count : token.file === code + '-.png' ? -token.count : 0);
    }, 0);
  }

  const hitLabel = value => Number.isFinite(value) ? value + '+' : value;

  function attackDifficultyMarkup(seat) {
    if (state.tableBoss || !state.board) return '';
    const { apostle, level } = state.board;
    const row = window.AIBP_BOSS_LEVEL_DATA?.bosses?.[apostle]?.levels?.[level];
    const base = row?.stats.hitRequirement;
    if (!Number.isFinite(base)) return '<div class="room-hit-stats">命中难度 · 见骇物面板</div>';
    const precision = window.ATO_GEAR_INVENTORY.modifierValue(state.heroes[seat], 'precision');
    const change = bossTokenAdjustment(state.projection?.tokens, 'HT');
    return '<div class="room-hit-stats"><strong>命中难度 ' + hitLabel(base + change - precision) + '</strong>' + (precision ? '<small>已计入精准标记 ' + signedModifier(precision) + '</small>' : '') + '</div>';
  }

  function roomBossTokens(tokens) {
    if (!tokens) return '';
    const counters = { demidjinn: '以怨还怨', dragon: '累计指示物', meduketos: '累计损伤' };
    const entries = tokens.map(token => {
      const attribute = bossTokenLabels[token.file.slice(0, 2)];
      const sign = token.file.includes('-') ? '−' : '+';
      const label = token.text || token.label || (token.midascorePain ? '疼痛增量' : '')
        || counters[token.c45PanelCounter] || (attribute ? attribute + ' ' + sign + token.count : '')
        || (token.file === 'CM.jpg' ? '临界质量' : '通用标记');
      const detail = (attribute && !token.label ? '' : ' ×' + token.count) + (token.perHit ? ' / 命中' : '');
      const icon = token.file ? '<img src="/aibp/ps/other/token/' + encodeURIComponent(token.file) + '" alt="" loading="lazy">' : '';
      return '<li>' + icon + '<span>' + escape(label + detail) + '</span></li>';
    }).join('');
    return '<h4>当前标记</h4>' + (entries ? '<ul class="room-boss-tokens">' + entries + '</ul>' : '<p>无</p>');
  }

  function roomBossStats(projection) {
    const { apostle, level } = state.board;
    const rows = window.AIBP_BOSS_LEVEL_DATA?.bosses?.[apostle]?.levels ?? {};
    const levels = Object.values(rows);
    const current = rows[level];
    const tokens = projection?.tokens;
    const net = (code, perHit) => bossTokenAdjustment(tokens, code, perHit);
    const signed = value => value > 0 ? '+' + value : value;
    const adjusted = (value, delta, format = value => value) => Number.isFinite(value)
      ? format(value + delta) : delta && value !== '∞' ? (value ?? '—') + '（' + signed(delta) + '）' : value;
    const per = (attack, hit) => [attack ? signed(attack) + ' / 攻击' : '', hit ? signed(hit) + ' / 命中' : '']
      .filter(Boolean).join('、') || '—';
    const wounds = row => projection?.damage?.wounds || row?.stats.wounds;
    const columns = [
      ['生命值', row => row.stats.wounds, wounds],
      ['速度', row => row.stats.movement, row => adjusted(row?.stats.movement, net('SP'), value => Math.max(0, value))],
      ['命中难度', row => hitLabel(row.stats.hitRequirement), row => adjusted(row?.stats.hitRequirement, net('HT'), hitLabel)],
      ['永世力场修正', row => signed(row.bonuses.at), () => signed(net('AT'))],
      ['闪避骰修正', row => signed(row.bonuses.evasionDice), () => signed(net('ED'))],
      ['开战晋升', row => row.bonuses.promotions],
    ];
    if (net('ps')) columns.push(['闪避难度修正', () => '—', () => signed(net('ps'))]);
    if (net('DA') || net('DA', true) || levels.some(({ bonuses }) => bonuses.dangerPerAttack || bonuses.dangerPerHit)) {
      columns.push(['凶险', row => per(row.bonuses.dangerPerAttack, row.bonuses.dangerPerHit), () => per(net('DA'), net('DA', true))]);
    }
    if (net('py') || net('py', true) || levels.some(({ bonuses }) => bonuses.fatePerAttack || bonuses.fatePerHit)) {
      columns.push(['命运', row => per(row.bonuses.fatePerAttack, row.bonuses.fatePerHit), () => per(net('py'), net('py', true))]);
    }
    const cell = value => escape(value ?? '—');
    const attrs = current || projection
      ? '<dl>' + (projection ? [['损伤', () => projection.damage.total]] : []).concat(columns).map(([label, base, live]) =>
        '<div><dt>' + label + '</dt><dd>' + cell(live && (tokens || live === wounds) ? live(current) : current ? base(current) : undefined) + '</dd></div>').join('') + '</dl>'
      : '<p>此等级的属性暂无记录。</p>';
    const comparison = levels.length > 1
      ? '<details class="room-boss-levels"><summary>各等级属性对照</summary>'
        + '<div class="room-boss-level-scroll" role="region" aria-label="各等级属性对照" tabindex="0">'
        + '<table><thead><tr><th scope="col">等级</th>'
        + columns.map(([label]) => '<th scope="col">' + label + '</th>').join('') + '</tr></thead>'
        + '<tbody>' + levels.map(row => '<tr' + (row === current ? ' aria-current="true"' : '') + '>'
          + '<th scope="row">' + cell(row.label) + '</th>'
          + columns.map(([, value]) => '<td>' + cell(value(row)) + '</td>').join('') + '</tr>').join('')
        + '</tbody></table></div></details>'
      : '';
    return '<section class="room-boss-stats"><h4>骇物属性 · Lv ' + cell(current?.label ?? level)
      + '</h4>' + attrs + roomBossTokens(tokens) + comparison + '</section>';
  }

  function roomProjection(showStats = false) {
    const projection = state.projection;
    const heading = '<h3>' + bossIdentityArt() + '骇物战况</h3>';
    const stats = showStats && state.board ? roomBossStats(projection) : '';
    if (!projection) return state.board
      ? '<section class="room-projection">' + heading + stats + '<p>等待房主同步 AIBP 战况。</p></section>' : '';
    const { title, level, panel, signature, ai, bp, aiDeck, bpDeck, damage } = projection;
    const bossArt = (src, label) => src ? cardImage('/aibp/' + src, label) : '';
    function deckCards(type, card, deck) {
      const face = bossArt(card?.src, card?.label || type) || '<p>尚未揭示</p>';
      const reverse = deck.back?.src ? bossArt(deck.back.src, deck.back.label || type + ' 牌背')
        : '<p>' + (deck.count ? escape(deck.backs || '等待牌背同步') : '牌堆已空') + '</p>';
      return '<div data-projection-deck="' + type + '"><h4>' + type + '</h4><div class="room-projection-pair">'
        + '<div><small>最后揭示</small>' + face + '</div><div><small>下一张牌背</small>' + reverse + '</div></div></div>';
    }
    function deckCounts(label, deck) {
      return '<div><dt>' + label + '</dt><dd>牌背 ' + deck.count + ' 张 · 弃牌 ' + deck.discard + ' 张</dd>'
        + (deck.backs ? '<dd class="room-projection-deck">' + escape(deck.backs) + '</dd>' : '') + '</div>';
    }
    const damageText = damage.total + (damage.wounds ? ' / ' + damage.wounds : '')
      + (damage.damage1 == null ? '' : '（' + damage.damage1 + ' + ' + damage.damage2 + '）');
    const signatureCard = signature
      ? '<div class="room-projection-panel"><h4>招牌技</h4>' + bossArt(signature, '招牌技') + '</div>' : '';
    return '<section class="room-projection">' + heading + '<p>' + escape([title, level].filter(Boolean).join(' · ')) + '</p>'
      + (showStats ? '<div class="room-boss-quick">' + signatureCard + stats + '</div>' : '')
      + '<div class="room-projection-cards">' + deckCards('AI', ai, aiDeck) + deckCards('BP', bp, bpDeck)
      + '<div class="room-projection-panel"><h4>骇物面板</h4>' + (bossArt(panel, title) || '<p>暂无面板图</p>') + '</div>'
      + (showStats ? '' : signatureCard) + '</div>'
      + '<dl class="room-projection-counts"><div><dt>损伤</dt><dd>' + damageText + '</dd></div>'
      + deckCounts('AI 牌堆', aiDeck) + deckCounts('BP 牌堆', bpDeck) + '</dl></section>';
  }

  function argoAbilities() {
    const config = state.configuration;
    if (!config?.abilities?.length && !config?.reserve?.length) return '';
    const editable = actor?.role !== 'viewer' && !state.closed;
    const cards = [...config.abilities, ...config.reserve];
    return '<section class="room-argo-abilities"><header><h3>阿尔戈能力</h3></header><small>' + escape(config.name) + ' · 已准备 '
      + config.abilities.length + '/' + config.limit + ' · 每项每轮限用一次</small><div class="room-argo-cards">'
      + cards.map(card => {
        const reserve = config.reserve.includes(card);
        const used = state.argoAbilities?.[card.id] || { used: 0, lastRound: null };
        const exhausted = used.lastRound === state.round;
        const limit = battleConfig.abilityCapacity(card.id);
        const depleted = limit !== null && used.used >= limit;
        const label = limit === null ? '已用 ' + used.used + ' 次 · 次数按卡面'
          : '剩余 ' + Math.max(0, limit - used.used) + ' / ' + limit + ' 次';
        const canUndo = exhausted && (actor.role === 'host' || used.by === actor.seat);
        const controls = editable && !reserve ? '<div class="battle-room-card-controls"><button type="button" data-action="argo-use" data-key="'
          + escape(card.id) + '"' + (exhausted || depleted ? ' disabled' : '') + '>使用并横置</button>'
          + (canUndo ? '<button type="button" data-action="argo-undo" data-key="' + escape(card.id) + '">撤销本次</button>' : '') + '</div>' : '';
        return '<div class="room-argo-card" data-argo-id="' + escape(card.id) + '" data-card-state="' + (exhausted ? 'exhausted' : 'ready')
          + '"><div class="room-argo-card-window">' + cardImage('../' + card.path, card.name) + '</div><span>' + escape(card.name)
          + (reserve ? ' · 备用' : '') + '</span><strong>' + label + '</strong><small>'
          + (exhausted ? '本轮已用 · 已横置' : depleted ? '次数已用尽' : reserve ? '备用能力' : '可使用') + '</small>' + controls + '</div>';
      }).join('') + '</div></section>';
  }

  function configFields(available) {
    const configs = available.record.battleConfigurations || [];
    const active = configs.find(config => config.id === available.record.activeBattleConfiguration) || {};
    const options = configs.map(config => '<option value="' + escape(config.id) + '"' + (config.id === active.id ? ' selected' : '') + '>' + escape(config.name) + '</option>').join('');
    return '<fieldset class="room-configuration"><legend>阿尔戈能力 · 战斗配置</legend>'
      + '<label>已保存配置<select name="configuration"><option value="">新配置</option>' + options + '</select></label>'
      + '<label>配置名称<input name="configName" maxlength="60" value="' + escape(active.name || '战斗配置') + '" required></label>'
      + '<p data-config-limit>可准备 ' + available.limit + ' 项' + (available.reserveLimit ? ' · 可另选 1 项备用' : '') + '</p>'
      + '<div class="room-config-choices">' + available.cards.map(card => '<label><img src="../' + escape(card.path) + '" alt="' + escape(card.name)
        + '" loading="lazy"><span>' + escape(card.name) + '<input name="ability" type="checkbox" value="' + escape(card.id)
        + '"' + (active.abilities?.includes(card.id) ? ' checked' : '') + '>准备'
        + (available.reserveLimit ? '<input name="reserve" type="checkbox" value="' + escape(card.id) + '"' + (active.reserve?.includes(card.id) ? ' checked' : '') + '>备用' : '')
        + '</span></label>').join('') + '</div>'
      + (available.cards.length ? '' : '<p>尚无已学会的阿尔戈能力，可在科技页解锁。</p>')
      + '<button type="button" data-save-config>保存战斗配置</button><p data-config-status role="status"></p></fieldset>';
  }

  function readConfig(form) {
    const fields = new FormData(form);
    return { name: fields.get('configName'), abilities: fields.getAll('ability'), reserve: fields.getAll('reserve') };
  }

  async function saveConfig(form) {
    const status = form.querySelector('[data-config-status]');
    const button = form.querySelector('[data-save-config]');
    const chosen = form.elements.configuration.value;
    const configId = chosen || (form.dataset.configDraftId ||= crypto.randomUUID());
    const draft = { id: configId, ...readConfig(form) };
    const profile = battleConfig.profileId(lobbyCampaign);
    const accountId = lobbyCampaign.accountId;
    const base = (battleConfig.availability(lobbyCampaign, abilityDictionary).record.battleConfigurations || []).find(entry => entry.id === configId);
    button.disabled = true;
    status.textContent = '正在保存配置';
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const response = await fetch(campaignUrl, { cache: 'no-store' });
        if (!response.ok) throw new Error('请先登录后保存配置。');
        const data = await response.json();
        const campaign = data.campaign;
        if (battleConfig.profileId(campaign) !== profile || data.user?.id !== accountId) throw new Error('账号或档案已切换，请重新打开战斗配置。');
        const available = battleConfig.availability(campaign, abilityDictionary);
        battleConfig.prepare(draft, available);
        const configs = available.record.battleConfigurations || [];
        const current = configs.find(entry => entry.id === configId);
        const alreadySaved = JSON.stringify(current) === JSON.stringify(draft);
        if (!alreadySaved && JSON.stringify(current) !== JSON.stringify(base)) throw new Error('该配置已在其他页面修改，请重新载入。');
        const record = { ...available.record, activeBattleConfiguration: configId,
          battleConfigurations: [...configs.filter(entry => entry.id !== configId), draft] };
        if (!alreadySaved || available.record.activeBattleConfiguration !== configId) {
          const saved = await fetch(campaignUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ section: 'record', userId: profile, state: record,
              expectedRevision: campaign.sectionRevisions.record, expectedAccountId: accountId }) });
          if (saved.status === 409) continue;
          if (!saved.ok) throw new Error((await saved.json()).error || '保存失败');
        }
        lobbyCampaign = { ...campaign, accountId };
        if (campaign.sections.record?.users || campaign.sections.record?.accounts) {
          const key = campaign.sections.record.users ? 'users' : 'accounts';
          campaign.sections.record[key][profile] = record;
        } else campaign.sections.record = record;
        const fields = form.querySelector('.room-configuration');
        fields.outerHTML = configFields({ ...available, record });
        form.querySelector('[data-config-status]').textContent = '已保存，下次可直接选择这套配置。';
        return;
      }
      throw new Error('保存时发生并发修改，请重试。');
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  }

  const renderedMarkup = new WeakMap();
  function renderMarkup(target, markup) {
    const previous = renderedMarkup.get(target);
    const current = [...target.childNodes];
    const intact = previous && current.length === previous.nodes.length
      && current.every((node, index) => node === previous.nodes[index]);
    if (intact && previous.markup === markup) return;
    const template = document.createElement('template');
    template.innerHTML = markup;
    const next = [...template.content.childNodes];
    const sources = next.map(node => node.outerHTML ?? node.textContent);
    for (const [index, node] of next.entries()) {
      // Compare the source HTML. The language observer may have translated
      // the live node, and open details and focused controls carry local state.
      if (intact && previous.sources[index] === sources[index]) continue;
      if (current[index]) current[index].replaceWith(node);
      else target.append(node);
    }
    for (const node of current.slice(next.length)) node.remove();
    renderedMarkup.set(target, { markup, sources, nodes: [...target.childNodes] });
  }

  const renderedSections = new WeakMap();
  function renderSections(target, sections) {
    const previous = renderedSections.get(target);
    const current = previous?.nodes.filter(Boolean);
    const intact = current?.length === target.childNodes.length
      && current.every((node, index) => node === target.childNodes[index]);
    if (!intact) target.replaceChildren();
    const nodes = [];
    let anchor = null;
    let template;
    // Stable slots let unrelated state updates skip parsing unchanged sections.
    for (let index = sections.length - 1; index >= 0; index--) {
      const html = sections[index];
      const old = intact ? previous.nodes[index] : null;
      if (!html) {
        old?.remove();
        nodes[index] = null;
        continue;
      }
      if (old && previous.sections[index] === html) {
        anchor = nodes[index] = old;
        continue;
      }
      template ||= document.createElement('template');
      template.innerHTML = html;
      const node = template.content.firstElementChild;
      if (old) old.replaceWith(node);
      else target.insertBefore(node, anchor);
      anchor = nodes[index] = node;
    }
    renderedSections.set(target, { sections, nodes });
  }

  function screenHero(hero, seat) {
    const stats = Object.entries(statNames).map(([key, label]) => '<span data-screen-stat="' + key + '">'
      + marker('../hero/assets/tri_' + key + '.png', label) + '<strong>' + hero.stats[key] + '</strong></span>').join('');
    const markers = Object.entries(titanMarkerNames).filter(([key]) => hero.markers?.[key])
      .map(([key, label]) => label + ' ' + hero.markers[key]);
    const condition = hero.condition !== 'standing' && conditionNames[hero.condition];
    const trauma = traumaCardList(seat, false);
    const status = [...Object.values(roomStatuses.held(hero)).filter(id => id !== hero.condition).map(id => roomStatuses.cards[id]?.name),
      ...heldStatusTrauma(seat).map(item => item.card.name)];
    const titan = hero.titan && window.ATO_GEAR_INVENTORY.titanLabel(hero.titan);
    return '<article class="room-screen-hero"><header>' + rollAvatar(seat) + '<div><h4>' + escape(hero.name)
      + '</h4>' + (titan ? '<small>' + escape(titan) + '</small>' : '') + '</div></header>'
      + '<div class="room-screen-stats">' + stats + '</div>'
      + ([condition, ...status, ...markers].filter(Boolean).length ? '<p>' + [condition, ...status, ...markers].filter(Boolean).map(escape).join(' · ') + '</p>' : '')
      + (trauma ? '<ul class="room-screen-trauma">' + trauma + '</ul>' : '') + '</article>';
  }

  let latestScreenActivity;
  const screenAlerts = new Map();

  function screenActivityKind(entry) {
    if (entry.kind === 'roll' || entry.kind === 'reroll') return 'roll';
    if (entry.kind === 'ai-request') return 'ai';
    if (entry.kind === 'room-projection' && /^AI(?: |、|$)/.test(entry.detail)) return 'ai';
    return null;
  }

  function screenActivityDetail(entry) {
    return (entry.detail || '').replace(/^AI (?=AI\b)/, '');
  }

  function renderScreenActivity(log, alerts) {
    const activity = state.activity || [];
    const index = activity.findIndex(entry => entry.id === latestScreenActivity);
    const incoming = latestScreenActivity === undefined ? [] : activity.slice(0, index < 0 ? activity.length : index);
    latestScreenActivity = activity[0]?.id ?? null;
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 12;
    const entries = [...activity].reverse();
    const items = entries.map(entry => {
      const hero = entry.seat == null ? '' : state.heroes[entry.seat]?.name;
      const detail = screenActivityDetail(entry);
      return '<li><small>第 ' + entry.round + ' 轮</small><p><strong>' + escape(hero || entry.by || '房主')
        + '</strong> · ' + escape(entry.label) + (detail ? ' · ' + escape(detail) : '') + '</p></li>';
    }).join('');
    renderMarkup(log, items || '<li>等待战斗操作。</li>');
    if (atEnd) log.scrollTop = log.scrollHeight;

    for (const kind of ['ai', 'roll']) {
      const alert = alerts.querySelector('[data-screen-alert="' + kind + '"]');
      const entry = incoming.find(item => screenActivityKind(item) === kind);
      if (entry) {
        const prior = screenAlerts.get(kind);
        clearTimeout(prior?.timer);
        const hero = state.heroes[entry.seat];
        const ai = state.projection?.aiPending && state.projection.ai;
        const roll = kind === 'roll' && (state.rolls || []).find(item =>
          entry.kind === 'roll' ? item.id === entry.id : item.id === state.lastBattleRollId && item.seat === entry.seat);
        const art = kind === 'ai' && ai?.src
          ? '<img class="room-screen-ai-card" src="/aibp/' + escape(ai.src) + '" alt="' + escape(ai.label || 'AI 卡牌') + '">'
          : roll ? '<div class="room-screen-dice">' + roll.dice.map(die => dice.faceMarkup(die, './room-dice-art/')).join('') + '</div>' : '';
        const title = kind === 'ai' ? '揭示 AI' : [hero?.name, entry.label].filter(Boolean).join(' · ');
        alert.innerHTML = '<strong>' + escape(title) + '</strong><span>' + escape(screenActivityDetail(entry)) + '</span>' + art;
        alert.hidden = false;
        const timer = setTimeout(() => {
          alert.hidden = true;
          alert.replaceChildren();
          screenAlerts.delete(kind);
          log.querySelector('[data-screen-highlight="' + kind + '"]')?.removeAttribute('data-screen-highlight');
        }, kind === 'ai' ? 8000 : 6000);
        screenAlerts.set(kind, { id: entry.id, timer });
      }
    }
    for (const [i, entry] of entries.entries()) {
      const kind = screenActivityKind(entry);
      if (kind && screenAlerts.get(kind)?.id === entry.id) log.children[i].dataset.screenHighlight = kind;
      else log.children[i].removeAttribute('data-screen-highlight');
    }
  }

  function renderViewer() {
    document.body.classList.add('room-viewer');
      dock.hidden = true;
    const active = state.turn?.seat == null ? '' : state.heroes[state.turn.seat]?.name;
    const phase = state.turn?.phase === 'apostle' ? '骇物轮次' : state.turn?.phase === 'titans' ? '泰坦轮次' : '';
    const heading = ['第 ' + state.round + ' 轮', phase, active, state.closed && '已结束'].filter(Boolean).join(' · ');
    renderMarkup(summary, '<header class="battle-room-head"><h2>' + escape(state.title) + '</h2><p>'
      + escape(heading) + '</p></header>');
    if (!content.querySelector('.room-screen-layout')) {
      content.innerHTML = '<div class="room-screen-layout"><div class="room-screen-sidebar">'
        + '<section><h3>队伍状态</h3><div data-screen-heroes></div></section>'
        + '<section><h3>战斗简报</h3><ol class="room-screen-log" tabindex="0" aria-label="按时间排列的战斗简报"></ol></section></div>'
        + '<section><h3>战斗面板</h3><div data-screen-fight></div><div data-screen-board></div>'
        + '<div data-screen-projection></div></section></div>'
        + '<aside class="room-screen-alerts" aria-label="战斗提示">'
        + '<article data-screen-alert="ai" aria-live="polite" hidden></article>'
        + '<article data-screen-alert="roll" aria-live="polite" hidden></article></aside>';
      content.querySelector('[data-screen-board]').append(boardMount);
    }
    renderMarkup(content.querySelector('[data-screen-heroes]'), state.heroes.map(screenHero).join(''));
    const pool = Object.entries(poolNames).map(([key, label]) => '<span>'
      + marker('images/battle-markers/' + key + '.webp', label) + '<strong>' + state.pool[key] + '</strong></span>').join('');
    renderMarkup(content.querySelector('[data-screen-fight]'), (state.battleGoal ? '<p class="room-screen-goal"><strong>战斗目标</strong> '
      + escape(state.battleGoal) + '</p>' : '') + '<div class="room-screen-stats" aria-label="克拉托斯池">' + pool + '</div>');
    renderMarkup(content.querySelector('[data-screen-projection]'), roomProjection());

    renderScreenActivity(content.querySelector('.room-screen-log'), content.querySelector('.room-screen-alerts'));
    updateStatus();
  }

  function rollHistoryMarkup() {
    const latestRoll = state.rolls.find(roll => roll.id === state.lastBattleRollId) || state.rolls[0];
    const logCard = (roll, latest) => rollCard(roll, latest, { showBpControls: roll.seat !== rollSeat });
    const rolls = latestRoll ? logCard(latestRoll, true)
      + state.rolls.filter(roll => roll !== latestRoll).map(roll => logCard(roll, false)).join('') : '';
    return '<section class="battle-room-rolls"><h3>掷骰记录</h3>'
      + (rolls ? '<ol>' + rolls + '</ol>' : '<p>还没有掷骰。</p>') + '</section>';
  }

  function renderBattleHistory(details) {
    const history = details.querySelector('[data-room-history]');
    const personal = actor.role === 'player' || hostPersonalView;
    renderSections(history, [details.open && !personal && rollHistoryMarkup(), details.open && teamActivity()]);
  }

  content.addEventListener('toggle', event => {
    const details = event.target;
    if (details.matches('.room-battle-history') && content.contains(details) && state) renderBattleHistory(details);
  }, true);

  function renderTableRemote() {
    const seat = actor.seat ?? 0;
    const hero = state.heroes[seat];
    const editable = actor.role === 'player' && !state.closed;
    const counters = [...Object.entries(statNames), ...Object.entries(titanMarkerNames)].map(([key, label]) => {
      const stat = Object.hasOwn(statNames, key);
      return '<div><span>' + label + '</span>' + buttons(stat ? 'stat' : 'titan-marker', key,
        (stat ? hero.stats[key] : hero.markers?.[key]) ?? 0, seat, label, stat ? 30 : 99, editable) + '</div>';
    }).join('');
    const condition = editable ? '<label>泰坦状态 <select data-condition="' + seat + '">'
      + Object.entries(conditionNames).map(([value, text]) => '<option value="' + value + '"'
        + (value === hero.condition ? ' selected' : '') + '>' + text + '</option>').join('') + '</select></label>'
      : '<p>泰坦状态 · ' + escape(conditionNames[hero.condition]) + '</p>';
    const cards = ['ai', 'bp'].map(key => {
      const card = state.projection?.[key + 'Pending'] && state.projection[key];
      const label = key === 'ai' ? 'AI 牌' : '部位牌';
      return '<div><h4>' + label + '</h4>' + (card ? cardImage('/aibp/' + card.src, card.label || label) : '<p>等待桌边揭示</p>') + '</div>';
    }).join('');
    renderMarkup(summary, '<div class="battle-room-head"><div><h2>' + escape(hero.name) + '</h2><p>实体桌战 · 远程席位'
      + (state.closed ? ' · 已结束' : '') + '</p></div></div>'
      + (editable ? '<nav class="room-table-links" aria-label="远程席位导航"><a href="#room-dice">掷骰</a>'
        + '<a href="#room-table-cards">牌面</a><a href="#room-status">我的状态</a><a href="#room-equipment">装备</a></nav>' : ''));
    renderSections(content, [
      editable && '<section class="room-dice-panel" id="room-dice"></section>',
      '<section class="room-table-cards" id="room-table-cards"><h3>桌边揭示</h3><div>' + cards + '</div></section>',
      '<section class="room-hero-status" id="room-status"><h3>我的状态</h3>' + condition
        + '<div class="battle-room-stats">' + counters + '</div>' + traumaControls(hero, seat, editable) + statusCards(hero, seat, editable) + '</section>',
      heroCard(hero, seat, { equipmentOnly: true }),
      !editable && rollHistoryMarkup(),
    ]);
    if (editable) renderDicePanel(content.querySelector('#room-dice'), '');
  }

  function render() {
    // Card art can arrive after the room has already switched to its recap.
    if (state.squad && (state.closed || state.squad.phase !== 'battle')) {
      if (hasHostRecap()) renderRecap();
      return;
    }
    if (traumaDialog.open) updateHitTraumaPreview();
    if (state.tableBoss) return renderTableRemote();
    const { role } = actor;
    if (role === 'viewer') {
      renderTurnStatus();
      return renderViewer();
    }
    const seat = personalSeat();
    const host = role === 'host';
    const edit = role !== 'viewer' && !state.closed;
    const personalLink = host && Number.isInteger(seat)
      ? '<a href="' + escape(hostPersonalView
        ? '/aibp/?battle=' + id + (state.board?.apostle ? '&apostle=' + state.board.apostle : '')
        : '/aibp/room?battle=' + id + '&personal=1') + '">' + (hostPersonalView ? '返回房主战斗台' : '个人战斗面板') + '</a>' : '';
    const links = host && credentials.keys ? '<div class="battle-room-links">' + personalLink
      + (!state.closed && !state.squad ? '<button type="button" data-room-copy="invite">复制玩家邀请</button>' : '')
      + '<a href="' + escape(roomLink('view', credentials.keys.viewer)) + '" target="_blank" rel="noopener">打开只读投屏</a>'
      + (state.closed ? '<a href="./">返回 AIBP 开新战斗</a>' : '') + '</div>' : '';
    const controls = host && !state.closed
      ? '<button type="button" data-action="end">结束战斗</button>' : '';
    const pool = Object.entries(poolNames).map(([key, label]) => '<div>' + marker('images/battle-markers/' + key + '.webp', label)
      + buttons('pool', key, state.pool[key], undefined, label, 99, edit) + '</div>').join('');
    const clearPool = edit ? '<button type="button" data-action="pool-clear"'
      + (Object.values(state.pool).every(value => value === 0) ? ' disabled' : '') + '>一键清空</button>' : '';
    const heroes = state.heroes.map(heroCard);
    const shownSeat = host ? equipmentSeat : seat;
    const heroTabs = host && !hostPersonalView ? heroSeatButtons(shownSeat, 'equipment') : '';
    const own = heroes[shownSeat];
    const ownHeading = own && '<h3 class="battle-room-heading">' + (host && !hostPersonalView ? '泰坦与装备' : '我的英雄') + '</h3>';
    const teammates = heroes.filter((_, index) => index !== shownSeat);
    const overview = teammates.length && '<details class="battle-room-team"'
      + (content.querySelector('.battle-room-team')?.open ? ' open' : '')
      + '><summary>队伍状态 · ' + teammates.length + ' 位队友</summary><div class="battle-room-grid">' + teammates.join('') + '</div></details>';
    for (const [id, choices] of selectedDice) {
      const roll = state.rolls.find(entry => entry.id === id);
      for (const dieId of choices) if (!roll?.dice.some(die => die.id === dieId && dice.canReroll(die))) choices.delete(dieId);
      if (!choices.size) selectedDice.delete(id);
    }
    const personal = (role === 'player' || (host && hostPersonalView)) && edit;
    const active = document.activeElement;
    const focusRoot = summary.contains(active) ? summary : content;
    const focus = active && focusRoot.contains(active) ? [...focusRoot.querySelectorAll('button,select,input')].indexOf(active) : -1;
    const selection = focus >= 0 && active.name;
    renderMarkup(summary, '<div class="battle-room-head"><div><h2>' + escape(state.title) + '</h2><p>第 ' + state.round
      + ' 轮' + (state.closed ? ' · 已结束' : '') + '</p></div></div>' + links
      + (controls ? '<div class="battle-room-links">' + controls + '</div>' : ''));
    const goal = state.battleGoal ? '<section class="room-battle-goal"><h3>战斗目标</h3><p>'
      + escape(state.battleGoal) + '</p></section>' : '';
    const second = state.secondAbility;
    const trackedAttack = activeAttackFor(host ? rollSeat : seat);
    const canFinishTurn = !trackedAttack && second?.round === state.round && state.turn?.phase === 'titans'
      && state.turn.seat === second.seat && (host ? rollSeat === second.seat : seat === second.seat);
    const showFirstAbility = edit && ['attack', 'power'].includes(rollMode);
    const poolSection = '<section class="battle-room-pool" id="room-kratos-pool" tabindex="-1"><header><h3>'
      + (showFirstAbility && trackedAttack?.stage === 'first' ? '第一能力时段 · ' : '')
      + '克拉托斯池</h3>' + (trackedAttack?.stage === 'cleanup' ? '' : clearPool) + '</header>' + (second && second.round === state.round
        && (!trackedAttack || trackedAttack.stage === 'second')
        ? '<p class="room-second-ability"><strong>第二能力时段 · ' + escape(state.heroes[second.seat]?.name)
          + '</strong> · 先结算响应与激化，再清空旧标记（按卡文保留例外），之后加入本次标记。</p>'
        + (canFinishTurn ? '<button type="button" data-action="turn-finish" data-seat="' + second.seat + '">结束回合</button>' : '') : '')
      + '<div>' + pool + '</div></section>';
    if (edit) {
      renderMarkup(stickyPool.firstElementChild, '<strong>克拉托斯池</strong>' + Object.entries(poolNames).map(([key, name]) =>
        '<span title="' + name + '">' + marker('images/battle-markers/' + key + '.webp', name)
        + '<b>' + state.pool[key] + '</b></span>').join(''));
      renderMarkup(stickyPool.lastElementChild, poolSection);
    } else stickyPool.lastElementChild.replaceChildren();
    const showHistory = edit && (!personal || state.activity?.length);
    renderSections(content, [
      goal, !edit && poolSection,
      edit && '<section class="room-dice-panel" id="room-dice"></section>',
      ownHeading, own && heroTabs, own, !edit && argoAbilities(),
      !edit && state.board && '<details class="room-jump-panel"><summary>骇物面板</summary><div data-closed-apostle></div></details>',
      !edit && '<details class="room-jump-panel"><summary>创伤牌库</summary><div data-closed-trauma></div></details>',
      showHistory && '<details class="room-battle-history"><summary>战斗记录</summary><div data-room-history></div></details>',
      overview, !edit && rollHistoryMarkup(),
      state.squad && '<p><a href="' + escape(squadLink.link('/aibp/squad', id)) + '">返回联机小队</a>'
        + (roomVoyage() ? ' <a data-room-voyage-return data-page-router-ignore="true" href="'
          + escape(window.ATO_VOYAGE.returnUrl(roomVoyage().entry)) + '">返回航行</a>' : '') + '</p>',
    ]);
    if (edit) renderDicePanel(content.querySelector('#room-dice'), '');
    renderCombatTabs(personal);
    renderPilotView();
    const history = showHistory && content.querySelector('.room-battle-history');
    if (history?.open) renderBattleHistory(history);
    if (!edit) {
      const bossPanel = content.querySelector('[data-closed-apostle]');
      if (bossPanel) renderMarkup(bossPanel, roomProjection(true));
      renderMarkup(content.querySelector('[data-closed-trauma]'), traumaToolMarkup());
    }
    renderTools();
    renderTurn();
    if (focus >= 0 && active !== document.activeElement) {
      const target = focusRoot.querySelectorAll('button,select,input')[focus];
      if (target && (!selection || target.name === selection)) target.focus({ preventScroll: true });
    }
    if (failedAction) appendRetry();
    updateStatus();
  }

  function appendRetry() {
    if (content.querySelector('[data-room-retry]')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.roomRetry = '';
    button.textContent = '重试上次操作';
    content.append(button);
  }

  function retryFailedAction() {
    if (!failedAction || writing || !credentials?.token || state.closed
        || (state.squad && state.squad.phase !== 'battle')) return;
    clearTimeout(actionRetry);
    actions.unshift(failedAction);
    failedAction = null;
    content.querySelector('[data-room-retry]')?.remove();
    void writeActions();
  }

  function send(action) {
    const turn = state.turn;
    const startsTurn = turn?.phase === 'titans' && turn.seat === null && !turn.bonusAttack
      && (['turn-take', 'turn-free', 'turn-ready', 'turn-spend', 'attack-declare'].includes(action.type)
        || action.type === 'board-move' && !action.ability && !action.forced);
    const queued = { ...action, ...(startsTurn && { turnStart: turn.finished.length }),
      ...(state.squad && { battleNumber: state.squad.battleNumber }),
      ...(action.type !== 'room-projection' && { expectedRound: state.round }) };
    actions.push(queued);
    if (Object.hasOwn(cardActionLabels, action.type)) {
      actionTimings.set(queued, {
        queuedAt: performance.now(),
        result: { at: new Date().toISOString(), operation: action.type, round: state.round, transports: [] },
      });
      updateStatus();
    }
    void writeActions();
  }

  function noteTransport(timing, transport) {
    if (!timing) return;
    const now = performance.now();
    timing.sentAt ??= now;
    const transports = timing.result.transports;
    if (transports.length < 12) transports.push(transport);
  }

  function saveActionTiming(timing, outcome, fields = {}) {
    if (!timing) return;
    const { result, queuedAt, sentAt } = timing;
    if (!timingHistory.includes(result)) {
      timingHistory.push(result);
      if (timingHistory.length > 60) timingHistory.shift();
    }
    Object.assign(result, {
      outcome, queueMs: Math.round((sentAt ?? performance.now()) - queuedAt),
      totalMs: Math.round(performance.now() - queuedAt), ...fields,
    });
    try { sessionStorage.setItem(timingKey, JSON.stringify(timingHistory)); } catch { /* Optional. */ }
  }

  async function submitAction(action, timing) {
    if (socketActions && socket?.readyState === WebSocket.OPEN) {
      const current = socket;
      try {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            socketAction = null;
            disconnectSocket?.();
            reject(new TypeError('战斗操作确认超时。'));
          }, 8000);
          socketAction = { id: action.id, socket: current, timer, resolve, reject };
          try {
            noteTransport(timing, 'websocket');
            current.send(JSON.stringify({ type: 'action', action }));
          }
          catch (error) {
            clearTimeout(timer);
            socketAction = null;
            reject(error);
          }
        });
      } catch (error) {
        if (error instanceof RejectedAction) throw error;
        // An acknowledgement may be lost after the action was saved. Retrying
        // the same operation ID through HTTP lets the server deduplicate it.
      }
    }
    noteTransport(timing, 'http');
    return request(id + '/action', action);
  }

  async function writeActions() {
    if (writing || failedAction) return;
    writing = true;
    while (actions.length && !failedAction) {
      const action = actions.shift();
      const timing = actionTimings.get(action);
      if (timing) {
        activeCardAction = action;
        updateStatus();
      }
      try {
        const result = await submitAction(action, timing);
        const confirmedAt = timing ? performance.now() : 0;
        acceptUpdate(result);
        if (action.type === 'attack-finish') switchCombatView('board');
        if (action.type === 'response-open' && state.turn?.responseWindow?.id === action.id) {
          turnWindow.open = false;
          showResponsePanel();
        }
        if (action.type === 'response-close' && responseReturn?.id === action.windowId) {
          if (responseReturn.source === 'ai') {
            turnWindow.open = true;
            turnWindow.querySelector('summary').focus({ preventScroll: true });
          } else {
            switchCombatView('dice');
            content.querySelector('[data-response-open="bp"]')?.focus({ preventScroll: true });
          }
          responseReturn = null;
        }
        if (action.type === 'board-forced-effect') roomBoard?.resolveForcedEffect(action.id);
        if (action.id === pendingAttackDeclaration) {
          pendingAttackDeclaration = null;
          if (activeAttackFor(action.seat)?.stage === 'declared') {
            openAttackDice(action.seat);
          }
          roomBoard?.render();
        }
        if (action.id === turnAiAction) {
          turnAiAction = null;
          renderTurn();
          const card = state.projection?.aiPending && state.projection.ai;
          if (card?.src && !state.turn?.aiGuide && !window.openAibpRoomAi?.(state.board?.apostle)) {
            window.ATO_BATTLE_ASSETS?.zoom('/aibp/' + card.src, card.label || '抽取的 AI', null, currentCardTokens);
          }
        }
        actionRetryDelay = 1500;
        say('');
        if (action.id === pendingFinish?.id) {
          void followFinishedBattle(action).catch(() => say('战斗已结束。请从复盘继续结算或返航。'));
        }
        if (timing) {
          const revision = result.room?.revision ?? result.roomPatch?.revision;
          saveActionTiming(timing, 'confirmed', {
            status: null, reason: null, confirmMs: Math.round(confirmedAt - timing.sentAt),
            uiMs: state.revision >= revision ? Math.round(performance.now() - confirmedAt) : null,
          });
        }
      } catch (error) {
        saveActionTiming(timing, error instanceof RejectedAction ? 'rejected' : 'retry', {
          status: error.status ?? null, reason: error instanceof RejectedAction ? error.message : 'transport',
        });
        say(error.message);
        if (action.type === 'room-projection') {
          lastProjectionSent = '';
          if (error.status === 409) await refreshRoomState();
          if (!(error instanceof RejectedAction)) {
            clearTimeout(projectionRetry);
            projectionRetry = setTimeout(syncProjection, 3000);
          }
        } else if (error instanceof RejectedAction) {
          if (action.id === pendingFinish?.id) pendingFinish = null;
          if (action.id === turnAiAction) turnAiAction = null;
          if (error.status === 409 && ['ai-request', 'ai-guide', 'ai-guide-discard', 'turn-undo', 'bp-request', 'bp-settle',
            'board-forced-effect', 'attack-declare', 'turn-take', 'turn-finish'].includes(action.type)) await refreshRoomState();
          if (action.type === 'board-forced-effect') roomBoard?.resolveForcedEffect(action.id, error.message);
          if (action.id === pendingAttackDeclaration) {
            pendingAttackDeclaration = null;
            roomBoard?.attackDeclarationFailed(error.message);
          }
          if (error.status === 401 && lostSeat()) break;
          if (!state.squad || state.squad.phase === 'battle') render();
        } else {
          failedAction = action;
          say('操作未确认，恢复连接后会自动重试。');
          appendRetry();
          clearTimeout(actionRetry);
          actionRetry = setTimeout(() => {
            if (!document.hidden && navigator.onLine) retryFailedAction();
          }, actionRetryDelay);
          actionRetryDelay = Math.min(actionRetryDelay * 2, 15000);
        }
      } finally {
        if (action.id === pendingTurnControl && failedAction?.id !== action.id) {
          pendingTurnControl = null;
          renderPersonalTurn();
          if (activeTool === 'assign') renderTools();
        }
        if (timing) {
          activeCardAction = null;
          updateStatus();
        }
        if (action.id === projectionAction) {
          projectionAction = null;
          if (lastProjectionSent) syncProjection();
        }
      }
    }
    writing = false;
  }

  async function openJoinLobby() {
    const lobby = await request(id + '/lobby', { quick: quickJoin }, invite);
    if (lobby.squad) {
      const target = new URL(squadLink.link('/aibp/squad', id, 'invite', invite));
      if (quickJoin) target.searchParams.set('quick', '1');
      location.replace(target);
      return;
    }
    squadLink?.language(lobby.language);
    const options = lobby.heroes.map((hero, index) => '<option value="' + index + '"' + (hero.taken ? ' disabled' : '') + '>'
      + escape(hero.name) + (hero.taken ? '（已认领）' : '') + '</option>').join('');
    const full = lobby.heroes.every(hero => hero.taken);
    const previews = lobby.heroes.map(hero => {
      const avatar = heroPortrait(hero);
      return '<li>' + (avatar ? '<img class="battle-room-avatar" src="../hero/assets/' + escape(avatar) + '" alt="">' : '')
        + '<strong>' + escape(hero.name) + '</strong><small> · ' + escape(hero.titan ? window.ATO_GEAR_INVENTORY.titanLabel(hero.titan) : '未分配泰坦')
        + (hero.gear?.length ? ' · ' + hero.gear.map(item => escape(item.name) + ' ×' + item.count).join('、') : '') + '</small></li>';
    }).join('');
    content.innerHTML = '<h2>' + escape(lobby.title) + '</h2><ul class="room-join-previews">' + previews + '</ul>' + (full ? '<p>该房间的英雄已全部被认领。</p>'
      : '<form data-join><label>玩家名 <input name="player" maxlength="32" required autocomplete="nickname"></label>'
      + (lobby.tableRemote ? '<input type="hidden" name="seat" value="0">'
        : '<label>英雄 <select name="seat" aria-label="英雄" required>' + options + '</select></label>')
      + '<button type="submit">' + (lobby.tableRemote ? '加入远程席位' : '加入战斗') + '</button></form>');
    say('');
  }

  toggle.addEventListener('click', () => {
    if (state) {
      root.hidden = !root.hidden;
      toggle.setAttribute('aria-expanded', String(!root.hidden));
      if (!root.hidden) root.scrollIntoView({ block: 'nearest' });
    }
  });

  content.addEventListener('input', event => {
    const input = event.target;
    if (input.matches('input[name="weaponHits"], input[name="confirmedHits"]')) updateDiceSteps(input);
    if (input.form?.matches('[data-roll]')) {
      updateDiceSteps(input);
      const seat = actor.role === 'host' ? rollSeat : actor.seat;
      saveDiceDraft(seat, rollMode, { ...readDiceDraft(seat, rollMode), ...Object.fromEntries(new FormData(input.form)) });
    }
  });

  content.addEventListener('change', event => {
    if (event.target.name === 'configuration') {
      const form = event.target.form;
      delete form.dataset.configDraftId;
      const available = battleConfig.availability(lobbyCampaign, abilityDictionary);
      const config = available.record.battleConfigurations?.find(entry => entry.id === event.target.value) || {};
      form.elements.configName.value = config.name || '战斗配置';
      for (const input of form.querySelectorAll('[name="ability"],[name="reserve"]')) {
        input.checked = (input.name === 'ability' ? config.abilities : config.reserve)?.includes(input.value) || false;
      }
      return;
    }
    if (event.target.matches('[data-condition]')) {
      void send({ id: crypto.randomUUID(), type: 'condition', seat: Number(event.target.dataset.condition), value: event.target.value });
    }
  });

  window.addEventListener('aibp-room-projection', syncProjection);
  function resumeConnection() {
    if (document.hidden || !credentials?.token || !state || state.closed) return;
    if (socket?.readyState >= WebSocket.CLOSING) disconnectSocket?.();
    clearTimeout(reconnectTimer);
    connect();
    syncProjection();
    void refreshRoomState();
    retryFailedAction();
  }
  window.addEventListener('online', resumeConnection);
  document.addEventListener('visibilitychange', resumeConnection);

  document.addEventListener('ato-battle-assets', () => {
    if (state) { roomBoard?.render(); render(); }
  });

  function openResponseFrom(event) {
    const button = event.target.closest('[data-response-open]');
    const source = button?.dataset.responseOpen;
    const context = source && dice.responseSource(state, source);
    if (!context || state.turn.responseWindow) return false;
    send({ id: crypto.randomUUID(), type: 'response-open', source, context: context.key, round: state.round });
    return true;
  }
  turnWindow.addEventListener('click', event => openStatusFrom(event) || openResponseFrom(event));

  root.addEventListener('click', handleRoomClick);
  attackGuide.addEventListener('click', handleRoomClick);
  stickyPool.addEventListener('click', handleRoomClick);
  async function handleRoomClick(event) {
    if (event.target.closest('a[href="#room-kratos-pool"]')) {
      event.preventDefault();
      stickyPool.open = true;
      stickyPool.querySelector('section')?.focus({ preventScroll: true });
      return;
    }
    if (openStatusFrom(event) || openResponseFrom(event)) return;
    const boardLink = event.target.closest('a[href="#room-movement"]');
    if (boardLink && !combatTabs.hidden) {
      event.preventDefault();
      switchCombatView('board');
      return;
    }
    const forced = event.target.closest('button[data-forced-context]');
    if (forced) {
      switchCombatView('board', false);
      const seat = forced.dataset.forcedSeat;
      roomBoard?.openForcedEffect({ trigger: forced.dataset.forcedContext,
        seat: seat === undefined ? undefined : Number(seat), range: aiRange }, forced);
      return;
    }
    const returnToVoyage = event.target.closest('[data-room-voyage-return]');
    if (returnToVoyage) {
      event.preventDefault();
      void window.ATO_VOYAGE.navigate(returnToVoyage.href);
      return;
    }
    const button = event.target.closest('button');
    if (!button || (!summary.contains(button) && !content.contains(button) && !toolsBody.contains(button) && !turnWindow.contains(button) && !attackGuide.contains(button) && !stickyPool.contains(button))) return;
    if (button.dataset.rollSeat !== undefined && actor?.role === 'host') {
      const selected = Number(button.dataset.rollSeat);
      if (state.heroes[selected] && selected !== rollSeat) {
        rollSeat = selected;
        parentRoll = '';
        render();
      }
      return;
    }
    if (button.hasAttribute('data-bp-signature')) {
      turnWindow.open = true;
      if (!state.turn.aiSignatureId) send({ id: crypto.randomUUID(), type: 'ai-guide', value: 'signature-begin',
        bpResponseId: button.dataset.bpSignature, seat: Number(button.dataset.seat), round: state.round, phase: state.turn.phase });
      return;
    }
    if (button.dataset.attackWeapon !== undefined) {
      const seat = actor.role === 'host' ? rollSeat : actor.seat;
      chooseWeapon(seat, button.dataset.attackWeapon);
      const form = content.querySelector('#room-dice form[data-roll]');
      if (form) restoreDiceDraft(form, seat);
      return;
    }
    if (button.dataset.diceDiscardAi) {
      if (!actions.some(action => action.type === 'ai-guide-discard')) {
        send({ id: crypto.randomUUID(), type: 'ai-guide-discard', card: button.dataset.diceDiscardAi });
      }
      return;
    }
    if (button.hasAttribute('data-break-die')) {
      send({ id:crypto.randomUUID(), type:'convert', seat:Number(button.dataset.seat), roll:button.dataset.roll,
        symbol:'potential', die:button.dataset.breakDie, useBreak:true, expectedBreakUsed:Number(button.dataset.used) });
      return;
    }
    if (button.dataset.attackFocus) {
      const seat = Number(button.dataset.seat);
      if (!activeAttackFor(seat)) return;
      openAttackDice(seat);
      const panel = content.querySelector('#room-dice');
      const selectors = { dice: 'form[data-roll] input[type="number"]', bp: '.room-power-card', progress: '.room-attack-progress' };
      const target = panel.querySelector(selectors[button.dataset.attackFocus]);
      target?.scrollIntoView({ block: 'center' });
      target?.focus({ preventScroll: true });
      return;
    }
    if (button.hasAttribute('data-weapon-move')) {
      const field = button.parentElement.querySelector('[data-weapon-landing]');
      if (!field?.value) { field?.focus(); return; }
      const cell = value => { const [column,row] = value.split(',').map(Number); return {column,row}; };
      const seat = Number(button.dataset.seat);
      send({ id:crypto.randomUUID(), type:'attack-weapon-move', seat, roll:button.dataset.roll, point:cell(field.value),
        from:cell(button.dataset.origin), ...bonusContext(seat) });
      return;
    }
    if (button.dataset.titanAttack) {
      const seat = Number(button.dataset.seat);
      const type = button.dataset.titanAttack;
      const attack = activeAttackFor(seat);
      if (!attack || actions.some(action => action.type === type)) return;
      const hitField = type === 'attack-check' && button.dataset.value === 'hit'
        && button.closest('.room-attack-progress').querySelector('[name="confirmedHits"]');
      if (hitField && !hitField.reportValidity()) return;
      send({ id: crypto.randomUUID(), type, seat, value: button.dataset.value, roll: attack.roll,
        ...(hitField && { hits: hitField.valueAsNumber }), ...bonusContext(seat) });
      return;
    }
    if (button.dataset.kratosThreshold !== undefined) {
      const seat = Number(button.dataset.seat);
      const attack = activeAttackFor(seat);
      if (button.disabled || attack?.stage !== 'second') return;
      const cell = value => {
        if (!value) return null;
        const [column, row] = value.split(',').map(Number);
        return { column, row };
      };
      send({ id: crypto.randomUUID(), type: 'attack-kratos',
        ...(button.dataset.landing !== undefined && { point:cell(button.dataset.landing), from:cell(button.dataset.origin) }), seat, roll: attack.roll,
        threshold: Number(button.dataset.kratosThreshold), option: Number(button.dataset.kratosOption),
        table: button.dataset.kratosTable, ...bonusContext(seat) });
      return;
    }
    if (button.dataset.statusCard) {
      changeStatusCard(Number(button.dataset.seat), button.dataset.statusKey, button.dataset.statusCard);
      return;
    }
    if (button.hasAttribute('data-fill-weapon-power')) {
      fillWeaponPower(button);
      return;
    }
    if (button.dataset.exportLoadout !== undefined) {
      if (actor?.role === 'host' || actor?.role === 'player') await exportBattleLoadout(Number(button.dataset.exportLoadout));
      return;
    }
    if (button.dataset.equipmentSeat !== undefined) {
      equipmentSeat = Number(button.dataset.equipmentSeat);
      render();
      return;
    }
    if (button.dataset.bpRequest !== undefined) {
      if (button.disabled || !state || state.closed) return;
      const seat = Number(button.dataset.bpRequest);
      send({ id: crypto.randomUUID(), type: 'bp-request', seat, round: state.round, ...bonusContext(seat) });
      return;
    }
    if (button.dataset.bpSettle !== undefined) {
      if (actions.some(action => action.type === 'bp-settle')) return;
      const seat = Number(button.dataset.seat);
      send({ id: crypto.randomUUID(), type: 'bp-settle', seat, ...bonusContext(seat),
        round: state.round, roll: button.dataset.rollId, value: Number(button.dataset.bpSettle), card: state.projection?.bp?.src });
      return;
    }
    if (button.hasAttribute('data-save-config')) {
      void saveConfig(button.form);
      return;
    }
    const { roomCopy, action, key, seat, delta, armCard, slot, value,
      rollMode: mode, rollFollowup, rollId, dieId, symbol } = button.dataset;
    if (button.dataset.traumaDialog) {
      openTraumaDialog(button.dataset.traumaDialog, Number(seat), button.dataset.defenseRoll);
      return;
    }
    if (button.dataset.diceStep) {
      const input = button.parentElement.querySelector('input[type="number"]');
      input.value = Math.max(Number(input.min), Math.min(Number(input.max), (Number(input.value) || 0) + Number(delta)));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (mode || rollFollowup) {
      rollMode = mode || rollFollowup;
      parentRoll = rollFollowup ? rollId : '';
      const source = rollFollowup && state.rolls.find(roll => roll.id === rollId);
      const defense = rollMode === 'defense' && source;
      if (rollFollowup) rollSeat = Number(seat);
      if (defense && source.defenseCount) saveDiceDraft(rollSeat, 'defense', { red: source.defenseCount });
      if (rollFollowup) closeTools();
      render();
      const form = content.querySelector('form[data-roll]');
      if (defense && form) restoreDiceDraft(form, rollSeat);
      form?.querySelector('input')?.focus();
      return;
    }
    if (action === 'roll-wounds') {
      send({ id: crypto.randomUUID(), type: action, roll: rollId, seat: Number(seat), value: Number(value) });
      return;
    }
    if (button.hasAttribute('data-select-die')) {
      const choice = selectedDice.get(rollId) || new Set();
      if (choice.has(dieId)) choice.delete(dieId);
      else choice.add(dieId);
      selectedDice.set(rollId, choice);
      render();
      return;
    }
    if (action === 'roll-reaction') {
      send({ id: crypto.randomUUID(), type: action, roll: rollId, value: value === 'clear' ? null : value });
      return;
    }
    if (action === 'supplement-power') {
      button.disabled = true;
      send({ id: crypto.randomUUID(), type: action, seat: Number(seat), roll: rollId, kind: button.dataset.kind });
      return;
    }
    if (action === 'reroll' || action === 'convert') {
      const selection = [...(selectedDice.get(rollId) || [])];
      if (action === 'reroll') selectedDice.delete(rollId);
      else selectedDice.get(rollId)?.delete(dieId);
      send({ id: crypto.randomUUID(), type: action, seat: Number(seat), roll: rollId,
        ...(action === 'reroll' ? { ids: selection } : { die: dieId, symbol }) });
      render();
      return;
    }
    if (button.hasAttribute('data-room-art')) {
      const image = button.querySelector('img');
      const { panel, signature } = state.projection || {};
      const related = signature && button.dataset.roomArt === '/aibp/' + panel
        ? { src: '/aibp/' + signature, label: '招牌技' } : null;
      window.ATO_BATTLE_ASSETS?.zoom(button.dataset.roomArt, image.alt, related, currentCardTokens);
    } else if (roomCopy) {
      const url = roomLink(roomCopy, credentials.keys[roomCopy]);
      try {
        await navigator.clipboard.writeText(url);
        say('邀请链接已复制');
      } catch {
        window.prompt('复制玩家邀请链接', url);
      }
    } else if ('roomRetry' in button.dataset && failedAction) {
      retryFailedAction();
    } else if (armCard) {
      armedCard = armedCard === armCard ? '' : armCard;
      render();
    } else if (action === 'gear-ready-all') {
      send({ id: crypto.randomUUID(), type: action, seat: Number(seat) });
    } else if (['gear-card', 'mnemos-card', 'pattern-card'].includes(action)) {
      if (value === 'discarded') armedCard = '';
      void send({ id: crypto.randomUUID(), type: action, key, seat: Number(seat), slot: Number(slot), value });
      render();
    } else if (action === 'trauma-resolve') {
      const drawn = state.trauma?.drawn.find(item => item.id === button.dataset.draw);
      const confirmDeath = value === 'grant' && confirmStatusDeath(Number(seat), drawn?.card.statusGrant);
      if (confirmDeath !== null) send({ id: crypto.randomUUID(), type: action, seat: Number(seat),
        draw: button.dataset.draw, operation: value, confirmDeath });
    } else if (action === 'public-lobby') {
      send({ id: crypto.randomUUID(), type: action, value: value === 'true' });
    } else if (action === 'assign-turn') {
      if (canAssignTurn(Number(seat))) queueTurnControl('turn-take', Number(seat));
    } else if (action === 'turn-finish') {
      send({ id: crypto.randomUUID(), type: action, seat: Number(seat), round: state.round, phase: state.turn?.phase });
    } else if (action === 'pool-clear') {
      send({ id: crypto.randomUUID(), type: action });
    } else if (action) {
      if (action === 'end' && state.squad) return finishSquadBattle();
      if (action === 'end') {
        const statuses = battleEndStatusNames();
        const reminder = statuses.length ? '\n请先按牌面结算战斗结束效果：\n' + statuses.join('\n') : '';
        if (!window.confirm('确认结束本场战斗？结束后，房间将转为只读。' + reminder)) return;
      }
      void send({ id: crypto.randomUUID(), type: action, key, seat: Number(seat), delta: Number(delta) });
    }
  }

  content.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    const fields = new FormData(form);
    if (form.matches('[data-roll]')) {
      const seat = actor.role === 'host' ? rollSeat : actor.seat;
      if (!canSubmitRoll(seat)) return;
      saveDiceDraft(seat, rollMode, { ...readDiceDraft(seat, rollMode), ...Object.fromEntries(fields) });
      const counts = Object.fromEntries(dice.modes[rollMode].kinds.map(kind => [kind, Number(fields.get(kind))]));
      const weapon = rollMode === 'attack' && fields.get('weapon');
      const linked = rollMode === 'power' ? powerRollParent(seat)?.id : parentRoll;
      send({ id: crypto.randomUUID(), type: 'roll', mode: rollMode, seat, counts,
        ...(['attack', 'power'].includes(rollMode) && bonusContext(seat)),
        ...(canRevealBpWithPower(seat) && { revealBp: true, round: state.round }),
        ...(weapon && { weapon }), ...(linked && { parentRoll: linked }) });
      parentRoll = '';

      return;
    }
    if (pending) return;
    pending = true;
    form.querySelector('button[type=submit]').disabled = true;
    try {
      if (form.matches('[data-join]')) {
        const token = credentials?.token || crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
        credentials = { token };
        storageSet(tokenKey(id), JSON.stringify(credentials));
        const data = await request(id + '/join', { seat: Number(fields.get('seat')), player: fields.get('player'), playerKey: token, quick: quickJoin }, invite);
        history.replaceState(null, '', roomLink());
        accept(data);
      }
      say('');
      connect();
    } catch (error) {
      say(error.message);
    } finally {
      form.querySelector('button[type=submit]').disabled = false;
      pending = false;
    }
  });

  function squadEvolutionEditor(section, submit, initialCampaign, cycle) {
    const stages = section.querySelector('[data-evolution-stages]');
    const status = section.querySelector('[data-evolution-status]');
    const profile = battleConfig.profileId(initialCampaign);
    const accountId = initialCampaign?.accountId;
    const evolution = window.ATO_ENEMY_EVOLUTION;
    let campaign = initialCampaign;
    let track;
    let busy = false;

    function recordOf(source) {
      const section = source?.sections?.record;
      const profiles = section?.users || section?.accounts;
      return profiles ? profiles[profile] : section;
    }

    function render() {
      section.hidden = !track || !accountId || !recordOf(campaign);
      if (section.hidden) return;
      const marks = evolution.stageMarks(recordOf(campaign), track)
        .filter(mark => mark.label && !mark.marker);
      stages.innerHTML = marks.map((mark, index) => '<button type="button" data-evolution-key="' + escape(mark.key)
        + '" aria-label="第 ' + (index + 1) + ' 格 · ' + escape(mark.label) + (mark.shared ? ' · 共用' : '')
        + '" aria-pressed="' + mark.active + '"' + (busy ? ' disabled' : '') + '>'
        + escape(mark.label) + (mark.shared ? ' <small>共用</small>' : '') + '</button>').join('');
    }

    stages.addEventListener('click', async event => {
      const button = event.target.closest('button[data-evolution-key]');
      if (!button || busy || submit.disabled) return;
      const trackToSave = track;
      const key = button.dataset.evolutionKey;
      const active = button.getAttribute('aria-pressed') === 'true';
      busy = true;
      for (const choice of stages.querySelectorAll('button')) choice.disabled = true;
      status.textContent = '正在保存记录表…';
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const response = await fetch(campaignUrl, { cache: 'no-store' });
          if (!response.ok) throw new Error('无法读取记录表，请重新登录后重试。');
          const latest = await response.json();
          if (latest.user?.id !== accountId || battleConfig.profileId(latest.campaign) !== profile) {
            throw new Error('账号或存档已切换，请重新打开备战。');
          }
          const record = recordOf(latest.campaign);
          if (!record) throw new Error('当前存档没有阿尔戈号记录表。');
          const current = evolution.stageMarks(record, trackToSave).find(mark => mark.key === key);
          if (current.active === active) {
            const state = { ...record, enemies: { ...record.enemies, [key]: !active } };
            const saved = await fetch(campaignUrl, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ section: 'record', userId: profile, state,
                expectedRevision: latest.campaign.sectionRevisions.record, expectedAccountId: accountId }),
            });
            if (saved.status === 409) continue;
            if (!saved.ok) throw new Error((await saved.json().catch(() => null))?.error || '保存记录表失败。');
            const recordSection = latest.campaign.sections.record;
            const profiles = recordSection.users || recordSection.accounts;
            if (profiles) profiles[profile] = state;
            else latest.campaign.sections.record = state;
            if (typeof BroadcastChannel === 'function') {
              const channel = new BroadcastChannel('ato-record-sync-v1');
              channel.postMessage({ section: 'record' });
              channel.close();
            }
          }
          campaign = latest.campaign;
          await window.refreshAibpRecordLevels?.();
          status.textContent = '已保存到阿尔戈号记录表。';
          return;
        }
        throw new Error('记录表正在其他页面修改，请重试。');
      } catch (error) {
        status.textContent = error.message;
      } finally {
        busy = false;
        render();
        stages.querySelectorAll('button').forEach(choice => {
          if (choice.dataset.evolutionKey === key && section.open) choice.focus({ preventScroll: true });
        });
      }
    });

    return {
      setApostle(apostle) {
        const next = window.getAibpRecordEvolutionTrack?.(apostle, cycle);
        if (next === track) return;
        track = next;
        section.open = false;
        status.textContent = '';
        render();
      },
      isSaving: () => busy,
    };
  }

  async function prepareSquadBattle() {
    const credential = squadLink.read(squadId);
    const back = squadLink.link('/aibp/squad', squadId);
    function openBattle(board) {
      const url = new URL(location.href);
      url.searchParams.delete('squad');
      url.searchParams.set('battle', squadId);
      url.searchParams.set('apostle', board.apostle);
      url.hash = '';
      location.assign(url);
    }
    root.hidden = false;
    say('正在读取备战资料…');
    toggle.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    try {
      const data = await squadLink.request(squadId, 'state', credential?.token);
      if (data.actor.role !== 'host' || data.room.closed) throw new Error('请先由房主开启备战。');
      if (data.room.squad?.phase === 'battle' && data.room.board) {
        say('战斗已开启，正在打开战斗室…');
        return openBattle(data.room.board);
      }
      if (data.room.squad?.phase !== 'prep') throw new Error('请先由房主开启备战。');
      const battleNumber = data.room.squad.battleNumber;
      window.prepareAibpSquadDeck?.(squadId, battleNumber + 1);
      squadLink.language(data.room.squad.language);
      const levelsReady = window.refreshAibpRecordLevels?.();
      let available;
      try {
        const [campaignResponse, dictionary] = await Promise.all([
          fetch(campaignUrl, { cache: 'no-store', signal: AbortSignal.timeout(8000) }),
          fetch('../technology/tech_card_dictionary.min.json', { signal: AbortSignal.timeout(8000) }),
          squadLink.home({ id: squadId, credentials: credential }),
        ]);
        if (campaignResponse.ok) {
          const campaign = await campaignResponse.json();
          lobbyCampaign = { ...campaign.campaign, accountId: campaign.user?.id };
          if (dictionary.ok) {
            abilityDictionary = await dictionary.json();
            available = battleConfig.availability(lobbyCampaign, abilityDictionary);
          }
        }
      } catch { /* An invited host still has the squad's saved configuration. */ }
      await levelsReady;
      say('');
      root.classList.add('room-squad-preparation');
      content.innerHTML = '<header class="room-prep-heading"><h2>战斗备战</h2><span>'
        + escape(data.room.title) + '</span></header>'
        + '<div class="room-prep-boss"><strong data-prep-apostle aria-live="polite"></strong>'
        + '<label data-prep-level>本场等级</label></div>'
        + '<details class="room-prep-record" hidden><summary>阿尔戈号记录表 · 骇物进化轨</summary>'
        + '<p>按剧情点亮或取消标记。共用格同时计入对应骇物，改动即时存档。</p>'
        + '<div data-evolution-stages role="group" aria-label="进化轨标记"></div><p data-evolution-status role="status"></p></details>'
        + '<div data-prep-ready aria-live="polite"></div><form data-prepare-battle>'
        + '<label class="room-prep-goal">战斗目标<textarea name="goal" maxlength="1200" rows="3" placeholder="按故事书填写胜利条件、回合上限等"></textarea></label>'
        + (available ? configFields(available) : '')
        + '<fieldset class="room-prep-checklist"><legend>开战核对</legend>'
        + '<p>确认队员的泰坦、装备及旧忆，三曲盘沿用剧情数值。创伤牌库沿用<a href="/aibp/trauma" target="_blank" rel="noopener">存档配置</a>。</p>'
        + '<p>开战前核对牌堆、地形、站位和本场特殊设置。</p>'
        + (data.room.squad.cycle === 'c1' ? '<label><input type="checkbox" name="tutorial"> 教程战</label>' : '')
        + '</fieldset><div class="room-prep-actions"><button type="submit">确认设置并开战</button> <a href="' + escape(back)
        + '">返回小队</a></div><p data-prep-status role="status" aria-live="polite"></p></form>';
      const form = content.querySelector('[data-prepare-battle]');
      const levelSelect = document.getElementById('apostleLevelSelect');
      if (levelSelect) {
        levelSelect.setAttribute('aria-label', '本场骇物等级');
        content.querySelector('[data-prep-level]').append(levelSelect);
      }
      const editor = squadEvolutionEditor(content.querySelector('.room-prep-record'), form.querySelector('[type="submit"]'),
        lobbyCampaign, data.room.squad.cycle);
      let selectedBoss = data.room.squad.prepBoss || '';
      let pendingBoss = Promise.resolve();
      const syncBoss = boss => {
        if (!boss || boss === selectedBoss) return pendingBoss;
        selectedBoss = boss;
        pendingBoss = pendingBoss.catch(() => {}).then(() => squadLink.request(squadId, 'action', credential.token, {
          id: crypto.randomUUID(), type: 'squad-prep-boss', battleNumber, boss,
        })).catch(error => {
          if (selectedBoss === boss) selectedBoss = '';
          form.querySelector('[data-prep-status]').textContent = error.message;
          throw error;
        });
        return pendingBoss;
      };
      const showBoss = () => {
        const selected = window.getAibpRoomProjection?.();
        const label = content.querySelector('[data-prep-apostle]');
        if (label) label.textContent = selected
          ? [selected.title, selected.level].filter(Boolean).join(' · ') : '请在 AIBP 选择骇物';
        editor.setApostle(selected?.apostle);
        void syncBoss(selected?.apostle).catch(() => {});
      };
      showBoss();
      const ready = content.querySelector('[data-prep-ready]');
      function showReady(room) {
        if (room.squad?.phase !== 'prep') return;
        const joined = room.heroes.flatMap((hero, seat) => hero.player
          ? [escape(hero.name) + ' · ' + (room.squad.ready?.[seat] ? '已准备' : '待确认')] : []);
        const markup = joined.length ? '<h3>参战席位</h3><ul>' + joined.map(label => '<li>' + label + '</li>').join('') + '</ul>' : '';
        if (ready.innerHTML !== markup) ready.innerHTML = markup;
      }
      showReady(data.room);
      let stopReady;
      const connectReady = () => { stopReady?.(); stopReady = squadLink.connect(squadId, credential.token, update => showReady(update.room), () => {}); };
      connectReady();
      window.addEventListener('pagehide', () => stopReady?.());
      window.addEventListener('pageshow', event => { if (event.persisted) connectReady(); });
      window.addEventListener('aibp-room-projection', showBoss);
      const submitStatus = form.querySelector('[data-prep-status]');
      form.addEventListener('invalid', event => {
        submitStatus.textContent = event.target.validationMessage;
      }, true);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        event.stopPropagation();
        const button = form.querySelector('[type="submit"]');
        if (button.disabled) return;
        if (editor.isSaving()) {
          submitStatus.textContent = '记录表正在保存，请稍后开战。';
          return;
        }
        button.disabled = true;
        submitStatus.textContent = '正在核对骇物等级和牌堆…';
        let submitted = false;
        try {
          await Promise.all([window.refreshAibpRecordLevels?.(), window.AibpCardBacks?.ready().catch(() => {})]);
          const voyage = window.ATO_VOYAGE?.current();
          if (voyage?.battle && voyage.battle !== 'online-' + squadId + '-' + (battleNumber + 1)) throw new Error('本次遭遇已关联另一场战斗。');
          const startEscalation = await window.getAibpTimelineEscalation?.(voyage) || 0;
          const board = window.getAibpBoardSetup?.();
          if (!board) throw new Error('请先选择骇物。');
          await syncBoss(board.apostle);
          submitStatus.textContent = '正在开启战斗，等待服务器确认…';
          const deck = window.getAibpRoomBattleDeck?.(startEscalation);
          submitted = true;
          const result = await squadLink.request(squadId, 'action', credential.token, {
            id: crypto.randomUUID(), type: 'squad-start', battleNumber,
            ...(voyage?.encounter && { voyage: voyage.id }),
            board, goal: form.elements.goal.value, projection: window.getAibpRoomProjection?.(), deck, tutorial: form.elements.tutorial?.checked === true,
            ...(available && { battleConfig: readConfig(form) }),
          }, { timeout: 25000 });
          submitStatus.textContent = '战斗已开启，正在打开战斗室…';
          openBattle(result.room.board);
        } catch (error) {
          if (submitted && (!error.status || error.status === 409 || error.status >= 500)) {
            submitStatus.textContent = '正在确认战斗是否已开启…';
            const current = await squadLink.request(squadId, 'state', credential.token, undefined, { timeout: 6000 }).catch(() => null);
            if (!current?.room.closed && current?.room.squad?.phase === 'battle' && current.room.board
                && current.room.squad.battleNumber === battleNumber + 1) {
              submitStatus.textContent = '战斗已开启，正在打开战斗室…';
              return openBattle(current.room.board);
            }
          }
          submitStatus.textContent = error.status || !submitted ? error.message : '连接中断或超时，暂时无法确认是否已开战，请重试。';
          button.disabled = false;
        }
      });
      toggle.addEventListener('click', event => {
        event.stopImmediatePropagation();
        root.hidden = !root.hidden;
        if (!root.hidden) root.scrollIntoView({ block: 'nearest' });
      }, true);
    } catch (error) {
      say(error.message);
      content.innerHTML = '<a href="' + escape(back) + '">返回小队</a>';
    }
  }

  async function start() {
    if (params.has('theatreBattle') || location.protocol === 'file:') return;
    if (!isLink && squadLink?.validId(squadId)) return prepareSquadBattle();
    if (!isLink) {
      try {
        const response = await fetch(new URL('../api/health', location.href), { cache: 'no-store', signal: AbortSignal.timeout(8000) });
        if (response.ok && (await response.json()).backend === 'cloudflare') {
        toggle.hidden = false;
        document.getElementById('cloudBattleProjection').hidden = false;
      }
      } catch { /* Battle rooms require the Cloudflare build. */ }
      return;
    }
    root.hidden = false;
    toggle.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    credentials = viewKey ? { token: viewKey } : saved(id);
    try {
      if (credentials?.token) {
        try {
          const data = await request(id + '/state');
          accept(data);
          connect();
          return;
        } catch (error) {
          if (!invite && !quickJoin) throw error;
        }
      }
      if (invite || quickJoin) await openJoinLobby();
      else throw new Error('请使用房主发给你的邀请或投屏链接。');
    } catch (error) {
      say(error.message);
    }
  }

  void start();
})();
