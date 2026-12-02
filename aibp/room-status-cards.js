(function (root) {
  const cards = {
    down: { name: '击倒 · 倒地', family: 'knockdown', art: 'knockdown-down.webp', note: '按牌面限制主动行动；下个回合结束时翻面。', flip: 'rising' },
    rising: { name: '击倒 · 爬起', family: 'knockdown', art: 'knockdown-rising.webp', note: '回合开始或按牌面主动行动前站起，并弃除此牌。' },
    fear: { name: '恐慌', family: 'fear', art: 'fear.webp', note: '攻击精准 −2。击伤骇物时弃除此牌并获得 1 个 +1 精准标记。', next: 'dread', end: true },
    dread: { name: '恐惧', family: 'fear', art: 'dread.webp', note: '攻击精准 −4；从后方、弱点或胜利点攻击时改为 −2。击伤骇物时按牌面弃除并获得标记。', lethal: true, end: true },
    hatred: { name: '憎恨', family: 'hatred', art: 'hatred.webp', note: '不可破序或使用往克拉托斯池放标的能力。回合结束时若本回合未攻击，弃除并获得 1 个 +1 精准标记。', next: 'frenzy', end: true },
    frenzy: { name: '狂乱', family: 'hatred', art: 'frenzy.webp', note: '不可破序、使用池内标记或使用往池中放标的能力。回合结束时若未攻击，弃除并获得 2 个 +1 精准标记。', lethal: true, end: true },
    muffled: { name: '命线压制', family: 'fate', art: 'muffled.webp', note: '不可主动获得命运。回合开始可按牌面用重型创伤解除。', next: 'sealed', end: true },
    sealed: { name: '命线固定', family: 'fate', art: 'sealed.webp', note: '不可主动获得命运，也不可获得怒气。回合开始可按牌面用致命创伤解除。', lethal: true, end: true },
    'time-departing': { name: '时光匿踪 · 离开', family: 'temporal', art: 'time-clocked-departing.webp', note: '模型离开版图。按牌面处理目标限制，并在下个回合结束时翻面。', flip: 'time-arriving' },
    'time-arriving': { name: '时光匿踪 · 归来', family: 'temporal', art: 'time-clocked-arriving.webp', note: '回合开始、执行主动行为前或牌面指定时回归，按宙锚位置结算。' },
    impaled: { name: '贯穿', family: 'impaled', boss: 'MIDASCORE', note: '按牌面选挣脱或使用近战武器攻击。回合结束核对效果。' },
  };

  function held(hero) {
    return {
      ...(hero?.impaled && { impaled: 'impaled' }),
      ...hero?.statusCards,
      ...(['down', 'rising'].includes(hero?.condition) && { knockdown: hero.condition }),
    };
  }

  function gainResult(hero, id) {
    if (!Object.hasOwn(cards, id)) return null;
    const current = held(hero)[cards[id].family];
    if (!current) return { id };
    if (cards[current]?.lethal) return { id: current, death: true };
    if (cards[current]?.next) return { id: cards[current].next };
    return { id: current, duplicate: true };
  }

  const api = { cards, held, gainResult };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ATO_ROOM_STATUS_CARDS = api;
})(globalThis);
