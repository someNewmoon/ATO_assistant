(() => {
  const inventory = typeof module !== "undefined" && module.exports
    ? require("../technology/gear-inventory.js") : null;
  // Rage rows transcribed from the supplied Windows pack. Each nested option groups effects that resolve together.
  const tables = {
    AW0286: [
      [1, [["break"], ["opening"]]],
      [2, [["reroll"], ["reposition"]]],
      [3, [["break"], ["opening"]]],
      [4, [["pushback"], ["reroll"]]],
      [5, [["redDie"]]],
      [6, [["break"], ["opening"]]],
    ],
    AW0287: [
      [1, [["break"], ["opening"]]],
      [2, [["reroll"]]],
      [3, [["break"], ["opening"]]],
      [4, [["pushback"], ["reroll"]]],
      [5, [["redDie"]]],
      [6, [["break"], ["opening"]]],
      [7, [["pushback"], ["reroll"]]],
    ],
    BW0974: [
      [1, [["break"], ["opening"]]],
      [2, [["break"], ["reroll"]]],
      [3, [["break"], ["opening"]]],
      [4, [["pushback"], ["opening"], ["reroll"]]],
      [5, [["redDie"]]],
      [6, [["break"], ["opening"], ["reroll"]]],
    ],
    BW0976: [
      [1, [["break"], ["opening"]]],
      [2, [["break"], ["reroll"]]],
      [3, [["break"], ["opening"]]],
      [4, [["pushback"], ["opening"], ["reroll"]]],
      [5, [["redDie"]]],
      [6, [["break"], ["opening"], ["reroll"]]],
    ],
    BW0981: [
      [1, [["break"], ["opening"]]],
      [2, [["break"], ["reroll"]]],
      [3, [["break"], ["opening"]]],
      [4, [["pushback"], ["opening"], ["reroll"]]],
      [5, [["redDie"]]],
      [6, [["break"], ["opening"], ["reroll"]]],
      [7, [["pushback"], ["reroll"]]],
      [8, [["break"], ["opening"]]],
    ],
    CW1550: [
      [1, [["break"], ["opening"]]],
      [2, [["break"], ["reroll"]]],
      [3, [["break"], ["opening"]]],
      [4, [["pushback"], ["opening"], ["reroll"]]],
      [5, [["redDie"]]],
      [6, [["break"], ["opening"], ["reroll"]]],
    ],
    CW1551: [
      [1, [["retain"], ["black"]]],
      [2, [["opening", "reroll"]]],
      [3, [["retain", "reroll"]]],
      [4, [["break", "retain"], ["retain2"]]],
      [5, [["redDie"]]],
      [6, [["retainAny", "reroll"]]],
      [7, [["retain"]]],
    ],
    CW1556: [
      [1, [["break", "opening"]]],
      [2, [["reroll", "burden"]]],
      [3, [["break", "black"]]],
      [4, [["redDie"]]],
      [5, [["black", "opening"]]],
      [6, [["reroll", "burden"]]],
      [7, [["reroll"]]],
    ],
    dreamwalker: [
      [1, [["break"], ["opening"]]],
      [2, [["reroll"]]],
      [3, [["break"], ["opening"]]],
      [4, [["pushback"], ["reroll"]]],
      [5, [["redDie"]]],
      [6, [["break"], ["opening"]]],
    ],
    gamechanger: [
      [1, [["break", "opening"], ["reroll"]]],
      [2, [["despairElation"], ["ambrosiaElation"]]],
      [3, [["break"], ["opening", "reroll"]]],
      [4, [["redDie"]]],
      [5, [["break"], ["reroll2"]]],
      [6, [["replaceBp"]]],
      [7, [["break", "reroll"]]],
    ],
    logicbreaker: [
      [1, [["overbreak", "reroll"]]],
      [2, [["opening"], ["overbreak"]]],
      [3, [["overbreak", "reroll"]]],
      [4, [["despairElation"], ["ambrosiaElation"], ["ignoreCumbersome"]]],
      [5, [["redDie"]]],
      [6, [["overbreak", "reroll"]]],
      [7, [["despairElation"], ["ambrosiaElation"], ["overbreak"]]],
    ],
    tt_earthshaker: [
      [1, [["reroll"]]],
      [2, [["break", "opening"]]],
      [3, [["provoke"], ["reroll"]]],
      [4, [["break", "opening"]]],
      [5, [["redDie"]]],
      [6, [["diversion"]]],
      [7, [["opening", "reroll"]]],
    ],
    tt_mazerunner: [
      [1, [["opening", "reposition"]]],
      [2, [["break", "vault"]]],
      [3, [["reroll", "motivate"]]],
      [4, [["opening", "reposition"]]],
      [5, [["break", "motivate"], ["reroll"]]],
      [6, [["redDie"]]],
      [7, [["opening"], ["break"]]],
    ],
  };
  const labels = {
    opening: "伺机 1",
    break: "破势 1",
    diversion: "分神 1",
    reroll: "威力重掷 1",
    reroll2: "威力重掷 2",
    pushback: "推斥 1",
    redDie: "额外红色威力骰 1",
    reposition: "走位 1",
    vault: "腾跃",
    motivate: "鼓动 1",
    black: "Black 1",
    retain: "保留伺机或破势标记 1",
    retain2: "保留伺机或破势标记 2",
    retainAny: "保留任意克拉托斯标记 1",
    burden: "Burden 1",
    overbreak: "过量破势 1",
    despairElation: "振奋 1（弃除绝望）",
    ambrosiaElation: "振奋 1（弃除神浆）",
    ignoreCumbersome: "忽略沉重",
    replaceBp: "弃除当前部位牌并揭示下一张",
    provoke: "挑衅",
  };
  const icons = {
    opening: 'kratos-abilities/opening.png', break: 'kratos-abilities/break.png',
    reroll: 'kratos-abilities/reroll.png', pushback: 'kratos-abilities/pushback.png',
    redDie: 'kratos-abilities/redDie.png', retain: 'kratos-abilities/retain.png',
    black: 'kratos-abilities/black.png', retainAny: 'kratos-abilities/retainAny.png',
    reposition: 'kratos-abilities/reposition.png', burden: 'kratos-abilities/burden.png',
    diversion: 'battle-markers/diversion.webp', motivate: 'kratos-abilities/motivate.png',
    vault: 'kratos-abilities/vault.png',
  };

  // Use unnumbered UI symbols where a matching card glyph is unavailable.
  const glyphs = {
    reroll2: '↻', retain2: '↶', overbreak: '⇊', despairElation: '↑',
    ambrosiaElation: '↑', ignoreCumbersome: '⊘', replaceBp: '⇄', provoke: '◎',
  };

  function forTitan(titan, kit, cycle) {
    const gear = inventory || window.ATO_GEAR_INVENTORY;
    if (!titan) return null;
    // Current records have one explicit Kratos slot. Preserve catalog order for old battle snapshots.
    const explicit = Object.hasOwn(titan, 'kratosPatternId') || Object.hasOwn(kit || {}, 'kratosPatternId');
    const patterns = explicit ? gear.loadoutPatterns(titan, kit, cycle)
      : gear.TITAN_PATTERNS.filter(item => titan.patternIds?.includes(item.id));
    const pattern = patterns.find(item => !item.track && Object.hasOwn(tables, item.id));
    const type = gear.titanType(titan)?.id;
    const base = type === 'spartan-dreamwalker' ? 'BW0974' : type;
    const id = pattern?.id || base;
    const rows = tables[id];
    return rows ? { id, rows, name: pattern?.name || gear.titanLabel(titan), source: pattern ? '样式' : '泰坦底表' } : null;
  }

  function forHero(hero) {
    const titan = hero?.titan;
    if (!titan) return null;
    const available = titan.patternIds?.filter(id => hero.patternCards?.[id] !== 'discarded');
    const live = { ...titan, patternIds: available };
    if (hero.patternCards?.[live.kratosPatternId] === 'discarded') live.kratosPatternId = '';
    return forTitan(live);
  }

  function preview(table, rage) {
    const escape = globalThis.window?.ATO_HERO_CATALOG?.escape || (value => String(value).replace(/[&<>"']/g,
      char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]));
    if (!table) return '<p class="titan-fitting-kratos">克拉托斯表尚无录入，请核对牌面。</p>';
    const hasRage = Number.isFinite(rage);
    const rows = table.rows.map(([threshold, choices]) => '<li>' + (hasRage && threshold <= rage ? '<strong>已解锁</strong> · ' : '')
      + '怒气 ' + threshold + ' · ' + choices.map(effects => effects.map(effect => labels[effect]).join(' + ')).join(' 或 ') + '</li>').join('');
    return '<details class="titan-fitting-kratos"><summary>克拉托斯表 · ' + escape(table.source + ' · ' + table.name)
      + (hasRage ? ' · 怒气 ' + rage : '') + '</summary><ul>' + rows + '</ul></details>';
  }

  function movementEffect(effects) {
    if (effects?.length !== 2) return null;
    if (effects[0] === "opening" && effects[1] === "reposition") return "reposition";
    if (effects[0] === "break" && effects[1] === "vault") return "vault";
    return null;
  }

  function destinations(room, seat, effect, terrain, los) {
    const board = room.board;
    const pieces = board?.map?.pieces;
    const from = pieces?.titans?.[seat];
    if (!from || !pieces.apostle || !terrain || !los || room.heroes[seat].condition === "down"
      || ["titanMoves", "abilityTitanMoves", "forcedTitanMoves"].some(key => board[key]?.[seat])) return [];
    const deadSeats = room.heroes.flatMap((hero, index) => hero.condition === "dead" ? [index] : []);
    const directions = [[0, 1, "上"], [1, 0, "右"], [0, -1, "下"], [-1, 0, "左"]];
    if (effect === "reposition") {
      const overlay = los.buildLosOverlay(board.map, { active:true, mode:"titan-move", selectedTitan:seat, moveSpeed:1 },
        terrain, board.apostle, { level:board.level, deadSeats });
      return directions.map(([dx, dy, label]) => ({ column:from.column + dx, row:from.row + dy, label }))
        .filter(point => los.titanMoveRoute(overlay, point));
    }
    if (effect !== "vault") return [];
    const size = terrain.getApostleProfile(board.apostle, board.level)?.size;
    if (!size) return [];
    const cells = los.losSourceCells(pieces.apostle, size);
    const onBoss = (c, r) => cells.some(cell => cell.c === c && cell.r === r);
    return directions.flatMap(([dx, dy, label]) => {
      let column = from.column + dx, row = from.row + dy;
      if (!onBoss(column, row)) return [];
      while (onBoss(column, row)) { column += dx; row += dy; }
      if (column < 1 || column > los.COLUMNS || row < 1 || row > los.ROWS
        || pieces.titans.some((t, i) => t && !deadSeats.includes(i) && t.column === column && t.row === row)
        || board.map.terrain.some(tile => {
          const def = terrain.catalog[tile.name];
          return def && los.footprintCells(tile, def.width, def.height, terrain.getTileLosData(tile).cells)
            .some(cell => cell.c === column && cell.r === row);
        })) return [];
      return [{ column, row, label }];
    });
  }

  function markerPlacement(effects) {
    if (movementEffect(effects)) return { [effects[0]]:1 };
    // These unconditional effects place one marker during the second ability window.
    if (!effects?.length || effects.some(effect => !["opening", "break", "diversion"].includes(effect))) return null;
    const counts = {};
    for (const effect of effects) counts[effect] = (counts[effect] || 0) + 1;
    return counts;
  }

  const api = { forTitan, forHero, preview, markerPlacement, movementEffect, destinations, labels, icons, glyphs };
  if (inventory) module.exports = api;
  else window.ATO_KRATOS_TABLES = api;
})();
