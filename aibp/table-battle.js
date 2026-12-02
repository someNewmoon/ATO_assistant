(() => {
  const route = new URL(location.href);
  if (['battle', 'squad', 'theatreBattle'].some(key => route.searchParams.has(key))) {
    document.getElementById('newCampaignButton').hidden = true;
    return;
  }

  const squadLink = window.ATO_SQUAD_LINK;
  const deck = window.AIBP_TABLE_DECK;
  const voyage = window.ATO_VOYAGE;
  const start = document.getElementById('newCampaignButton');
  const onlineButton = document.getElementById('battleRoomToggle');
  const resume = document.getElementById('continueCampaignBattle');
  const entryStatus = document.getElementById('campaignBattleStatus');
  const bar = document.getElementById('tableBattleBar');
  const prep = document.getElementById('tableBattlePrep');
  const recap = document.getElementById('tableBattleRecap');
  const cards = document.getElementById('tableBattleCards');
  const panel = document.getElementById('viewer');
  const status = bar.querySelector('[data-table-status]');
  const controls = Object.fromEntries([...bar.querySelectorAll('[data-table-action]')]
    .map(button => [button.dataset.tableAction, button]));
  let context, battle, busy = false;
  const attackers = [...document.querySelectorAll('#tableBpAttacker, #tableZoomBpAttacker')];
  const attackHistory = document.getElementById('tableBpHistory');
  let heroes = [];
  let historyMarkup = '';

  const remotePanel = document.getElementById('tableRemoteSeat');
  const remoteForm = remotePanel.querySelector('[data-remote-create]');
  const remoteStatus = remotePanel.querySelector('[data-remote-status]');
  const remoteManage = remotePanel.querySelector('[data-remote-manage]');
  const remoteLink = remotePanel.querySelector('[data-remote-link]');
  const remoteReadout = remotePanel.querySelector('[data-remote-readout]');
  const remoteZoomReadout = document.getElementById('tableRemoteZoomReadout');
  remoteZoomReadout.addEventListener('click', event => event.stopPropagation());
  let remoteSocket, remoteRoom, remoteProjection, remoteRetry;
  let remoteClosing = false, remoteSending = false;

  function storeRemote(remote) {
    const current = saved(context.key);
    if (current?.id !== battle?.id) return false;
    const next = { ...current, remote };
    store(next);
    battle = next;
    return true;
  }

  function renderRemoteReadout(room) {
    const hero = room.heroes[0];
    const { escape } = window.ATO_HERO_CATALOG;
    const dice = window.ATO_ROOM_DICE;
    const roll = room.rolls.find(item => item.id === room.lastBattleRollId) || room.rolls[0];
    const condition = { standing: '站立', down: '倒地', rising: '起身', dead: '死亡' }[hero.condition];
    const trauma = (room.trauma?.drawn || []).map(item => item.card.name);
    const stats = Object.entries({ rage: '怒气', fate: '命运', danger: '凶险' }).map(([key, label]) =>
      '<span>' + label + ' <b>' + hero.stats[key] + '</b></span>').join('');
    const results = roll ? '<strong>' + escape(dice.modes[roll.mode]?.name || '掷骰') + '</strong><ul>'
      + roll.dice.map(die => {
        const face = dice.remainingFace(die);
        return '<li>' + escape(dice.names[die.kind]) + ' <b>' + escape(face ? dice.faceLabel(face) : die.value) + '</b>'
          + (die.rerolled ? ' <small>已重掷</small>' : '') + '</li>';
      }).join('') + '</ul><p>' + escape(dice.rollSummary(roll)) + '</p>' : '<p>等待远程队员掷骰</p>';
    const markup = '<div class="table-remote-hero"><strong>' + escape(hero.name) + '</strong><span>'
      + escape(condition) + ' · ' + escape(hero.player || '等待加入') + '</span><div>' + stats + '</div>'
      + (trauma.length ? '<p>创伤 · ' + escape(trauma.join('、')) + '</p>' : '') + '</div>'
      + '<section class="table-remote-roll" aria-label="远程队员最新骰果">' + results + '</section>';
    if (remoteReadout.dataset.markup !== markup) {
      remoteReadout.dataset.markup = markup;
      remoteReadout.innerHTML = markup;
      remoteZoomReadout.innerHTML = markup;
    }
    remoteZoomReadout.hidden = battle.stage !== 'play';
  }

  async function shareRemoteProjection() {
    const remote = battle?.remote;
    if (!remote || battle.stage !== 'play' || remoteSending || remoteClosing) return;
    const projection = window.getAibpRoomProjection?.();
    if (!projection || projection.apostle !== battle.boss) return;
    const key = JSON.stringify(projection);
    if (remoteProjection === key) return;
    remoteSending = true;
    try {
      await squadLink.request(remote.id, 'action', remote.token, {
        id: crypto.randomUUID(), type: 'room-projection', projection,
      });
      if (battle?.remote?.id !== remote.id) return;
      remoteProjection = key;
      if (remoteStatus.dataset.projectionError) {
        delete remoteStatus.dataset.projectionError;
        remoteStatus.textContent = '牌面已同步';
      }
    } catch {
      if (battle?.remote?.id !== remote.id) return;
      remoteStatus.dataset.projectionError = 'true';
      remoteStatus.textContent = '牌面暂未同步，正在重试…';
      clearTimeout(remoteRetry);
      remoteRetry = setTimeout(shareRemoteProjection, 2500);
      return;
    } finally {
      remoteSending = false;
    }
    void shareRemoteProjection();
  }

  function syncRemoteSeat() {
    const remote = battle.remote;
    remotePanel.hidden = battle.stage !== 'play' || (!heroes.length && !remote);
    remoteZoomReadout.hidden = remotePanel.hidden || !remote || !remoteZoomReadout.childElementCount;
    remoteForm.hidden = Boolean(remote);
    remoteManage.hidden = !remote;
    if (!remote) {
      remoteSocket?.();
      remoteSocket = remoteRoom = remoteProjection = null;
      clearTimeout(remoteRetry);
      remoteReadout.replaceChildren();
      remoteZoomReadout.replaceChildren();
      delete remoteReadout.dataset.markup;
      delete remoteStatus.dataset.projectionError;
      return;
    }
    if (battle.stage === 'settled') {
      void closeRemoteSeat();
      return;
    }
    remoteLink.value = squadLink.link('/aibp/room', remote.id, 'invite', remote.invite, true);
    if (!remoteSocket || remoteRoom !== remote.id) {
      remoteSocket?.();
      remoteRoom = remote.id;
      remoteProjection = null;
      remoteStatus.textContent = '正在连接远程席位…';
      remoteSocket = squadLink.connect(remote.id, remote.token, ({ room }) => {
        if (battle?.remote?.id !== remote.id) return;
        if (room.closed) {
          if (storeRemote(null)) syncRemoteSeat();
          return;
        }
        renderRemoteReadout(room);
      }, message => {
        if (!remoteStatus.dataset.projectionError) remoteStatus.textContent = message || '实时同步';
        if (!message) void shareRemoteProjection();
      });
    }
    void shareRemoteProjection();
  }

  async function closeRemoteSeat() {
    const remote = battle?.remote;
    if (!remote || remoteClosing) return;
    remoteClosing = true;
    try {
      await squadLink.request(remote.id, 'action', remote.token, {
        id: crypto.randomUUID(), type: 'end',
      });
      if (battle.remote?.id === remote.id && storeRemote(null)) syncRemoteSeat();
      remoteStatus.textContent = '远程席位已关闭';
    } catch (error) {
      const room = (await squadLink.request(remote.id, 'state', remote.token).catch(() => null))?.room;
      if (room?.closed && battle.remote?.id === remote.id && storeRemote(null)) syncRemoteSeat();
      else {
        remoteStatus.textContent = error.message;
        status.textContent = '远程席位尚未确认关闭，恢复连接后会重试。';
        if (battle.stage === 'settled') remoteRetry = setTimeout(closeRemoteSeat, 4000);
      }
    } finally {
      remoteClosing = false;
    }
  }

  remoteForm.addEventListener('submit', event => {
    event.preventDefault();
    void run(async () => {
      if (!battle || battle.stage !== 'play' || battle.remote || !context.accountId) return;
      const projection = window.getAibpRoomProjection?.();
      const heroId = remoteForm.elements.hero.value;
      if (!projection || !heroes.some(hero => hero.id === heroId)) throw Error('请选择本场的远程英雄。');
      const create = async () => {
        const current = saved(context.key);
        if (current?.id !== battle.id || current.stage !== 'play' || current.remote) throw Error('桌战状态已更新，请刷新。');
        const response = await fetch('../api/battle-room/create', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tableRemote: true, title: '实体桌战 · ' + battle.label, profileId: context.profileId,
            heroIds: [heroId], projection }), signal: AbortSignal.timeout(12000) });
        const data = await response.json();
        if (!response.ok || !data.ok) throw Error(data.error || '无法开启远程席位。');
        storeRemote({ id: data.room.id, token: data.keys.host, invite: data.keys.invite });
        syncRemoteSeat();
      };
      if (navigator.locks) await navigator.locks.request(context.key, create);
      else await create();
    });
  });
  remotePanel.querySelector('[data-remote-copy]').addEventListener('click', async () => {
    remoteLink.select();
    try {
      await navigator.clipboard.writeText(remoteLink.value);
      remoteStatus.textContent = '邀请已复制';
    } catch { remoteStatus.textContent = '请复制已选中的邀请链接'; }
  });
  remotePanel.querySelector('[data-remote-close]').addEventListener('click', () => {
    if (window.confirm('关闭远程席位？队员将无法再掷骰或修改状态。')) void closeRemoteSeat();
  });
  window.addEventListener('aibp-room-projection', shareRemoteProjection);

  async function loadAttackers() {
    if (!context.accountId) return [];
    try {
      const response = await fetch('../api/campaign-state.php?section=heroes', {
        cache: 'no-store', signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) return [];
      const data = await response.json();
      if (!data.ok || data.user?.id !== context.accountId) return [];
      const catalog = window.ATO_HERO_CATALOG;
      return catalog.activeHeroes({ sections: { heroes: data.state } }, context.profileId)
        .map(hero => ({ id: hero.id, name: catalog.heroDisplayName(hero), portrait: catalog.heroPortrait(hero) }));
    } catch {
      return [];
    }
  }

  function renderBpAttacker(bp) {
    for (const picker of attackers) {
      picker.hidden = !bp?.pending || !heroes.length;
      if (picker.hidden) continue;
      if (!picker.childElementCount) {
        const label = document.createElement('strong');
        label.className = 'table-bp-selection';
        label.setAttribute('role', 'status');
        const group = document.createElement('div');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', '本次攻击者');
        for (const hero of heroes) {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.tableAttacker = hero.id;
          if (hero.portrait) {
            const image = document.createElement('img');
            image.src = '../hero/assets/' + hero.portrait;
            image.alt = '';
            button.append(image);
          }
          button.append(hero.name);
          button.addEventListener('click', () => deck.setBpAttacker(hero));
          group.append(button);
        }
        picker.append(label, group);
      }
      const selection = bp.tableAttacker ? '已选：' + bp.tableAttacker.name : '选择本次攻击者';
      const label = picker.querySelector('.table-bp-selection');
      if (label.textContent !== selection) label.textContent = selection;
      for (const button of picker.querySelectorAll('[data-table-attacker]')) {
        button.setAttribute('aria-pressed', String(button.dataset.tableAttacker === bp.tableAttacker?.id));
      }
    }
    const history = bp?.tableAttackHistory || [];
    attackHistory.hidden = history.length === 0;
    const markup = JSON.stringify(history);
    if (markup === historyMarkup) return;
    historyMarkup = markup;
    const rows = history.slice().reverse().map(({ hero, card, result }) => {
      const row = document.createElement('li');
      row.append(hero + ' · ' + card + ' · ');
      if (result === '暴击' || result === 'VP暴击') {
        const badge = document.createElement('strong');
        badge.className = 'table-critical-badge';
        badge.textContent = result;
        row.append(badge);
      } else {
        row.append(result);
      }
      return row;
    });
    attackHistory.querySelector('ol').replaceChildren(...rows);
  }


  function activeVoyage() {
    return voyage?.read(battle?.voyage) || voyage?.current();
  }

  const returnToVoyage = document.createElement('a');
  returnToVoyage.textContent = '返回航行';
  returnToVoyage.hidden = true;
  returnToVoyage.dataset.pageRouterIgnore = 'true';
  returnToVoyage.addEventListener('click', event => {
    event.preventDefault();
    void voyage.navigate(returnToVoyage.href);
  });
  controls.finish.after(returnToVoyage);

  const returnToStory = document.createElement('a');
  returnToStory.textContent = '返回战后剧情';
  returnToStory.hidden = true;
  controls.finish.after(returnToStory);

  async function readContext() {
    const [response, home] = await Promise.all([
      fetch('../api/campaign-state.php?section=dashboard', { cache: 'no-store', signal: AbortSignal.timeout(8000) }),
      squadLink.home().catch(error => {
        if ([401, 404, 501].includes(error.status)) return null;
        throw error;
      })
    ]);
    if (!response.ok && ![401, 404].includes(response.status)) throw Error('暂时无法读取当前战役存档，请重试。');
    const data = response.ok ? await response.json() : null;
    if (response.ok && !data?.ok) throw Error('暂时无法确认当前战役存档。');
    const accountId = data?.user?.id || '';
    const profileId = data?.state?.activeProfileId || 'default';
    const activeCycle = data?.state?.profiles?.[profileId]?.activeCycleId || data?.state?.activeCycleId || '';
    const linkedId = route.searchParams.get('storySquad');
    const linked = squadLink.validId(linkedId) && squadLink.read(linkedId);
    const squad = home?.squad || (squadLink.validKey(linked?.token) ? { id: linkedId, credentials: linked } : null);
    const key = 'ato-aibp-table-current:' + JSON.stringify([accountId, profileId]);
    const day = data?.state?.profiles?.[profileId]?.cycles?.[activeCycle]?.state?.day;
    if (!squad) return { key, accountId, profileId, activeCycle, day };
    const { room, actor } = await squadLink.request(squad.id, 'state', squad.credentials.token);
    const online = !room.closed && room.squad ? { ...squad, room, actor } : null;
    return { key, accountId, profileId, activeCycle, day, online };
  }

  function saved(key) {
    const raw = localStorage.getItem(key);
    try {
      const entry = JSON.parse(raw);
      if (squadLink.validId(entry?.id) && ['play', 'loot', 'settled'].includes(entry.stage)) return entry;
    } catch { /* Ignore old or incomplete entries. */ }
    return null;
  }

  function store(entry) {
    localStorage.setItem(context.key, JSON.stringify(entry));
  }

  function configureDeckControls() {
    const common = new Set([
      'drawAiButton', 'undoAiButton', 'confirmAiButton', 'breakAiComboButton', 'continueAiComboButton',
      'defeatAiAsBpButton', 'criticalAiAsBpButton',
      'drawBpButton', 'undoBpButton', 'discardBpButton', 'defeatBpButton', 'criticalBpButton', 'returnBpTopButton',
      'addSwDamage2Button', 'removeSwDamage2Button', 'addLabyrinthaurosSpecialBpButton', 'removeLabyrinthaurosSpecialBpButton'
    ]);
    for (const actions of cards.querySelectorAll('.draw-actions')) {
      if (actions.querySelector('.table-deck-tools')) continue;
      const tools = document.createElement('details');
      tools.className = 'table-deck-tools';
      const summary = document.createElement('summary');
      summary.textContent = '牌堆工具';
      const buttons = document.createElement('div');
      buttons.className = 'table-deck-tool-buttons';
      for (const button of [...actions.querySelectorAll(':scope > button')]) {
        if (!common.has(button.id)) buttons.append(button);
      }
      tools.append(summary, buttons);
      actions.append(tools);
    }
    document.getElementById('deathblowBpButton').textContent = '致死一击';
  }

  function damageRecapMarkup() {
    const { total, critical, byHero } = deck.damageRecap();
    const { escape } = window.ATO_HERO_CATALOG;
    const rows = byHero.map(({ attacker, damage, critical }) => {
      const portrait = attacker?.portrait || heroes.find(hero => hero.id === attacker?.id)?.portrait;
      return '<li>' + (portrait ? '<img alt="" src="../hero/assets/' + encodeURIComponent(portrait) + '">' : '')
        + '<div><strong>' + escape(attacker?.name || '未归属') + '</strong>'
        + '<small>损伤 ' + damage + (critical ? ' · 暴击造成 ' + critical : '') + '</small></div></li>';
    });
    return '<h3>战后复盘</h3><p class="room-damage-recap"><strong>骇物损伤 ' + total + '</strong>'
      + (critical ? ' · 其中暴击造成 ' + critical : '') + '</p>'
      + (rows.length ? '<ul>' + rows.join('') + '</ul>' : '<p>本场未记录损伤。</p>');
  }

  function showStage() {
    const stage = battle.stage;
    document.body.dataset.tableBattle = stage;
    recap.hidden = stage === 'play';
    recap.innerHTML = recap.hidden ? '' : damageRecapMarkup();
    controls.cards.hidden = stage === 'settled' || !document.body.hasAttribute('data-table-show-panel');
    controls.panel.hidden = stage === 'settled';
    controls.settle.hidden = stage === 'settled';
    controls.settle.textContent = stage === 'loot' ? '查看战利品' : '结束桌战';
    controls.resume.hidden = stage !== 'loot';
    controls.finish.hidden = stage === 'play';
    const source = activeVoyage();
    const encounter = voyage?.read(battle.voyage);
    controls.finish.textContent = stage === 'loot' ? '结束（不入账）' : source ? '结束并返回航行'
      : battle.returnTo ? '返回战后剧情' : '结束并返回';
    returnToVoyage.hidden = !source || stage === 'settled';
    if (!returnToVoyage.hidden) returnToVoyage.href = voyage.returnUrl(source);
    returnToStory.hidden = stage !== 'settled' || !source || !battle.returnTo;
    if (!returnToStory.hidden) returnToStory.href = voyage.carry(battle.returnTo, source);
    syncRemoteSeat();
    cards.inert = stage !== 'play';
    panel.inert = stage !== 'play';
    status.textContent = {
      play: battle.timelineEscalation ? '已应用探索效果 · 开战激化 ' + battle.timelineEscalation : '',
      loot: '确认本场结果与战利品后入账，也可返回牌桌更正。'
        + (encounter ? '' : ' 本场未关联遭遇。如对应今日遭遇，结束后可在主控台登记。'),
      settled: encounter ? '本场桌战已结束，返回航行可登记本场遭遇。'
        : '本场桌战未关联遭遇。如对应今日遭遇，请在主控台点击「登记已完成战斗」。'
    }[stage];
  }

  function setStage(stage, result) {
    if (saved(context.key)?.id !== battle.id) throw Error('当前桌战已在另一个页面变更，请刷新查看。');
    const next = { ...battle, stage, ...(result && { result }) };
    store(next);
    battle = next;
    if (result && battle.voyage) voyage.settle(activeVoyage(), 'table-' + battle.id, result);
    showStage();
  }

  async function openTable(entry) {
    const source = voyage?.current();
    if (source?.encounter && source.id !== entry.voyage) throw Error('另有一场桌战，需先结束该场战斗。');
    if (entry.voyage && !voyage.bind(voyage.read(entry.voyage), 'table-' + entry.id)) {
      throw Error('无法确认桌战对应的遭遇。');
    }
    if (entry.voyage && entry.result) voyage.settle(voyage.read(entry.voyage), 'table-' + entry.id, entry.result);
    heroes = await loadAttackers();
    remoteForm.elements.hero.replaceChildren(...heroes.map(hero => new Option(hero.name, hero.id)));
    for (const picker of attackers) picker.replaceChildren();
    await deck.activate(entry);
    configureDeckControls();
    battle = entry;
    const url = new URL(location.href);
    url.searchParams.set('tableBattle', entry.id);
    url.hash = entry.boss;
    history.replaceState(null, '', url);
    start.hidden = true;
    resume.hidden = true;
    if (!document.body.classList.contains('sidebar-collapsed')) document.getElementById('sidebarToggle')?.click();
    bar.hidden = false;
    showStage();
  }

  function goOnline(online, selection) {
    squadLink.save(online.id, online.credentials);
    const active = online.room.squad.phase === 'battle';
    const source = voyage?.current();
    if (source?.encounter && (online.actor.role !== 'host' || (active && online.room.squad.voyage !== source.id))) {
      throw Error('请由房主从遭遇开启对应战斗。当前小队战斗无法登记到此遭遇。');
    }
    if (online.actor.role !== 'host') {
      location.assign(squadLink.link(active ? '/aibp/room' : '/aibp/squad', online.id));
      return;
    }
    const target = new URL(location.href);
    for (const key of ['tableBattle', 'storySquad', 'squad', 'battle', 'startLevel']) target.searchParams.delete(key);
    target.searchParams.set(active ? 'battle' : 'squad', online.id);
    target.searchParams.set('apostle', active ? online.room.board.apostle : selection.boss);
    if (!active) target.searchParams.set('startLevel', String(selection.level));
    target.searchParams.delete('onlineBattle');
    target.hash = '';
    location.assign(target);
  }

  async function routeBattle(continueOnly = false, onlineOnly = false) {
    context = await readContext();
    const current = saved(context.key);
    const source = voyage?.current();
    if (source && (source.accountId !== context.accountId || source.profileId !== context.profileId
        || source.cycle !== context.activeCycle || String(context.day) !== source.day)) throw Error('来源战役已变更，请返回航行。');
    const onlineActive = context.online?.room.squad.phase === 'battle';
    const tableActive = current && current.stage !== 'settled';
    if (continueOnly) {
      if (onlineActive) return goOnline(context.online);
      if (tableActive) return openTable(current);
      showEntryButtons(current);
      entryStatus.textContent = '当前没有进行中的战斗。';
      return;
    }
    if (onlineOnly && onlineActive) return goOnline(context.online);
    if (current?.voyage === source?.id && source?.result && current?.stage === 'settled') return openTable(current);
    if (onlineActive || tableActive) {
      showEntryButtons(current);
      entryStatus.textContent = '已有进行中的战斗，请先继续并结算该场。';
      return;
    }
    const selection = await deck.selection();
    const online = context.online;
    if (online) {
      if (online.actor.role === 'host' && online.room.squad.phase === 'story') {
        await squadLink.request(online.id, 'action', online.credentials.token, {
          id: crypto.randomUUID(), type: 'squad-phase', phase: 'prep'
        });
      }
      return goOnline(online, selection);
    }
    if (onlineOnly) {
      const target = new URL('/aibp/squads', location.origin);
      const back = new URL('/aibp/', location.origin);
      for (const key of ['voyage', 'storyReturn']) {
        if (route.searchParams.has(key)) back.searchParams.set(key, route.searchParams.get(key));
      }
      back.searchParams.set('apostle', selection.boss);
      back.searchParams.set('startLevel', String(selection.level));
      back.searchParams.set('onlineBattle', '1');
      target.searchParams.set('battleReturn', back.pathname + back.search);
      location.assign(target);
      return;
    }
    prep.querySelector('[data-table-boss]').textContent = selection.label;
    prep.returnValue = 'cancel';
    prep.showModal();
    prep.addEventListener('close', () => {
      if (prep.returnValue === 'setup') {
        document.getElementById('battleMapControl').scrollIntoView({ block: 'start' });
      }
      if (prep.returnValue === 'start') void run(async () => {
        const latest = await readContext();
        if (latest.key !== context.key) throw Error('战役存档已切换，请重新准备。');
        context = latest;
        if (context.online) return routeBattle();
        const begin = async () => {
          const existing = saved(context.key);
          if (existing && existing.stage !== 'settled') {
            showEntryButtons(existing);
            throw Error('已有进行中的桌战，请先继续并结算该场。');
          }
          const timelineEscalation = await window.getAibpTimelineEscalation(source);
          const entry = { ...selection, id: crypto.randomUUID().replaceAll('-', ''),
            stage: 'play', returnTo: voyage.storyUrl(), ...(source?.encounter && { voyage: source.id }),
            ...(timelineEscalation > 0 && { timelineEscalation }) };
          store(entry);
          await openTable(entry);
        };
        if (navigator.locks) await navigator.locks.request(context.key, begin);
        else await begin();
      });
    }, { once: true });
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    start.disabled = resume.disabled = onlineButton.disabled = true;
    entryStatus.textContent = '';
    try {
      await action();
    } catch (error) {
      (battle ? status : entryStatus).textContent = error.message || '战斗页面暂时无法操作，请重试。';
    } finally {
      busy = false;
      start.disabled = resume.disabled = onlineButton.disabled = false;
    }
  }

  async function finish() {
    if (battle.stage === 'loot') {
      if (!window.confirm('确认结束本场桌战，本次战利品不写入记录表？')) return;
      await closeRemoteSeat();
      setStage('settled', 'skip');
    }
    if (battle.remote) {
      await closeRemoteSeat();
      if (battle.remote) throw Error('远程席位尚未确认关闭，请恢复连接后再返回。');
    }
    const source = activeVoyage();
    if (source) return voyage.navigate(voyage.returnUrl(source));
    if (battle.returnTo) return voyage.navigate(battle.returnTo);
    return voyage.navigate(voyage.returnUrl(null));
  }

  function showBossPanel(expanded) {
    controls.panel.setAttribute('aria-expanded', String(expanded));
    document.body.toggleAttribute('data-table-show-panel', expanded);
    controls.cards.hidden = !expanded;
  }

  controls.cards.addEventListener('click', () => {
    showBossPanel(false);
    controls.panel.focus({ preventScroll: true });
    cards.scrollIntoView({ block: 'start' });
  });
  controls.panel.addEventListener('click', () => {
    const expanded = controls.panel.getAttribute('aria-expanded') !== 'true';
    showBossPanel(expanded);
    if (expanded) panel.scrollIntoView({ block: 'nearest' });
  });
  controls.settle.addEventListener('click', () => void run(async () => {
    if (battle.stage === 'play' && deck.hasPending()) throw Error('请先处理当前待结算的牌或观星，再结束桌战。');
    setStage('loot');
    await window.openAibpLoot();
  }));
  controls.resume.addEventListener('click', () => void run(() => setStage('play')));
  controls.finish.addEventListener('click', () => void run(finish));
  resume.addEventListener('click', () => void run(() => routeBattle(true)));
  onlineButton.addEventListener('click', () => void run(() => routeBattle(false, true)));

  window.addEventListener('storage', event => {
    if (event.key !== context?.key) return;
    const current = saved(context.key);
    if (!battle) return void run(refresh);
    if (current?.id === battle.id) {
      battle = current;
      showStage();
    } else {
      // Another tab has already moved on to the next battle.
      remoteSocket?.();
      remotePanel.hidden = remoteZoomReadout.hidden = true;
      cards.inert = panel.inert = true;
      controls.settle.disabled = controls.resume.disabled = true;
      status.textContent = '本场桌战已在另一个页面结束，请刷新。';
    }
  });

  window.AIBP_TABLE_BATTLE = {
    launch: () => run(routeBattle),
    renderBpAttacker,
    celebrateCritical: (attacker, damage) => squadLink.celebrateCritical(attacker?.name, damage),
    damageRecap() {
      return battle?.stage === 'loot' ? '<section class="room-battle-recap table-battle-loot-recap">' + damageRecapMarkup() + '</section>' : '';
    },
    attackerPortrait: id => heroes.find(hero => hero.id === id)?.portrait,
    settlement() {
      if (!battle || battle.stage !== 'loot') return null;
      if (saved(context.key)?.id !== battle.id || saved(context.key)?.stage !== 'loot') {
        throw Error('本场结算已在另一个页面变更，请刷新。');
      }
      if (!context.accountId) throw Error('请从已登录的战役存档开启桌战后入账。');
      return { id: 'table-' + battle.id, accountId: context.accountId, userId: context.profileId,
        activeCycle: context.activeCycle };
    },
    settled() {
      if (battle?.stage === 'loot' && saved(context.key)?.id === battle.id) setStage('settled', 'loot');
    }
  };

  function showEntryButtons(current) {
    const active = context.online?.room.squad.phase === 'battle' || (current && current.stage !== 'settled');
    start.hidden = Boolean(active);
    resume.hidden = !active;
  }

  async function refresh() {
    context = await readContext();
    const current = saved(context.key);
    const onlineActive = context.online?.room.squad.phase === 'battle';
    if (battle) return;
    if (route.searchParams.get('tableBattle') === current?.id && !onlineActive) return openTable(current);
    showEntryButtons(current);
    if (route.searchParams.has('tableBattle')) {
      entryStatus.textContent = '当前存档没有这场实体桌战。';
      if (voyage?.current()?.encounter) start.hidden = true;
    }
  }

  window.addEventListener('focus', () => { if (!battle) void run(refresh); });
  if (route.searchParams.get('onlineBattle') === '1') {
    route.searchParams.delete('onlineBattle');
    history.replaceState(null, '', route);
    void run(() => routeBattle(false, true));
  } else void run(refresh);
})();
