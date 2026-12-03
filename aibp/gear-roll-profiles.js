(() => {
  // Visible weapon stat columns. Each profile lists attack dice, power per hit, then unconditional bonus.
  // In power expressions, r/b/w are die colors and + is one raw power. Omitted power uses the card itself.
  const weapons = {
    AJ0156: [2, "r"],
    AJ0163: [2, "r"],
    AJ0167: [2, "r"],
    AJ0169: [3, "r"],
    AJ0171: [1, "rr"],
    AJ0173: [1, "rr"],
    AJ0175: [2, "r"],
    AJ0177: [3, "r"],
    AJ0179: [1, "rb"],
    AJ0181: [2, "rr"],
    AJ0183: [1, "rb"],
    AJ0185: [2, "r"],
    AJ0187: [2, "b"],
    AJ0189: [1, "b"],
    AJ0191: [2, "r"],
    AJ0193: [3, "r"],
    AJ0195: [1, "bb"],
    AJ0197: [3, "r"],
    AJ0211: [2, "r"],
    AJ0213: [1, "rrr"],
    AJ0222: [1, "rb"],
    AJ0224: [4, "r"],
    AJ0226: [3, "r"],
    AJ0228: [1, "rbb"],
    AJ0230: [2, "b", "r"],
    AJ0245: [3, "r"],
    AJ0247: [2, "r", "r"],
    AJ0249: [2, "rr"],
    AJ0251: [2, "b"],
    AJ0253: [3, "r"],
    AJ0254: [2, "b", "b"],
    AJ0255: [1, "bb", "r"],
    AJ0256: [4, "r"],
    AJ0257: [2, "b"],
    AJ0258: [2, "rr"],
    AJ0259: [1, "bb"],
    AJ0268: [1, "rrrr"],
    AJ0270: [2, "r"],
    AJ0273: [3, "r", "r"],
    AJ0279: [1, "rb"],
    BJ0829: [2, "r"],
    BJ0835: [1, "rb"],
    BJ0837: [1, "rrr"],
    BJ0839: [1, "rr"],
    BJ0858: [2, "b", "r"],
    BJ0859: [2, "b", "r+"],
    BJ0860: [3, "r"],
    BJ0862: [3, "r"],
    BJ0864: [1, "rb"],
    BJ0871: [4, "r"],
    BJ0873: [2, "rr"],
    BJ0875: [1, "bw"],
    BJ0879: [1, "rrb"],
    BJ0881: [4, "r"],
    BJ0883: [1, "rrr"],
    BJ0900: [2],
    BJ0901: [2],
    BJ0902: [2, "r", "b"],
    BJ0903: [2, "b"],
    BJ0904: [2, "r", "b"],
    BJ0905: [2],
    BJ0907: [4, "r"],
    BJ0910: [1, "bw"],
    BJ0913: [3, "r"],
    BJ0915: [3, "r"],
    BJ0921: [1, "bb"],
    BJ0923: [3, "r", "r"],
    BJ0925: [3, "r"],
    BJ0927: [1, "bb"],
    BJ0928: [1, "bb"],
    BJ0930: [3, "r", "+"],
    BJ0932: [3],
    BJ0934: [1, "rrrr"],
    BJ0936: [1, "bb"],
    BJ0937: [1, "bb"],
    BJ0938: [2],
    BJ0939: [3, "b"],
    BJ0940: [1, "rb"],
    BJ0941: [1, "rb"],
    BJ0942: [2, "b", "r"],
    BJ0945: [3, "r", "+"],
    BJ0946: [1],
    BJ0957: [1, "bb"],
    BJ0958: [1, "rrb"],
    BJ0959: [2, "w", "+"],
    BJ0960: [1, "b", "rr"],
    BJ0961: [1, "rrr"],
    BJ0964: [3, "r", "+"],
    BJ0968: [2, "b", "r+"],
    BJ0970: [3, "b", "+"],
    BJ0971: [3, "b", "++"],
    CJ1389: [1, "rr", "+"],
    CJ1391: [1, "rb", "+"],
    CJ1393: [2],
    CJ1395: [4],
    CJ1397: [3, "r", "+"],
    CJ1399: [2, "r"],
    CJ1407: [3, "r"],
    CJ1421: [4, "r"],
    CJ1423: [4, "r"],
    CJ1425: [1, "bb", "+"],
    CJ1427: [4, "r"],
    CJ1429: [2, "r", "r+"],
    CJ1431: [4, "r"],
    CJ1433: [1, "bb"],
    CJ1435: [1, "rrr", "+"],
    CJ1468: [2, "b", "+"],
    CJ1470: [1, "bb", "+"],
    CJ1472: [1, "bw"],
    CJ1474: [2, "b", "r"],
    CJ1481: [1, "bbb"],
    CJ1482: [2, "rr"],
    CJ1483: [4, "r", "+"],
    CJ1484: [2, "b", "b"],
    CJ1486: [1, "ww"],
    CJ1487: [3, "b"],
    CJ1491: [1, "bw", "+"],
    CJ1494: [4, "r", "+"],
    CJ1498: [5, "r"],
    CJ1500: [2, "b", "+"],
    CJ1503: [2, "b", "r+"],
    CJ1504: [2, "b", "b+"],
    CJ1505: [2, "b", "w+"],
    CJ1510: [2, "rr", "r"],
    CJ1512: [1, "wrb"],
    CJ1514: [1, "bbrr"],
    CJ1518: [4],
    CJ1523: [2, "w"],
    CJ1525: [1, "ww", "+"],
    CJ1528: [1, "bbb"],
    CJ1529: [1, "wb"],
    CJ1532: [2, "w"],
    CJ1535: [3, "b"],
    CJ1539: [1, "bbr", "+"],
    CJ1546: [3, "w"],
    DJ2225: [2, "r"],
    DJ2229: [1, "rr", "+"],
    DJ2231: [1, "rb", "+"],
    DJ2233: [3, "r"],
    DJ2235: [3, "b"],
    DJ2237: [2, "r"],
    DJ2239: [3, "r", "+"],
    DJ2241: [4, "r"],
    DJ2243: [2, "b"],
    DJ2253: [3, "r", "+"],
    DJ2267: [4, "r"],
    DJ2269: [5, "r"],
    DJ2271: [2, "r", "++"],
    DJ2272: [2, "rr"],
    DJ2284: [3, "r", "r"],
    DJ2298: [2, "rb"],
    DJ2299: [1, "rw", "++"],
    DJ2304: [2, "b", "r+"],
    DJ2306: [3, "r", "b"],
    DJ2308: [2, "b", "+"],
    DJ2309: [2, "r", "r"],
    DJ2322: [1, "bw", "+"],
    DJ2323: [4, "r", "+"],
    DJ2324: [3, "r"],
    DJ2325: [1, "ww"],
    DJ2326: [2],
    DJ2327: [1, "rrrrrr"],
    DJ2328: [4, "r", "b"],
    DJ2329: [1, "b"],
    DJ2330: [4, "r", "+"],
    DJ2335: [4, "r", "r"],
    DJ2336: [2, "w"],
    DJ2337: [3, "b", "+"],
    DJ2338: [2, "r", "r"],
    DJ2339: [3, "rr"],
    DJ2340: [2, "rb"],
    DJ2348: [4],
    DJ2349: [2, "w"],
    DJ2350: [3, "r", "b+"],
    DJ2371: [3, "rr", "r"],
    DJ2372: [3, "r", "++"],
    DJ2376: [2, "w"],
    DJ2378: [1, "ww", "+"],
    DJ2379: [1, "ww", "+"],
    EJ2795: [1, "rrrr", "+"],
    EJ2797: [1, "rrr", "r+"],
    EJ2799: [3, "r", "+"],
    EJ2801: [3, "b", "+"],
    EJ2803: [3, "r", "rr"],
    EJ2806: [2, "rr"],
    EJ2807: [1, "brr"],
    EJ2809: [5, "r"],
    EJ2819: [2, "r", "b+"],
    EJ2833: [3, "b", "+"],
    EJ2835: [2, "w"],
    EJ2837: [1, "w", "+++"],
    EJ2838: [2, "rr", "+"],
    EJ2850: [4, "r", "r"],
    EJ2868: [1, "brr"],
    EJ2870: [5, "r", "+"],
    EJ2876: [1, "bw", "+"],
    EJ2878: [1, "rrrr", "b"],
    EJ2880: [3, "r", "++"],
    EJ2882: [2, "b", "b"],
    EJ2908: [3, "r"],
    EJ2912: [3, "b", "+"],
    EJ2914: [4, "r", "b"],
    EJ2918: [2, "r"],
    EJ2922: [5, "r"],
    EJ2924: [2, "b"],
    EJ2926: [1, "wwb", "++"],
    EJ2928: [3, "rr", "++"],
    EJ2930: [6, "r", "++"],
    EJ2932: [2, "w", "+"],
    EJ2934: [3, "r", "w+"],
    EJ2936: [2, "b", "w"],
    EJ2946: [1, "bbrr", "w"],
    EJ2948: [2, "b", "w"],
    EJ2950: [2, "b", "b++"],
    EJ2979: [3, "r", "w"],
    EJ2980: [2, "b", "w+"],
    EJ2986: [6, "r", "++"],
    EJ2991: [3, "w", "w"],
  };
  // Search index of printed defense keywords. Check activation costs and thresholds on the shown card.
  const defenseKeywords = {
    AJ0165: ["加固 1"],
    AJ0167: ["格挡 1"],
    AJ0209: ["加固 1", "加固 2"],
    AJ0211: ["格挡 1"],
    AJ0220: ["加固 1"],
    AJ0222: ["格挡 1"],
    AJ0257: ["格挡 1"],
    AJ0270: ["格挡 1"],
    AJ0271: ["加固 2"],
    BJ0829: ["格挡 1"],
    BJ0862: ["格挡 1"],
    BJ0877: ["加固 1"],
    BJ0887: ["加固 1"],
    BJ0913: ["格挡 1"],
    BJ0946: ["格挡 1"],
    CJ1395: ["格挡 1"],
    CJ1407: ["格挡 1"],
    CJ1423: ["格挡 1"],
    CJ1468: ["格挡 1"],
    CJ1488: ["加固 1"],
    CJ1490: ["格挡 1"],
    CJ1491: ["格挡 1"],
    CJ1494: ["格挡 1"],
    CJ1523: ["格挡 1"],
    CJ1535: ["格挡 1"],
    CJ1539: ["格挡 1"],
    DJ2251: ["加固 1"],
    DJ2253: ["格挡 1"],
    DJ2267: ["格挡 1"],
    DJ2284: ["格挡 1"],
    DJ2313: ["加固 2"],
    DJ2323: ["格挡 1"],
    DJ2326: ["格挡 1"],
    DJ2373: ["加固 2"],
    DJ2376: ["格挡 1"],
    EJ2819: ["格挡 1"],
    EJ2831: ["加固 X"],
    EJ2848: ["格挡 1"],
    EJ2850: ["格挡 1"],
    EJ2950: ["格挡 1"],
    EJ2954: ["Mortal Reinforce 1"],
  };

  function power(primary, bonus, hits, titanDice = {}) {
    const totals = { red: 0, black: 0, white: 0, raw: 0 };
    const kinds = { r: 'red', b: 'black', w: 'white', '+': 'raw' };
    for (const glyph of primary) totals[kinds[glyph]] += hits;
    if (hits > 0) {
      for (const glyph of bonus) totals[kinds[glyph]]++;
      for (const kind of ['red', 'black', 'white']) totals[kind] += titanDice[kind] || 0;
    }
    return totals;
  }

  // Printed base ranges, transcribed from the available card faces. Gear IDs
  // without a verified face (including separate ascended IDs) stay player-entered.
  const melee = new Set([
    "AJ0156", "AJ0163", "AJ0167", "AJ0169", "AJ0171", "AJ0173", "AJ0175", "AJ0177", "AJ0179",
    "AJ0181", "AJ0183", "AJ0185", "AJ0187", "AJ0211", "AJ0213", "AJ0222", "AJ0224", "AJ0226",
    "AJ0228", "AJ0230", "AJ0245", "AJ0255", "AJ0257", "AJ0258", "AJ0259", "AJ0268", "AJ0270",
    "BJ0829", "BJ0835", "BJ0837", "BJ0839", "BJ0858", "BJ0860", "BJ0862",
    "BJ0871", "BJ0875", "BJ0879", "BJ0881", "BJ0883", "BJ0900", "BJ0902", "BJ0904", "BJ0905",
    "BJ0907", "BJ0910", "BJ0913", "BJ0915", "BJ0921", "BJ0925", "BJ0927", "BJ0932", "BJ0934",
    "BJ0936", "BJ0937", "BJ0938", "BJ0940", "BJ0941", "BJ0942", "BJ0946",
    "BJ0957", "BJ0958", "BJ0959", "BJ0960", "BJ0961", "BJ0963", "BJ0970", "CJ1389",
    "CJ1391", "CJ1393", "CJ1395", "CJ1407", "CJ1421", "CJ1423", "CJ1429", "CJ1431", "CJ1435",
    "CJ1468", "CJ1472", "CJ1474", "CJ1481", "CJ1486", "CJ1487", "CJ1491", "CJ1494", "CJ1498",
    "CJ1500", "CJ1503", "CJ1504", "CJ1505", "CJ1512", "CJ1523", "CJ1525", "CJ1528", "CJ1529",
    "CJ1532", "CJ1535", "CJ1539", "CJ1546", "DJ2225", "DJ2229", "DJ2231", "DJ2235", "DJ2237",
    "DJ2253", "DJ2267", "DJ2269", "DJ2271", "DJ2304", "DJ2306", "DJ2308", "DJ2322", "DJ2323",
    "DJ2324", "DJ2326", "DJ2327", "DJ2328", "DJ2329", "DJ2336", "DJ2337", "DJ2338", "DJ2349",
    "DJ2372", "DJ2376", "DJ2378", "DJ2379", "EJ2795", "EJ2801", "EJ2803", "EJ2819", "EJ2833",
    "EJ2835", "EJ2837", "EJ2850", "EJ2868", "EJ2870", "EJ2876", "EJ2878", "EJ2880", "EJ2890",
    "EJ2914", "EJ2922", "EJ2926", "EJ2930", "EJ2932", "EJ2934", "EJ2948", "EJ2950", "EJ2986",
  ]);
  // Some older faces print Reach as 延伸. The room uses the official term 远触.
  const reach = {
    AJ0193: 2, AJ0195: 2, AJ0197: 2, AJ0247: 2, AJ0253: 2, AJ0254: 2, AJ0256: 2, AJ0273: 2,
    BJ0859: 2, BJ0873: 2, BJ0901: 2, BJ0923: 2, BJ0928: 2, BJ0939: 2, BJ0945: 2, BJ0968: 3,
    BJ0971: 2, CJ1397: 2, CJ1425: 2, CJ1470: 2, CJ1482: 2, CJ1510: 2, CJ1518: 2, DJ2233: 2,
    DJ2239: 2, DJ2298: 2, DJ2339: 2, DJ2348: 2, DJ2350: 2, DJ2371: 3, EJ2797: 2, EJ2799: 2,
    EJ2908: 3, EJ2912: 2, EJ2918: 3, EJ2979: 2, EJ2980: 3, EJ2991: 2,
  };
  const ranged = {
    AJ0189: [4, 6], AJ0191: [2, 4], AJ0249: [2, 4], AJ0251: [3, 5], AJ0279: [2, 4], BJ0864: [2, 4],
    BJ0903: [4, 7], BJ0930: [2, 3], BJ0964: [2, 3], CJ1399: [2, 5], CJ1427: [2, 5], CJ1433: [2, 4],
    CJ1483: [2, 3], CJ1484: [3, 5], CJ1514: [2, 3], DJ2241: [2, 5], DJ2243: [2, 3], DJ2272: [3, 6],
    DJ2284: [2, 4], DJ2299: [2, 4], DJ2309: [4, 6], DJ2325: [5, 10], DJ2330: [3, 6], DJ2335: [2, 3],
    DJ2340: [2, 4], EJ2806: [3, 4], EJ2807: [2, 5], EJ2809: [3, 3], EJ2838: [3, 8], EJ2858: [1, 4],
    EJ2882: [2, 5], EJ2924: [4, 6], EJ2928: [3, 4], EJ2936: [4, 6], EJ2946: [2, 3], EJ2952: [1, 6],
  };
  // These printed bonuses change range only after a card condition or cost.
  const conditionalMax = { CJ1399: 6, CJ1427: 6, DJ2241: 6, EJ2799: 3 };

  function printedRange(id) {
    if (melee.has(id)) return { kind: "melee", min: 1, max: 1 };
    if (Object.hasOwn(reach, id)) return { kind: "reach", min: 1, max: reach[id] };
    if (Object.hasOwn(ranged, id)) {
      const [min, max] = ranged[id];
      return { kind: "ranged", min, max, ...(id === "BJ0864" && { adjacentMelee: true }) };
    }
    return null;
  }

  function canAdjustRange(id) {
    return !printedRange(id) || id === "EJ2807" || id === "DJ2350" || Object.hasOwn(conditionalMax, id);
  }

  function range(id, submitted) {
    const printed = printedRange(id);
    const adjusted = manualRange(submitted);
    if (!printed || id === "EJ2807" && adjusted?.kind === "melee") return adjusted;
    if (adjusted?.kind === printed.kind && adjusted.min === printed.min
        && (adjusted.max === conditionalMax[id] || id === "DJ2350" && adjusted.max >= printed.max)) return adjusted;
    return printed;
  }

  function manualRange(value) {
    if (!value || !["melee", "reach", "ranged"].includes(value.kind)
        || !Number.isInteger(value.min) || !Number.isInteger(value.max) || value.max > 32) return null;
    const { kind, min, max } = value;
    const valid = kind === "melee" ? min === 1 && max === 1
      : kind === "reach" ? min === 1 && max >= 1 : min >= 1 && max >= min;
    return valid ? { kind, min, max } : null;
  }

  // Values and conditions verified against the printed faces, separate from the generic definitions.
  const fittingCardKeywords = {
    AJ0177: [
      { word: "Reposition", value: 2 },
      { word: "Reposition", value: 4, condition: "凶险 5+ 时取代走位 2" },
      { word: "Opening", condition: "X 等于本次攻击投掷的命中数" },
    ],
    AJ0209: [
      { word: "Tumble" },
      { word: "Reinforce", value: 1, condition: "获得 1 命运" },
      { word: "Reinforce", value: 2, condition: "凶险 8+ 时取代加固 1，仍需获得 1 命运" },
      { word: "Second Chance", condition: "获得 1 命运并弃除本卡" },
    ],
    AJ0241: [{ word: "Lifeline", condition: "获得 1 命运并弃除本卡" }],
    AJ0273: [{ word: "Reposition", value: 2 }, { word: "Carving", value: 1 }],
  };

  function fittingKeywords(id) {
    const stats = printedRange(id);
    const reach = stats?.kind === "reach" ? [{ word: "Reach", value: stats.max }] : [];
    return [...reach, ...(Object.hasOwn(fittingCardKeywords, id) ? fittingCardKeywords[id] : [])];
  }

  // Window-specific text from the printed equipment faces, keyed by the declared weapon.
  const attackWindows = {
    AJ0169: { second:"伺机 1、走位 2" },
    AJ0171: { second:"破势 1" }, AJ0173: { second:"走位 1" },
    AJ0175: { first:"牺牲 · 可获得 1 凶险，放置 1 破势" },
    AJ0177: { second:"走位 2（凶险 5+ 时改为 4）、伺机 X（X 为命中数）" },
    AJ0179: { second:"破势 1" },
    AJ0183: { first:"自动破势 2", second:"破势 2；造成伤口时横置沉重武器" },
    AJ0185: { first:"牺牲 · 可获得 1 凶险，放置 1 破势", second:"伺机 1" },
    AJ0187: { first:"凶险 6+ 时自动破势 1" },
    AJ0189: { second:"造成伤口时横置沉重武器" },
    AJ0191: { second:"造成伤口时横置沉重武器" },
    AJ0193: { first:"凶险 6+ 时可用聚焦 · 获得 1 命运，持有首要目标时本次攻击加 1 红威力骰" },
    AJ0195: { second:"凶险 5+ 时分神" },
    AJ0197: { second:"走位 1；凶险 5+ 时伺机 2" },
    AJ0224: { second:"破势 1" }, AJ0226: { second:"破势 1" },
    AJ0230: { first:"自动破势 1", second:"造成伤口时横置沉重武器" },
    AJ0273: { second:"走位 2" },
  };
  const firstWeaponEffects = {
    AJ0175: { dangerCost: 1, breaks: 1 }, AJ0185: { dangerCost: 1, breaks: 1 },
    AJ0183: { breaks: 2 }, AJ0187: { minDanger: 6, breaks: 1 }, AJ0230: { breaks: 1 },
    AJ0193: { minDanger: 6, focus: true },
  };
  function weaponReposition(weapon, danger) {
    if (weapon === 'AJ0177' && danger >= 5) return 4;
    return ({ AJ0169:2, AJ0173:1, AJ0177:2, AJ0197:1, AJ0273:2 })[weapon] || 0;
  }

  function weaponMoveRoutes(room, seat, attack, terrain, los) {
    const board = room.board, hero = room.heroes[seat];
    const speed = weaponReposition(attack?.weapon, hero?.stats.danger);
    const from = board?.map.pieces.titans[seat];
    if (!speed || !from || attack.stage !== 'second' || attack.weaponMove || !terrain || !los
      || ['dead','down'].includes(hero.condition) || ['titanMoves','abilityTitanMoves','forcedTitanMoves'].some(k => board[k]?.[seat])) return [];
    const deadSeats = room.heroes.flatMap((h, i) => h.condition === 'dead' ? [i] : []);
    const overlay = los.buildLosOverlay(board.map, {active:true, mode:'titan-move', selectedTitan:seat, moveSpeed:speed},
      terrain, board.apostle, {level:board.level, deadSeats});
    const routes = [];
    for (let row = Math.max(1, from.row-speed); row <= Math.min(los.ROWS, from.row+speed); row++) {
      for (let column = Math.max(1, from.column-speed); column <= Math.min(los.COLUMNS, from.column+speed); column++) {
        const route = los.titanMoveRoute(overlay, {column, row});
        if (route) routes.push(route);
      }
    }
    return routes.sort((a,b) => a.length-b.length);
  }
  // Only abilities bearing the reaction symbol (including danger unlocks) belong here.
  const reflex = { name:"反射", family:"反射", effect:"移动最多 1 格" };
  const reactions = {
    AJ0199:[reflex], AJ0211:[reflex],
    AJ0237:[reflex, { name:"跨越地形", effect:"移动时将一块可通行地形视为 1 格", danger:7 }],
    AJ0261:[{ name:"高级反射", family:"反射", effect:"移动最多 2 格" }],
    AJ0262:[{ name:"随行移动", effect:"沿骇物移动方向直线移动 3 格", nonTargetAi:true }],
    AJ0269:[{ name:"挑衅", effect:"使用本卡的挑衅能力", danger:6 }],
    AJ0275:[{ name:"慰藉", effect:"弃除自己或相邻泰坦的 1 张心灵状态牌或 1 个绝望标记", danger:7 }],
  };
  const defenseTriggers = {
    AJ0163:["关键闪避时 · 放置 2 伺机"],
    AJ0211:["完全闪避时 · 对骇物击退 2", "凶险 5+ 且关键闪避时 · 放置 2 破势或 2 伺机"],
    AJ0222:["受到击退时 · 减少 1 格", "凶险 6+ 且关键闪避时 · 获得固守至指令技结束"],
    AJ0215:["受到击退时 · 可获得 1 命运，减少最多 3 格击退"],
    AJ0220:["关键闪避时 · 获得稳固至指令技结束"],
  };

  function reactionReason(ability, room, seat) {
    const window = room.turn?.responseWindow;
    if (!window || window.seat !== seat) return "等待响应窗口";
    if (ability.nonTargetAi && (window.kind !== "ai" || room.turn.aiSignatureId
      || room.turn.aiGuide === "hope-resolve" || room.turn.aiTarget === seat)) return "仅指令技结算时的非目标泰坦可用";
    if ((room.heroes[seat]?.stats?.danger || 0) < (ability.danger || 0)) return "需要凶险 " + ability.danger + "+";
    if (window.used.some(entry => entry.seat === seat && entry.key === (ability.family || ability.name))) return "本窗口已使用";
    return "";
  }
  const api = { firstWeaponEffects, weaponReposition, weaponMoveRoutes, attackWindows, reactions, reactionReason, defenseTriggers, weapons, defenseKeywords, power, range, canAdjustRange, manualRange, fittingKeywords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.ATO_GEAR_ROLL_PROFILES = api;
})();
