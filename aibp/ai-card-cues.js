(function () {
  'use strict';

  // Cycle I card fronts: name, printed [evasion dice, difficulty], then target clauses in order.
  const front = '前方范围内最近的泰坦';
  const sight = '视线内最近的泰坦';
  const sightRange = '视线内范围内最近的泰坦';
  const priority = '范围内的首要目标';
  const sightPriority = '视线内范围内的首要目标';
  const blind = '视野盲区中的泰坦';
  const advantage = '有利位置上的泰坦';
  const downInFront = '范围内前方最近且被击倒的泰坦';
  const noTarget = '无目标时执行招牌技';
  const cards = {
    HEKATON: {
      I: [
        ['左勾拳', [2, 10], front, sight], ['右勾拳', [2, 10], front, sight], ['左右开攻', [2, 9], front, sight],
        ['雷霆拳击', [3, 9], front, sight], ['全力开战', [4, 6], front, sight], ['猛砸', [2, 9], priority, front, sight],
      ],
      II: [
        ['万向拳击', [3, 9], '所有相邻泰坦', noTarget], ['狂怒猛砸', [4, 8], priority, front, sight], ['震天打击', [2, 9], '区域 2'],
        ['连锁之拳', [2, 9], priority, front, sight], ['诱导拳击', [2, 8], front, sight], ['腹腔断筋拳', [2, 8], priority, front, sight],
      ],
      III: [
        ['死亡百裂拳', [5, 7], priority, front, sight], ['雷霆交锋', [2, 8], priority, front, sight], ['断背', [3, 9], priority, front, sight],
        ['腹腔断筋破', [3, 9], front, sight], ['碎颅', [2, 8], front, sight], ['百手猛砸', [2, 8], '区域 3'],
      ],
      X: [['挥拳', [2, 9], front, sight]],
    },
    LABYRINTHAUROS: {
      I: [
        ['顶撞', [2, 10], front, sightRange, sight], ['顶撞拖行', [2, 9], front, sightRange, sight], ['重踏', [3, 8], '范围内最近且被击倒的泰坦', front, sight],
        ['头顶', [2, 9], front, sight], ['隧道视觉', [3, 9], priority, sightRange, sight], ['横行', [2, 10], front, sightRange, sight],
      ],
      II: [
        ['超级冲锋', [2, 9], front, sightRange, sight], ['封堵', [3, 8], sightPriority, sightRange], ['旋踢', [2, 10], '所有相邻泰坦', noTarget],
        ['啮咬', [2, 9], priority, downInFront, sight], ['频率冲锋', [3, 8], front, sightRange, sight], ['异世顶撞', [2, 10], '首要目标', sight],
      ],
      III: [
        ['光速顶撞', [4, 9], front, sightRange, sight], ['米诺陶洛斯逻辑', [2, 8], priority, front, sight], ['臣服迷宫', [2, 9], front, sight],
        ['本垒跑', [3, 9], '最近的泰坦'], ['精准定位', [2, 8], '前方最近的泰坦', sight, sight], ['异界真角', [2, 9], priority, downInFront, sight],
      ],
      X: [['本能顶撞', [2, 10], front, sightRange, sight]],
    },
    HERMESIAN_PURSUER: {
      I: [
        ['尖螯挥砍', [5, 10], front, sightRange], ['尖螯穿刺', [3, 10], front, sightRange], ['交叉挥砍', [3, 9], sightPriority, front, sightRange],
        ['鄙视', [3, 8], '视线内的首要目标', sight], ['神浆之触', [3, 8, '目标命运 Ψ 达到 3 时，额外加 1 枚闪避骰。请按攻击时的命运手动调整。'], blind, sightRange], ['不休推动', [4, 9], sightPriority, sightRange],
      ],
      II: [
        ['拖坠', [3, 9], priority, front, sightRange], ['燃烧围抱', [3, 8], blind, front, sightRange], ['审判', [4, 9], '视线内的首要目标', sight],
        ['尖螯狂舞', [3, 10], '区域 2'], ['神浆喷涌', [4, 9], '前方范围内最远的泰坦', '视线内范围内最远的泰坦'], ['横扫攻击', [5, 10], sightPriority, sightRange],
      ],
      III: [
        ['飞翼之舞', [4, 8], '区域 2'], ['盛势审判', [3, 10], '视线内的首要目标', sight], ['裂空', [3, 11], blind, sightRange],
        ['开膛去脏', [4, 10], blind, sightPriority, sightRange], ['神浆流动', [3, 9], priority, front, sight], ['鸟喙吮吸', [5, 9], priority, front, sightRange],
      ],
      X: [['尖螯打击', [4, 10], front, sightRange]],
    },
    ALPHA_TEMENOS: {
      I: [
        ['右肢挥击', [3, 10], front, sight], ['左肢挥击', [3, 10], front, sight], ['前肢猛砸', [2, 9], priority, front, sight],
        ['触手鞭挞', [3, 9], advantage, front, sight], ['小型金字塔', [4, 8], front, sight], ['迷阵吐息', [2, 8], priority, front, sight],
      ],
      II: [
        ['触手抛掷', [3, 9], advantage, priority, front, sight], ['触手绞杀', [2, 8], advantage, priority, front, sight], ['金字塔', [4, 8], front, sight],
        ['前肢四联', [3, 9], front, sight], ['下潜', [3, 8], '迷宫板块上的所有泰坦', noTarget], ['迷阵之光', [2, 6], priority, front],
      ],
      III: [
        ['海星头顶', [5, 7], front, sight], ['迷阵之雨', [2, 10], '不在迷宫板块上的所有泰坦', noTarget], ['巨型金字塔', [4, 8], front, sight, noTarget],
        ['全身下潜', [3, 8], '迷宫板块上的所有泰坦', noTarget], ['破土', [3, 8], front, sight], ['吞噬', [2, 9], advantage, priority, front, sight],
      ],
      X: [['触手打击', [3, 10], '范围内不在前方的最近的泰坦', '范围内最近的泰坦', advantage, sight]],
    },
  };

  function findCard(src) {
    const match = /(?:^|\/)([A-Z_]+)_(AI|SIGNATURE)_(III|II|I|X)_(\d{3})\.jpg$/i.exec(src || '');
    if (!match || ((match[2] === 'SIGNATURE') !== (match[3] === 'X'))) return null;
    return cards[match[1]]?.[match[3]]?.[Number(match[4]) - 1] || null;
  }

  window.ATO_AI_CARD_CUE = src => {
    const entry = findCard(src);
    if (!entry) return null;
    const [name, , ...conditions] = entry;
    return { name, conditions };
  };

  window.ATO_AI_CARD_CUE.evasion = (src, tokens = []) => {
    const entry = findCard(src);
    if (!entry) return null;
    const [baseDice, baseDifficulty, condition] = entry[1];
    const delta = code => tokens.reduce((sum, { file, count, perHit }) => {
      if (perHit) return sum;
      return sum + (file === code + '+.png' ? count : file === code + '-.png' ? -count : 0);
    }, 0);
    return { baseDice, baseDifficulty, dice: Math.max(1, baseDice + delta('ED')), difficulty: baseDifficulty + delta('ps'),
      ...(condition && { condition }) };
  };
})();
