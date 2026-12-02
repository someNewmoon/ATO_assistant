(function (root) {
  'use strict';

  // Ordered target clauses extracted from the Cycle I Chinese card faces.
  // Range for ordinary attacks, plus reviewed Temenos diagram shapes.
  const rules = [
    {"text": "前方范围内最近的泰坦", "kind": "titan", "filters": ["front", "range"], "rank": "closest"},
    {"text": "视线内最近的泰坦", "kind": "titan", "filters": ["visible"], "rank": "closest"},
    {"text": "不在迷宫板块上的所有泰坦", "kind": "multiple", "filters": ["off-maze"]},
    {"text": "无目标：执行招牌技", "kind": "signature"},
    {"text": "迷宫板块上的所有泰坦", "kind": "multiple", "filters": ["on-maze"]},
    {"text": "有利位置上的泰坦", "kind": "manual"},
    {"text": "范围内的首要目标", "kind": "titan", "filters": ["range", "priority"]},
    {"text": "范围内不在前方的最远泰坦", "kind": "titan", "filters": ["range", "not-front"], "rank": "furthest"},
    {"text": "范围内最远的泰坦", "kind": "titan", "filters": ["range"], "rank": "furthest"},
    {"text": "区域 3", "kind": "zone"},
    {"text": "所有相邻泰坦", "kind": "multiple", "filters": ["adjacent"]},
    {"text": "区域 2", "kind": "zone"},
    {"text": "视线内的首要目标", "kind": "titan", "filters": ["visible", "priority"]},
    {"text": "视野盲区中的泰坦", "kind": "titan", "filters": ["blind"]},
    {"text": "视线内范围内最近的泰坦", "kind": "titan", "filters": ["visible", "range"], "rank": "closest"},
    {"text": "视线内范围内的首要目标", "kind": "titan", "filters": ["visible", "range", "priority"]},
    {"text": "前方范围内最远的泰坦", "kind": "titan", "filters": ["front", "range"], "rank": "furthest"},
    {"text": "视线内范围内最远的泰坦", "kind": "titan", "filters": ["visible", "range"], "rank": "furthest"},
    {"text": "最近的泰坦", "kind": "titan", "rank": "closest"},
    {"text": "前方最远的泰坦", "kind": "titan", "filters": ["front"], "rank": "furthest"},
    {"text": "视线内最远的泰坦", "kind": "titan", "filters": ["visible"], "rank": "furthest"},
    {"text": "前方范围内最近且被击倒的泰坦", "kind": "titan", "filters": ["front", "range", "down"], "rank": "closest"},
    {"text": "首要目标", "kind": "titan", "filters": ["priority"]},
    {"text": "范围内最近且被击倒的泰坦", "kind": "titan", "filters": ["range", "down"], "rank": "closest"},
  ];
  const cards = {
    ALPHA_TEMENOS_AI_III_001: [null, [0, 1]],
    ALPHA_TEMENOS_AI_III_002: [null, [2, 3]],
    ALPHA_TEMENOS_AI_III_003: [null, [0, 1, 3]],
    ALPHA_TEMENOS_AI_III_004: [null, [4, 3]],
    ALPHA_TEMENOS_AI_III_005: [null, [0, 1]],
    ALPHA_TEMENOS_AI_III_006: [1, [5, 6, 0, 1]],
    ALPHA_TEMENOS_AI_II_001: [1, [5, 6, 0, 1]],
    ALPHA_TEMENOS_AI_II_002: [1, [5, 6, 0, 1]],
    ALPHA_TEMENOS_AI_II_003: [null, [0, 1]],
    ALPHA_TEMENOS_AI_II_004: [null, [0, 1]],
    ALPHA_TEMENOS_AI_II_005: [null, [4, 3]],
    ALPHA_TEMENOS_AI_II_006: [1, [6, 0]],
    ALPHA_TEMENOS_AI_I_001: [null, [0, 1]],
    ALPHA_TEMENOS_AI_I_002: [null, [0, 1]],
    ALPHA_TEMENOS_AI_I_003: [null, [6, 0, 1]],
    ALPHA_TEMENOS_AI_I_004: [1, [5, 0, 1]],
    ALPHA_TEMENOS_AI_I_005: [null, [0, 1]],
    ALPHA_TEMENOS_AI_I_006: [1, [6, 0, 1]],
    ALPHA_TEMENOS_SIGNATURE_X_001: [1, [7, 8, 5, 1]],
    HEKATON_AI_III_001: [1, [6, 0, 1]],
    HEKATON_AI_III_002: [1, [6, 0, 1]],
    HEKATON_AI_III_003: [1, [6, 0, 1]],
    HEKATON_AI_III_004: [1, [0, 1]],
    HEKATON_AI_III_005: [1, [0, 1]],
    HEKATON_AI_III_006: [null, [9]],
    HEKATON_AI_II_001: [1, [10, 3]],
    HEKATON_AI_II_002: [1, [6, 0, 1]],
    HEKATON_AI_II_003: [null, [11]],
    HEKATON_AI_II_004: [1, [6, 0, 1]],
    HEKATON_AI_II_005: [1, [0, 1]],
    HEKATON_AI_II_006: [1, [6, 0, 1]],
    HEKATON_AI_I_001: [1, [0, 1]],
    HEKATON_AI_I_002: [1, [0, 1]],
    HEKATON_AI_I_003: [1, [0, 1]],
    HEKATON_AI_I_004: [1, [0, 1]],
    HEKATON_AI_I_005: [1, [0, 1]],
    HEKATON_AI_I_006: [1, [6, 0, 1]],
    HEKATON_SIGNATURE_X_001: [1, [0, 1]],
    HERMESIAN_PURSUER_AI_III_001: [null, [11]],
    HERMESIAN_PURSUER_AI_III_002: [null, [12, 1]],
    HERMESIAN_PURSUER_AI_III_003: [1, [13, 14]],
    HERMESIAN_PURSUER_AI_III_004: [1, [13, 15, 14]],
    HERMESIAN_PURSUER_AI_III_005: [null, [6, 0, 1]],
    HERMESIAN_PURSUER_AI_III_006: [1, [6, 0, 14]],
    HERMESIAN_PURSUER_AI_II_001: [1, [6, 0, 14]],
    HERMESIAN_PURSUER_AI_II_002: [1, [13, 0, 14]],
    HERMESIAN_PURSUER_AI_II_003: [null, [12, 1]],
    HERMESIAN_PURSUER_AI_II_004: [null, [11]],
    HERMESIAN_PURSUER_AI_II_005: [null, [16, 17]],
    HERMESIAN_PURSUER_AI_II_006: [null, [15, 14]],
    HERMESIAN_PURSUER_AI_I_001: [1, [0, 14]],
    HERMESIAN_PURSUER_AI_I_002: [1, [16, 14]],
    HERMESIAN_PURSUER_AI_I_003: [1, [15, 0, 14]],
    HERMESIAN_PURSUER_AI_I_004: [null, [12, 1]],
    HERMESIAN_PURSUER_AI_I_005: [1, [13, 14]],
    HERMESIAN_PURSUER_AI_I_006: [1, [15, 14]],
    HERMESIAN_PURSUER_SIGNATURE_X_001: [1, [0, 14]],
    LABYRINTHAUROS_AI_III_001: [1, [16, 17, 1]],
    LABYRINTHAUROS_AI_III_002: [1, [6, 0, 1]],
    LABYRINTHAUROS_AI_III_003: [null, [0, 1]],
    LABYRINTHAUROS_AI_III_004: [1, [18]],
    LABYRINTHAUROS_AI_III_005: [1, [19, 20, 1]],
    LABYRINTHAUROS_AI_III_006: [1, [6, 21, 1]],
    LABYRINTHAUROS_AI_II_001: [1, [16, 17, 1]],
    LABYRINTHAUROS_AI_II_002: [1, [15, 14, 3]],
    LABYRINTHAUROS_AI_II_003: [1, [10, 3]],
    LABYRINTHAUROS_AI_II_004: [1, [6, 21, 1]],
    LABYRINTHAUROS_AI_II_005: [1, [16, 17, 1]],
    LABYRINTHAUROS_AI_II_006: [1, [22, 20]],
    LABYRINTHAUROS_AI_I_001: [1, [16, 17, 1]],
    LABYRINTHAUROS_AI_I_002: [1, [16, 17, 1]],
    LABYRINTHAUROS_AI_I_003: [1, [23, 0, 1]],
    LABYRINTHAUROS_AI_I_004: [1, [0, 1]],
    LABYRINTHAUROS_AI_I_005: [1, [6, 17, 1]],
    LABYRINTHAUROS_AI_I_006: [1, [16, 17, 1]],
    LABYRINTHAUROS_SIGNATURE_X_001: [1, [16, 17, 1]],
  };

  // Each row lists the occupied columns relative to the right-facing 3×3 boss center.
  // Row zero is the center line; outer rows are symmetric around it.
  const temenosZones = {
    I_001: { rows: [[2, 3], [2, 3]] },
    I_002: { rows: [[2, 3], [2, 3]] },
    I_003: { rows: [[2, 3, 4]] },
    I_005: { rows: [[2, 3], [2]] },
    II_003: { rows: [[2, 3, 4, 5], [2, 3]] },
    II_004: { rows: [[2, 3, 4, 5]] },
    III_001: { rows: [[2, 3, 4], [2, 3, 4]] },
    III_003: { radius: 4 },
    III_005: { radius: 3 },
  };

  function get(id) {
    if (!Object.hasOwn(cards, id)) return null;
    const [reach, clauses] = cards[id];
    // AR0589 shows a two-by-two area just beyond the Pursuer's two-cell front edge.
    if (id === 'HERMESIAN_PURSUER_AI_II_005') {
      return { reach, lines: clauses.map(index => rules[index]), zone: { offsets: [[1.5, -.5], [1.5, .5], [2.5, -.5], [2.5, .5]] } };
    }
    const zone = id.startsWith('ALPHA_TEMENOS_AI_') && temenosZones[id.slice('ALPHA_TEMENOS_AI_'.length)];
    return { reach, lines: clauses.map(index => rules[index]), ...(zone && { zone }) };
  }

  const api = { get, ids: Object.keys(cards) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ATO_CYCLE1_TARGET_CARDS = api;
})(globalThis);
