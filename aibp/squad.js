(() => {
  const api = window.ATO_SQUAD_LINK;
  const { escape: e, heroPortrait } = window.ATO_HERO_CATALOG;
  const inventory = window.ATO_GEAR_INVENTORY;
  let englishLoading;
  window.ATO_LOAD_ENGLISH = () => {
    if (englishLoading) return;
    const load = name => new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '../assets/' + name + '.js';
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('英文术语加载失败')); };
      document.head.append(script);
    });
    englishLoading = Promise.all(['english-terms','english-ui'].map(load)).then(() => load('english-language'))
      .then(() => window.ATO_LANGUAGE?.refresh()).catch(() => { englishLoading = null; });
  };
  const query = new URLSearchParams(location.search);
  const id = query.get('squad');
  const fragment = new URLSearchParams(location.hash.slice(1));
  const invite = fragment.get('invite') || '';
  const quick = query.get('quick') === '1';
  const transfer = fragment.get('member');
  if (api.validKey(transfer)) history.replaceState(null, '', api.link('/aibp/squad', id));
  let credentials = api.validKey(transfer) ? { token: transfer } : api.read(id);
  let claimOptions = [];
  let gearArt;
  function loadGearArt() {
    if (gearArt) return;
    gearArt = {};
    Promise.all([
      fetch('./room-card-art.json').then(res => res.ok ? res.json() : {}).catch(() => ({})),
      fetch('../technology/gear_card_images.json').then(res => res.ok ? res.json() : {}).catch(() => ({})),
    ]).then(([hosted, fallback]) => {
      gearArt = { ...hosted, equipment: { ...fallback.images, ...hosted.equipment } };
      syncFields();
      updatePrepStock();
    });
  }
  let room, actor, stop, pending = false, language, renderKey;
  const status = document.querySelector('#squadStatus');
  const content = document.querySelector('#squadContent');
  const phaseLabel = document.querySelector('#squadPhase');
  const phases = { story: '读剧情', prep: '备战', battle: '决战' };
  const stats = { rage: ['怒气', 'rage'], fate: ['命运', 'fate'], danger: ['凶险', 'danger'] };
  const skills = { courage: '勇气', wisdom: '智慧', will: '意志', endurance: '耐力', cunning: '狡黠', fury: '力量' };
  const squadURL = () => api.link('/aibp/squad', id);
  function battleURL(role) {
    const url = new URL(role === 'host' ? '/aibp/' : '/aibp/room', location.origin);
    url.searchParams.set('battle', id);
    if (role === 'host' && room.board?.apostle) url.searchParams.set('apostle', room.board.apostle);
    return url.href;
  }
  const storyURL = () => api.link('/story/', id);
  const ownSeat = () => actor.role === 'host' ? room.squad.hostSeat : actor.seat;
  const show = message => { status.textContent = message; };
  const button = (action, label, value = '') => '<button type="button" data-action="' + action + '" data-value="' + e(value) + '">' + label + '</button>';
  const anchor = (href, label, extra = '') => '<a class="squad-action" href="' + e(href) + '"' + extra + '>' + label + '</a>';

  function applyLanguage(value) {
    if (language === value) return;
    language = value;
    api.language(value);
  }

  function portrait(hero) {
    const path = heroPortrait(hero);
    return path ? '<img src="../hero/assets/' + e(path) + '" alt="">' : '';
  }

  function loadoutText(titan, gear) {
    return '<small class="squad-sub">' + e(titan || '未分配泰坦') + ' · '
      + (gear.length ? gear.map(item => e(item.name) + (item.count > 1 ? ' ×' + item.count : '')).join('、') : '未分配装备') + '</small>';
  }

  function choice(hero, seat, kit) {
    return '<label class="squad-choice"><input type="radio" name="seat" value="' + seat + '" required'
      + (hero.taken && !hero.reclaimable ? ' disabled' : '') + '><span class="squad-hero">' + portrait(hero) + '<span><strong>' + e(hero.name)
      + (hero.reclaimable ? ' · 可接管' : hero.taken ? ' · 已认领' : '') + '</strong><br>' + loadoutText(kit?.titan, kit?.gear || []) + '</span></span></label>';
  }

  function lobby(data) {
    applyLanguage(data.language || 'official');
    claimOptions = data.heroes;
    phaseLabel.textContent = '认领英雄';
    content.innerHTML = '<section class="squad-panel"><h2>' + e(data.title) + '</h2><form class="squad-form" data-form="join">'
      + '<label>玩家名 <input required name="player" maxlength="32" autocomplete="nickname"></label><fieldset class="squad-choices"><legend>选择自己的英雄</legend>'
      + data.heroes.map((hero, seat) => choice(hero, seat, data.kits?.[seat])).join('') + '</fieldset>'
      + '<button type="submit"' + (data.heroes.every(hero => hero.taken && !hero.reclaimable) ? ' disabled' : '') + '>认领并加入</button></form></section>';
  }

  function kitSummary(seat) {
    const kit = room.squad.loadouts[seat];
    const titan = inventory.loadoutTitan(room.squad.titans.find(t => t.id === kit.titanId), kit.titanPanelId);
    const names = inventory.loadoutPatterns(titan, kit, room.squad.cycle).map(pattern => pattern.name);
    return { titan: titan && [inventory.titanLabel(titan), ...names].join(' · '),
      gear: Object.entries(kit.gear).map(([id, count]) => ({ name: room.squad.gear.find(item => item.id === id)?.name || id, count })) };
  }

  function hostControls() {
    const squad = room.squad;
    const projection = credentials.keys?.viewer && api.link('/ss/', id, 'view', credentials.keys.viewer, true);
    const prep = squad.phase === 'prep';
    const hasRecap = squad.phase === 'story' && squad.recap?.battleNumber === squad.battleNumber;
    return '<section class="squad-panel squad-stack"><h2>房主操作</h2><div class="squad-row">'
      + (credentials.keys?.invite ? button('invite', '复制小队邀请') : '')
      + (projection ? anchor(projection, '打开共享投屏', ' target="_blank" rel="noopener"') : '')
      + (squad.phase !== 'battle' ? button('visibility', room.publicLobby ? '关闭快速加入' : '开放快速加入', !room.publicLobby) : '')
      + (hasRecap ? anchor(battleURL('host'), '回到战后结算') : '')
      + (squad.phase === 'story' ? anchor(storyURL(), '打开故事书') + (squad.recap?.lootStatus === 'recording' ? '' : button('phase', '开启备战', 'prep')) : '')
      + (prep ? anchor(api.link('/aibp/', id) + (squad.prepBoss ? '&apostle=' + encodeURIComponent(squad.prepBoss) : ''), '选择骇物并开战', ' data-open-prep data-squad-primary') + button('phase', '返回读剧情', 'story') : '')
      + anchor('/aibp/trauma', '创伤牌库', ' target="_blank" rel="noopener"')
      + (squad.phase === 'battle' ? anchor(battleURL(actor.role), '打开战斗主控台', ' data-squad-primary') : '')
      + button('disband', '解散小队') + '</div>'
      + (prep ? '<label>备战骇物 <select data-prep-target><option value="" disabled' + (squad.prepBoss ? '' : ' selected') + '>选择本场骇物</option>'
        + window.AIBP_BOSS_SEARCH.planGroups(squad.cycle, [squad.prepBoss]).map(group => '<optgroup label="循环 ' + group.cycle + '">'
          + group.bosses.map(b => '<option value="' + e(b.id) + '"' + (b.id === squad.prepBoss ? ' selected' : '') + '>' + e(b.label) + '</option>').join('')
          + '</optgroup>').join('')
        + '</select></label>' : '')
      + (prep ? '<ul class="squad-ready-roster" data-ready-roster aria-label="参战席位准备状态"></ul>' : '')
      + (squad.phase === 'story' ? '<details data-story-input><summary>手动投屏段落</summary><form data-form="story" class="squad-form">'
        + '<label>标题 <input name="title" maxlength="240" placeholder="故事段落"></label>'
        + '<label>正文 <textarea name="text" required maxlength="24000" rows="6"></textarea></label>'
        + '<button type="submit">投到共享屏幕</button></form></details>' : '') + '</section>';
  }

  function heroMarkup(hero, kit) {
    return '<div class="squad-hero">' + portrait(hero) + '<div><h3>' + e(hero.name) + '</h3><small class="squad-sub">'
      + e(hero.player || '待认领') + '</small></div></div>' + loadoutText(kit.titan, kit.gear);
  }

  // Carry transient choices only while the server still confirms the same owner,
  // phase and saved kit. A takeover, a new fight or another save starts a new form.
  function readKitDraft(form, scope) {
    if (!form || form.dataset.scope !== scope) return null;
    const selected = new Map();
    for (const check of form.querySelectorAll('input[name^="gear:"]:checked')) {
      selected.set(check.name.slice(5), check.closest('article').querySelector('[data-gear-count]').value);
    }
    const focus = document.activeElement;
    return {
      modifiers: kitDraft(form).storyModifiers || {}, selected, slot: form.dataset.slot, search: form.querySelector('[data-kit-search]').value,
      reviewScroll: form.dataset.reviewScroll, selectedOnly: form.elements.selectedOnly.checked, revealedGear: form.dataset.revealedGear || '',
      titanId: form.elements.titanId.value, panelId: form.elements.titanPanelId.value,
      focusName: form.contains(focus) ? focus.name : '',
    };
  }

  function prepForm(seat, scope, draft) {
    const squad = room.squad;
    const kit = squad.loadouts[seat];
    const hero = room.heroes[seat];
    const titanId = draft ? draft.titanId : kit.titanId;
    const panelId = draft ? draft.panelId : kit.titanPanelId;
    const options = squad.titans.map(titan => '<option value="' + e(titan.id) + '"' + (titan.id === titanId ? ' selected' : '')
      + '>' + e(inventory.titanLabel(titan)) + ' · 库存 ' + titan.count + (titan.crippled ? ' · 残废' : '') + '</option>').join('');
    const panels = inventory.DREAMWALKER_PANELS.map(panel => '<option value="' + e(panel.id) + '"'
      + (panel.id === panelId ? ' selected' : '') + '>' + e(panel.name) + '</option>').join('');
    const bossName = window.AIBP_BOSS_SEARCH.entries.find(b => b.id === squad.prepBoss)?.label || squad.prepBoss;
    const equipment = squad.gear.filter(item => item.count > 0 || draft?.selected.has(item.id));
    const stocked = new Set(equipment.map(item => item.id));
    const missing = Object.entries(kit.gear).filter(([id]) => !stocked.has(id)).reduce((sum, [, count]) => sum + count, 0);
    const gearCard = item => {
      const checked = draft ? draft.selected.has(item.id) : Boolean(kit.gear[item.id]);
      const count = draft ? draft.selected.get(item.id) : kit.gear[item.id];
      return '<article class="squad-gear-card"><label><input type="checkbox" name="gear:' + e(item.id)
        + '"' + (checked ? ' checked' : '') + '>'
        + '<img data-gear-image hidden alt="" loading="lazy"><span>' + e(item.name) + '</span></label>'
        + '<small class="squad-sub" data-stock="' + e(item.id) + '"></small>'
        + '<span class="squad-gear-owners"></span><label hidden>数量 <input data-gear-count name="qty:' + e(item.id) + '" type="number" min="1"'
        + ' value="' + e(count ?? 1) + '"></label><button type="button" data-swap-gear hidden>换上</button></article>';
    };
    const slot = key => '<button class="kit-slot" type="button" data-kit-slot="' + key + '" aria-controls="kit-supply"><strong>'
      + e(inventory.gearGroups[key]) + '</strong><span></span></button>';
    const gear = inventory.groupGear(equipment, item => item.category).map(group => '<section data-gear-group="' + e(group.key) + '"><h4>' + group.label
      + '</h4><div class="squad-gear">' + group.items.map(gearCard).join('') + '</div></section>').join('');
    const memories = hero.mnemos.map(item => '<figure data-prep-memory="' + e(item.id) + '"><img alt="" loading="lazy" hidden>'
      + '<figcaption>' + e(item.name) + '</figcaption></figure>').join('');
    return '<section class="squad-panel squad-player-kit"><header class="kit-identity">' + portrait(hero)
      + '<div><h2>' + (squad.phase === 'prep' ? '我的备战' : '我的配装') + '</h2><strong>' + e(hero.name) + '</strong></div></header><p>' + (bossName ? e(bossName) + ' · ' + (squad.dedicatedKits?.[seat] ? '专属应对方案' : '沿用通用方案') : '通用方案') + '</p><form data-form="kit" class="squad-form" data-slot="' + e(draft?.slot || '') + '" data-review-scroll="' + e(draft?.reviewScroll || '') + '" data-revealed-gear="' + e(draft?.revealedGear || '') + '" data-scope="' + e(scope) + '" data-base="' + e(JSON.stringify(kit))
      + '">'
      + (squad.phase === 'prep' ? '<div class="squad-row"><button type="button" data-action="ready">确认已准备</button>'
        + '<span data-kit-ready-status role="status"></span></div>' : '')
      + '<div class="kit-workbench"><div class="kit-dossier"><div class="squad-kit-titan"><div><label>泰坦 <select name="titanId"><option value="">未分配</option>' + options + '</select></label>'
      + '<label data-titan-panel>梦行者面板 <select name="titanPanelId"><option value="">默认</option>' + panels + '</select></label>'
      + '</div><div class="kit-stage"><div>' + slot('arm') + slot('armor') + '</div>'
      + '<figure><img data-prep-titan alt="" hidden><figcaption data-model-caption></figcaption></figure><div>' + slot('aid') + slot('attachment')
      + (equipment.some(item => !(item.category?.split('_')[0] in inventory.gearGroups)) ? slot('other') : '') + '</div></div></div>'
      + '<details><summary>剧情永久属性标记</summary>' + Object.entries(inventory.modifierLabels).map(([key,label]) =>
        '<label>' + label + '<input type="number" name="mod-' + key + '"' + (bossName ? ' readonly' : '') + ' min="-99" max="99" value="' + ((draft?.modifiers || kit.storyModifiers)?.[key] || 0) + '"></label>').join('') + '</details>'
      + (memories ? '<section><h3>旧忆</h3><div class="squad-reference-cards">' + memories + '</div></section>' : '')
      + '<section data-prep-patterns hidden><h3>样式卡牌</h3><div class="squad-reference-cards"></div></section>'
      + '</div><section class="kit-supply" id="kit-supply"><button type="button" data-kit-all hidden>全部装备</button><h3 tabindex="-1" data-kit-heading><b data-category-title>装备</b> <span class="squad-sub" data-equipped-count></span></h3>'
      + (missing ? '<p class="squad-sub">原配装有 ' + missing + ' 件装备库存为零。保存时会卸下这些装备。</p>' : '')
      + '<label class="squad-choice"><input type="checkbox" name="selectedOnly"' + (draft?.selectedOnly ? ' checked' : '') + '><span>只看已选</span></label>'
      + '<label data-swap-picker hidden>替换一件 <select name="swapFrom"></select></label>'
      + '<label>搜索装备<input type="search" name="gearSearch" data-kit-search value="' + e(draft?.search || '') + '" placeholder="按名称或编号查找"></label>'
      + gear + '<p class="squad-sub" data-kit-empty role="status" hidden></p></section></div>'
      + '<div class="squad-stock-warning" data-stock-warning hidden><p id="kitStockMessage" role="status"></p>'
      + '<button type="button" data-locate-stock aria-describedby="kitStockMessage">定位装备</button></div>'
      + '<div class="squad-kit-actions"><button type="button" data-jump-search>搜索装备</button>'
      + '<button type="button" data-review-kit></button><button type="submit">' + (bossName ? '保存到' + e(bossName) + '应对方案' : '保存通用配装') + '</button>'
      + '</div></form></section>';
  }

  function kitDraft(form) {
    const fields = new FormData(form);
    const gear = Object.fromEntries([...form.querySelectorAll('.squad-gear-card input[type="checkbox"]:checked:not(:disabled)')]
      .map(check => {
        const count = check.closest('.squad-gear-card').querySelector('[data-gear-count]');
        return [check.name.slice(5), count.disabled ? 1 : Number(count.value)];
      }));
    return inventory.normalizeLoadout({ storyModifiers:Object.fromEntries(Object.keys(inventory.modifierLabels).map(key => [key, fields.get('mod-' + key)])), titanId: fields.get('titanId'), titanPanelId: fields.get('titanPanelId'), gear });
  }

  function updateReadyControls() {
    const roster = content.querySelector('[data-ready-roster]');
    if (roster) {
      const markup = room.heroes.map((hero, seat) => hero.player
        ? '<li>' + portrait(hero) + '<strong>' + e(hero.name) + '</strong><span>'
          + (room.squad.ready?.[seat] ? '已准备' : '待确认') + '</span></li>' : '').join('');
      if (roster.dataset.state !== markup) {
        roster.innerHTML = markup || '<li>尚无已认领席位</li>';
        roster.dataset.state = markup;
      }
    }
    const form = content.querySelector('[data-form="kit"]');
    if (!form || room.squad.phase !== 'prep') return;
    const pick = ({ titanId, titanPanelId, gear, storyModifiers }) => JSON.stringify([titanId, titanPanelId || '', gear, storyModifiers || {}]);
    form.querySelector('[type="submit"]').disabled = pending;
    const saved = JSON.parse(form.dataset.base);
    const modified = pick(kitDraft(form)) !== pick(saved);
    const ready = room.squad.ready?.[ownSeat()] === true;
    form.querySelector('[data-kit-ready-status]').textContent = modified ? '有未保存的配装'
      : (room.squad.phase === 'prep' && ready ? '已准备' : '配装已保存');
    const confirm = form.querySelector('[data-action="ready"]');
    if (confirm) {
      confirm.textContent = ready ? '取消准备' : '确认已准备';
      confirm.disabled = pending || (modified && !ready);
    }
  }

  function updatePrepStock() {
    const form = content.querySelector('[data-form="kit"]');
    if (!form) return;
    loadGearArt();
    for (const figure of form.querySelectorAll('[data-prep-memory]')) {
      const path = gearArt.mnemos?.[figure.dataset.prepMemory];
      const image = figure.querySelector('img');
      if (path && image.getAttribute('src') !== '../' + path) image.src = '../' + path;
      image.hidden = !path;
    }
    filterPrepGear(form);
    const seat = ownSeat();
    const heroId = room.heroes[seat].id;
    const quantity = room.squad.loadouts[seat].gear;
    const goods = new Map(room.squad.gear.map(item => [item.id, item]));
    const conflicts = [];
    for (const label of form.querySelectorAll('[data-stock]')) {
      const item = goods.get(label.dataset.stock);
      if (!item) continue;
      const holders = (item.holders || []).filter(holder => holder.id !== heroId);
      const reserved = holders.reduce((sum, holder) => sum + holder.count, 0);
      const cap = Math.min(99, Math.max(item.count - reserved, quantity[item.id] || 0));
      const card = label.closest('.squad-gear-card');
      const check = form.elements.namedItem('gear:' + item.id);
      const count = card.querySelector('[data-gear-count]');
      const countLabel = count.closest('label');
      const conflict = check.checked && Math.max(1, Number(count.value)) > cap;
      card.toggleAttribute('data-stock-conflict', conflict);
      if (conflict) conflicts.push({ item, selected: count.value, available: cap });
      check.setCustomValidity(conflict ? item.name + ' 可用数量不足，请调整数量或取消选择。' : '');
      check.disabled = cap === 0 && !check.checked;
      card.querySelector('[data-swap-gear]').disabled = check.disabled;
      count.max = Math.max(cap, 1);
      countLabel.hidden = cap <= 1 && Number(count.value) <= 1;
      count.disabled = !check.checked || countLabel.hidden;
      const image = card.querySelector('[data-gear-image]');
      const base = inventory.baseGearId(item.id);
      const getArt = key => gearArt[key]?.[item.id] || gearArt[key]?.[base];
      const path = (room.squad.language === 'fan' && getArt('fanEquipment')) || getArt('equipment');
      if (path && image.getAttribute('src') !== '../' + path) image.src = '../' + path;
      image.hidden = !path;
      label.textContent = '库存 ' + item.count + ' · 可给你 ' + Math.max(0, item.count - reserved)
        + (conflict ? ' · 请调整选择' : reserved > item.count ? ' · 已超库存' : '');
      const owners = label.nextElementSibling;
      const markup = holders.map(holder => '<span title="' + e(holder.name) + '">' + portrait(holder)
        + e(holder.name) + ' ×' + holder.count + '</span>').join('');
      if (owners.innerHTML !== markup) owners.innerHTML = markup;
    }
    const warning = form.querySelector('[data-stock-warning]');
    warning.hidden = conflicts.length === 0;
    if (conflicts.length) {
      const { item, selected, available } = conflicts[0];
      const message = warning.querySelector('[role="status"]');
      const text = (conflicts.length > 1 ? conflicts.length + ' 种装备需要调整。' : '')
        + item.name + '：已选 ' + selected + ' 件，可用 ' + available + ' 件。';
      if (message.textContent !== text) message.textContent = text;
      warning.dataset.stockId = item.id;
      warning.dataset.target = available > 0 ? 'qty:' : 'gear:';
    }
  }

  function storyStats(hero) {
    return '<h3>当前状态</h3><div class="squad-stats">' + Object.entries(stats).map(([key, [label, icon]]) => {
      const value = hero.storyStats?.[key] || 0;
      const step = (delta, mark, disabled) => '<button type="button" data-action="stat" data-key="' + key
        + '" data-value="' + delta + '" aria-label="' + (delta < 0 ? '减少' : '增加') + label + '"'
        + (disabled ? ' disabled' : '') + '>' + mark + '</button>';
      return '<div><span><img src="../hero/assets/tri_' + icon + '.png" alt=""> ' + label + '</span><div>'
        + step(-1, '−', value === 0) + '<output>' + value + '</output>' + step(1, '+', value >= 999) + '</div></div>';
    }).join('') + '</div>';
  }

  function rollForm() {
    return '<section class="squad-panel"><h2>检定与掷骰</h2><form data-form="roll" class="squad-form">'
      + '<label>用途 <select name="kind"><option value="check">剧情检定</option><option value="10">普通 d10</option><option value="6">普通 d6</option></select></label>'
      + '<div class="squad-field-grid" data-check-fields><label>英雄属性 <select name="skill"><option value="">无</option>'
      + Object.entries(skills).map(([value, label]) => '<option value="' + value + '">' + label + '</option>').join('')
      + '</select></label><label>难度 <input name="target" type="number" min="1" max="99" value="6" required></label>'
      + '<label>额外修正 <input name="modifier" type="number" min="-99" max="99" value="0" required></label></div>'
      + '<label data-dice-count hidden>骰子数量 <input name="count" type="number" value="1" min="1" max="6" required></label>'
      + '<button type="submit">投掷并同步</button></form></section>';
  }

  function storyRollArt(roll) {
    const dice = window.ATO_ROOM_DICE;
    return '<div class="squad-story-roll-art">' + portrait(room.heroes[roll.seat]) + dice.storyFaces(roll)
      .map(die => dice.faceMarkup(die, '../aibp/room-dice-art/', die.kind === 'd10' ? 'crit' : die.kind)).join('') + '</div>';
  }

  function rollLine(roll) {
    const adjustment = roll.bonus + roll.modifier;
    const raw = roll.values.join(' + ');
    const total = adjustment ? raw + (adjustment > 0 ? ' + ' : ' − ') + Math.abs(adjustment) : raw;
    return '<strong>' + e(roll.hero) + '</strong>' + (roll.replaces ? '命运重掷 · ' : '') + e(roll.skill || (roll.target !== null ? '检定' : 'd' + roll.sides))
      + ' · ' + e(total) + ' → ' + roll.sum + (roll.target !== null ? ' / ' + roll.target + ' · ' + (roll.success ? '成功' : '失败') : '');
  }

  function render() {
    if (room.closed) {
      stop?.();
      api.forget(id);
      phaseLabel.textContent = '已解散';
      content.innerHTML = '<p>这个小队已解散。</p>' + anchor('/aibp/squads', '返回联机小队');
      return;
    }
    const squad = room.squad, seat = ownSeat();
    phaseLabel.textContent = phases[squad.phase];
    const kitScope = JSON.stringify([squad.phase, squad.prepBoss, squad.battleNumber, actor.role, seat, room.heroes[seat]?.id, squad.loadouts[seat]]);
    const key = JSON.stringify([kitScope, squad.dedicatedKits, squad.hostSeat, room.title, room.publicLobby,
      room.heroes.map(hero => hero.player), squad.recap?.battleNumber, squad.recap?.lootStatus,
      squad.titans, squad.gear?.map(item => [item.id, item.name, item.count > 0, Boolean(item.holders?.length)])]);
    if (renderKey !== key) {
      const draft = readKitDraft(content.querySelector('[data-form="kit"]'), kitScope);
      renderKey = key;
      const isHost = actor.role === 'host';
      const hero = room.heroes[seat];

      const personal = hero ? '<section class="squad-panel">' + heroMarkup(hero, kitSummary(seat))
        + '<dl class="squad-attrs">' + Object.entries(skills).map(([key, name]) => '<div><dt>' + name + '</dt><dd>' + hero.skills[key] + '</dd></div>').join('')
        + '</dl>' + (squad.phase !== 'battle' ? '<div data-story-stats></div>' : '') + '</section>' : '';
      const claim = isHost && squad.phase !== 'battle' ? '<details class="squad-panel"' + (seat === null ? ' open' : '') + '><summary>房主席位</summary><form data-form="host-seat" class="squad-form">'
        + '<fieldset class="squad-choices"><legend>房主也可认领一个英雄</legend>'
        + room.heroes.map((hero, index) => choice({ ...hero, taken: Boolean(hero.player), reclaimable: Boolean(hero.player) && index !== seat }, index, kitSummary(index))).join('')
        + '</fieldset><button type="submit">认领或接管英雄</button></form></details>' : '';
      const fight = squad.phase === 'battle' && !isHost ? '<section class="squad-panel">' + anchor(battleURL(actor.role), '进入当前战斗', ' data-squad-primary') + '</section>' : '';
      content.innerHTML = '<div class="squad-stack"><h2>' + e(room.title) + '</h2>'
        + (isHost ? hostControls() : '<section class="squad-panel">' + anchor(api.link('/ss/', id),
          '打开剧情投屏', ' target="_blank" rel="noopener"') + '</section>') + claim + personal + fight
        + (squad.phase === 'battle' ? '' : api.recapMarkup(squad.recap))
        + (!isHost && squad.phase === 'story' && squad.recap?.battleNumber === squad.battleNumber
          ? '<p class="squad-panel" role="status">' + (squad.recap.lootStatus === 'loot' ? '房主已登记战利品'
            : squad.recap.lootStatus === 'legacy-posted' ? '房主已核对旧账' : squad.recap.lootStatus === 'skip' ? '房主已跳过战利品' : '等待房主结算战利品') + '</p>' : '')
        + (hero && squad.phase !== 'battle' ? rollForm() : '') + (hero && squad.phase !== 'battle' ? prepForm(seat, kitScope, draft) : '')
        + (isHost ? '<details class="squad-roster"' + (content.querySelector('.squad-roster')?.open ? ' open' : '')
          + '><summary>管理小队席位</summary><ul class="squad-log" data-roster></ul></details>' : '')
        + '<section class="squad-panel"><h2>队伍记录</h2><ol class="squad-log" data-team-log></ol></section></div>';
      syncFields();
      if (draft?.focusName) content.querySelector('[data-form="kit"]')?.elements.namedItem(draft.focusName)?.focus({ preventScroll: true });
    }
    updatePrepStock();
    updateReadyControls();
    const statePanel = content.querySelector('[data-story-stats]');
    if (statePanel) {
      const next = storyStats(room.heroes[seat]);
      if (statePanel.dataset.state !== next) {
        const active = statePanel.contains(document.activeElement) ? document.activeElement.dataset : null;
        statePanel.innerHTML = next;
        statePanel.dataset.state = next;
        if (active?.key) statePanel.querySelector('[data-key="' + active.key + '"][data-value="' + active.value + '"]')?.focus({ preventScroll: true });
      }
    }
    const roster = content.querySelector('[data-roster]');
    if (roster) {
      const markup = room.heroes.map((hero, index) => '<li>' + heroMarkup(hero, kitSummary(index))
        + (hero.player && index !== squad.hostSeat ? button('remove-player', '移除队员', index) : '') + '</li>').join('');
      if (roster.dataset.state !== markup) {
        roster.innerHTML = markup;
        roster.dataset.state = markup;
      }
    }
    const log = content.querySelector('[data-team-log]');
    const latest = squad.checks.find(roll => roll.seat === seat);
    const markup = squad.checks.map(roll => '<li data-motion-roll="' + e(roll.id) + '">' + storyRollArt(roll)
      + '<span data-dice-reveal>' + rollLine(roll)
      + (roll === latest && latest.target !== null && !latest.replaces && squad.phase !== 'battle'
        ? ' ' + button('reroll', '命运 +1 并重掷', latest.id) : '') + '</span></li>').join('') || '<li>暂无检定或掷骰。</li>';
    if (log.dataset.state !== markup) {
      log.innerHTML = markup;
      log.dataset.state = markup;
    }
    window.ATO_LANGUAGE?.refresh();
  }

  function syncFields() {
    const roll = content.querySelector('[data-form="roll"]');
    if (roll) {
      const checking = roll.elements.kind.value === 'check';
      roll.querySelector('[data-check-fields]').hidden = !checking;
      roll.querySelector('[data-dice-count]').hidden = checking;
      for (const field of roll.querySelectorAll('[data-check-fields] input,[data-check-fields] select')) field.disabled = !checking;
      roll.elements.count.disabled = checking;
    }
    const kit = content.querySelector('[data-form="kit"]');
    if (kit) {
      const selected = room.squad.titans.find(t => t.id === kit.elements.titanId.value);
      const dreamwalker = inventory.titanType(selected)?.id === 'dreamwalker';
      const configurablePanel = dreamwalker && !Object.hasOwn(selected, 'panelId');
      kit.querySelector('[data-titan-panel]').hidden = !configurablePanel;
      kit.elements.titanPanelId.disabled = !configurablePanel;
      const saved = JSON.parse(kit.dataset.base);
      const titan = inventory.loadoutTitan(selected, configurablePanel ? kit.elements.titanPanelId.value : '');
      const art = titan && inventory.titanArtwork(titan, gearArt);
      const preview = kit.querySelector('[data-prep-titan]');
      const src = titan && window.ATO_TITAN_FITTING.portrait(titan, art && '../' + art.path);
      preview.hidden = !src;
      if (src && preview.getAttribute('src') !== src) preview.src = src;
      kit.querySelector('[data-model-caption]').textContent = titan ? inventory.titanLabel(titan) : '未分配泰坦';
      const patterns = inventory.loadoutPatterns(titan, saved.titanId === selected?.id ? saved : {}, room.squad.cycle);
      const panel = kit.querySelector('[data-prep-patterns]');
      const markup = patterns.map(pattern => '<figure><img src="../' + e(pattern.art) + '" loading="lazy" alt=""><figcaption>'
        + e(pattern.name) + '</figcaption></figure>').join('');
      const images = panel.querySelector('.squad-reference-cards');
      if (images.innerHTML !== markup) images.innerHTML = markup;
      panel.hidden = !patterns.length;
    }
  }

  function filterPrepGear(form) {
    const search = form.querySelector('[data-kit-search]');
    const query = search.value.trim().toLowerCase();
    const selectedOnly = form.elements.selectedOnly.checked;
    search.closest('label').hidden = selectedOnly;
    const active = form.dataset.slot;
    form.querySelector('[data-category-title]').textContent = inventory.gearGroups[active] || '装备';
    form.querySelector('[data-kit-all]').hidden = !active;
    for (const slot of form.querySelectorAll('[data-kit-slot]')) {
      slot.setAttribute('aria-pressed', String(slot.dataset.kitSlot === active));
      const group = form.querySelector('[data-gear-group="' + slot.dataset.kitSlot + '"]');
      const names = [...(group?.querySelectorAll('input[type=checkbox]:checked') || [])]
        .map(check => check.parentElement.querySelector('span').textContent);
      slot.querySelector('span').textContent = names.join('、') || '空槽';
    }
    const group = active && form.querySelector('[data-gear-group="' + active + '"]');
    const sources = group ? [...group.querySelectorAll('input[type=checkbox]:checked')] : [];
    const picker = form.elements.swapFrom;
    const options = sources.map(check => '<option value="' + e(check.name.slice(5)) + '">' + e(check.parentElement.textContent) + '</option>').join('');
    if (picker.dataset.options !== options) {
      const prior = picker.value;
      picker.innerHTML = options;
      if (sources.some(check => check.name === 'gear:' + prior)) picker.value = prior;
      picker.dataset.options = options;
    }
    picker.closest('label').hidden = !sources.length;
    let kinds = 0, units = 0, shown = 0;
    for (const group of form.querySelectorAll('[data-gear-group]')) {
      const cards = [...group.querySelectorAll('.squad-gear-card')];
      for (const card of cards) {
        const check = card.querySelector('input[type="checkbox"]');
        if (check.checked) {
          kinds++;
          units += Math.max(0, card.querySelector('[data-gear-count]').valueAsNumber || 0);
        }
        const name = card.querySelector('label span').textContent;
        const matches = (check.name.slice(5) + ' ' + name).toLowerCase().includes(query);
        card.hidden = Boolean(active && active !== group.dataset.gearGroup)
          || (selectedOnly ? !check.checked : !matches && check.name.slice(5) !== form.dataset.revealedGear);
        const swap = card.querySelector('[data-swap-gear]');
        swap.hidden = !sources.length || check.checked;
        swap.disabled = check.disabled;
        if (!card.hidden) shown++;
      }
      group.hidden = !cards.some(card => !card.hidden);
    }
    form.querySelector('[data-equipped-count]').textContent = '已选择 ' + kinds + ' 种 · ' + units + ' 件';
    const review = form.querySelector('[data-review-kit]');
    review.textContent = selectedOnly ? '返回列表' : '已选 ' + units + ' 件';
    review.setAttribute('aria-pressed', String(selectedOnly));
    const empty = form.querySelector('[data-kit-empty]');
    empty.hidden = shown > 0;
    if (!shown) empty.textContent = selectedOnly ? '尚未选择装备。' : query ? '没有匹配的装备。' : '军械库暂无装备。';
  }

  function accept(data) {
    if (data.room.id !== id || (room && data.room.revision <= room.revision)) return;
    const previousRoll = room?.squad?.checks?.[0]?.id;
    const hadRoom = Boolean(room);
    room = data.room;
    actor = data.actor;
    if (!room.squad || !['host', 'player'].includes(actor.role)) throw new Error('这个链接不属于联机小队成员。');
    applyLanguage(room.squad.language);
    render();
    const latestRoll = room.squad.checks?.[0]?.id;
    if (hadRoom && latestRoll && latestRoll !== previousRoll) {
      const row = content.querySelector('[data-motion-roll="' + CSS.escape(latestRoll) + '"]');
      if (row) void window.ATO_DICE_MOTION?.play(row.querySelectorAll('.room-die-face'), row.querySelectorAll('[data-dice-reveal]'));
    }
  }

  let hostStockRefresh;
  function refreshHostStock() {
    hostStockRefresh ||= api.home({ id, credentials }).finally(() => { hostStockRefresh = null; });
    return hostStockRefresh;
  }

  async function action(type, fields = {}) {
    const data = await api.request(id, 'action', credentials.token, { id: crypto.randomUUID(), type, ...fields });
    accept(data);
  }

  async function run(task) {
    if (pending) return;
    pending = true;
    if (room && !room.closed) updateReadyControls();
    try { const message = await task(); show(typeof message === 'string' ? message : ''); }
    catch (error) { show(error.message); }
    finally { pending = false; if (room && !room.closed) updateReadyControls(); }
  }

  function startSocket() {
    stop?.();
    stop = api.connect(id, credentials.token, accept, (message, code) => {
      show(message);
      if (code !== 4001) return;
      api.forget(id);
      credentials = null;
      phaseLabel.textContent = '';
      content.innerHTML = anchor(room.publicLobby ? api.link('/aibp/squad', id) + '&quick=1' : '/aibp/squads',
        room.publicLobby ? '重新加入小队' : '返回联机小队');
    });
  }

  // Native form validation fires before submit for both pointer and keyboard activation.
  content.addEventListener('invalid', event => {
    const input = event.target;
    if (!input.closest('[data-stock-conflict]') || !(input.validity.customError || input.validity.rangeOverflow)) return;
    event.preventDefault();
    if (input === input.form.querySelector('input:invalid, select:invalid, textarea:invalid')) {
      input.form.querySelector('[data-locate-stock]').focus();
    }
  }, true);
  content.addEventListener('input', event => {
    if (event.target.matches('[data-kit-search]')) {
      delete event.target.form.dataset.revealedGear;
      filterPrepGear(event.target.form);
    }
    if (event.target.matches('[data-gear-count]')) { updatePrepStock(); updateReadyControls(); }
  });
  content.addEventListener('change', event => {
    if (event.target.matches('[data-prep-target]')) {
      const boss = event.target.value;
      void run(() => action('squad-prep-boss', { boss, battleNumber: room.squad.battleNumber }));
      return;
    }
    if (event.target.name === 'selectedOnly') {
      delete event.target.form.dataset.revealedGear;
      delete event.target.form.dataset.reviewScroll;
    }
    syncFields();
    updatePrepStock();
    updateReadyControls();
  });
  content.addEventListener('click', event => {
    const swap = event.target.closest('[data-swap-gear]');
    if (swap) {
      const form = swap.form;
      const source = form.elements.namedItem('gear:' + form.elements.swapFrom.value);
      const target = swap.closest('article').querySelector('input[type=checkbox]');
      if (!source?.checked || target.checked || target.disabled) return;
      const count = source.closest('article').querySelector('[data-gear-count]');
      if (count.valueAsNumber > 1) count.stepDown();
      else source.checked = false;
      target.checked = true;
      target.closest('article').querySelector('[data-gear-count]').value = 1;
      updatePrepStock();
      updateReadyControls();
      target.focus();
      return;
    }
    const slot = event.target.closest('[data-kit-slot],[data-kit-all]');
    if (slot) {
      const form = slot.form;
      form.dataset.slot = slot.dataset.kitSlot || '';
      form.elements.selectedOnly.checked = false;
      form.elements.gearSearch.value = '';
      delete form.dataset.revealedGear;
      filterPrepGear(form);
      form.querySelector('[data-kit-heading]').focus();
      return;
    }
    const shortcut = event.target.closest('[data-jump-search], [data-review-kit]');
    if (shortcut) {
      const form = shortcut.form;
      form.dataset.slot = '';
      const toggle = form.elements.selectedOnly;
      const search = form.querySelector('[data-kit-search]');
      const searching = shortcut.hasAttribute('data-jump-search');
      const enteringReview = !searching && !toggle.checked;
      if (enteringReview) form.dataset.reviewScroll = String(window.scrollY);
      toggle.checked = enteringReview;
      delete form.dataset.revealedGear;
      filterPrepGear(form);
      if (searching || enteringReview) {
        const target = searching ? search : form.querySelector('[data-kit-heading]');
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'center' });
        if (searching) delete form.dataset.reviewScroll;
      } else if (form.dataset.reviewScroll) {
        window.scrollTo({ top: Number(form.dataset.reviewScroll), behavior: 'instant' });
        delete form.dataset.reviewScroll;
      }
      return;
    }
    const locate = event.target.closest('[data-locate-stock]');
    if (locate) {
      const form = locate.form;
      const { stockId, target } = locate.closest('[data-stock-warning]').dataset;
      form.dataset.slot = '';
      form.dataset.revealedGear = stockId;
      filterPrepGear(form);
      const input = form.elements.namedItem(target + stockId);
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: 'center' });
      return;
    }
    if (event.target.closest('[data-open-prep]') && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
      show('正在打开骇物备战页…');
    }
    const node = event.target.closest('button[data-action]');
    if (!node) return;
    const { action: name, value } = node.dataset;
    void run(async () => {
      if (name === 'ready') return action('squad-ready', {
        seat: ownSeat(), boss: room.squad.prepBoss || '', ready: !room.squad.ready?.[ownSeat()], base: JSON.parse(node.form.dataset.base),
      });
      if (name === 'stat') return action('squad-stat', { seat: ownSeat(), key: node.dataset.key, delta: Number(value) });
      if (name === 'reroll') return action('squad-reroll', { seat: ownSeat(), roll: value });
      if (name === 'disband') {
        if (window.confirm('解散这个小队？所有成员和当前投屏都会退出，战役存档仍会保留。')) await action('squad-disband');
        return;
      }
      if (name === 'remove-player') {
        const seat = Number(value);
        const player = room.heroes[seat]?.player;
        if (player && window.confirm('移除「' + player + '」并释放其英雄席位？对方可用小队邀请重新认领。')) {
          await action('squad-remove-player', { seat });
        }
        return;
      }
      if (name === 'phase') {
        if (value === 'prep') await refreshHostStock();
        return action('squad-phase', { phase: value });
      }
      if (name === 'visibility') return action('public-lobby', { value: value === 'true' });
      if (name !== 'invite') return;
      const link = api.link('/aibp/squad', id, 'invite', credentials.keys.invite, true);
      try { await navigator.clipboard.writeText(link); node.textContent = '已复制'; }
      catch { window.prompt('复制链接', link); }
    });
  });

  content.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target, fields = new FormData(form);
    const pick = fields.get('seat');
    void run(async () => {
      if (form.dataset.form === 'join') {
        // Retain the candidate key through retries, since joining is idempotent for a given key.
        const reclaim = claimOptions[Number(pick)]?.reclaimable === true;
        if (reclaim && !window.confirm('接管这个英雄？原席位链接会立即失效。')) return;
        const token = credentials?.token || crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
        credentials = { token };
        api.save(id, credentials);
        const data = await api.request(id, 'join', invite, { quick, seat: Number(pick), player: fields.get('player'), playerKey: token, reclaim });
        history.replaceState(null, '', squadURL());
        accept(data);
        startSocket();
        return;
      }
      if (form.dataset.form === 'story') return action('squad-story', { story: {
        title: fields.get('title') || '故事段落', text: fields.get('text'),
      } });
      if (form.dataset.form === 'host-seat') {
        const seat = Number(pick);
        const reclaim = Boolean(room.heroes[seat]?.player) && seat !== ownSeat();
        if (!reclaim || window.confirm('让房主接管这个英雄？原席位链接会立即失效。')) {
          return action('squad-host-seat', { seat, reclaim });
        }
        return;
      }
      const seat = ownSeat();
      if (form.dataset.form === 'kit') {
        await action('squad-kit', { seat, boss: room.squad.prepBoss || '', base: JSON.parse(form.dataset.base), kit: kitDraft(form) });
        if (typeof BroadcastChannel === 'function') {
          const channel = new BroadcastChannel('ato-record-sync-v1');
          channel.postMessage({ section: 'record' });
          channel.close();
        }
        return '配装已保存到战役军械库。';
      }
      const check = fields.get('kind') === 'check';
      return action('squad-roll', { seat, sides: check ? 10 : Number(fields.get('kind')), count: check ? 1 : Number(fields.get('count')),
        target: check ? Number(fields.get('target')) : null, skill: fields.get('skill'), modifier: Number(fields.get('modifier')) });
    });
  });

  window.addEventListener('pagehide', () => { stop?.(); });
  window.addEventListener('pageshow', event => {
    if (!event.persisted || !room) return;
    show('');
    startSocket();
  });
  void run(async () => {
    if (!credentials && !invite && !quick) {
      const owner = (await api.home().catch(() => null))?.squad;
      if (owner?.id === id) credentials = owner.credentials;
    }
    if (credentials?.token) {
      try {
        accept(await api.request(id, 'state', credentials.token));
        if (room.closed) return;
        api.save(id, credentials);
        startSocket();
        if (actor.role === 'host') void refreshHostStock().catch(() => {});
        return;
      } catch (error) {
        if (error.status === 401) {
          credentials = null;
          api.forget(id);
        }
        if (!invite && !quick) throw error;
      }
    }
    if (!invite && !quick) throw new Error('请打开小队邀请，或使用之前认领席位的浏览器。');
    const data = await api.request(id, 'lobby', invite, { quick });
    if (!data.squad) throw new Error('这个邀请属于单场战斗。');
    lobby(data);
  });
})();
