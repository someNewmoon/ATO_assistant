(function () {
  'use strict';

  // Read-only transcriptions of the target block on Cycle I card fronts, in printed order.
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
        ['左勾拳', front, sight], ['右勾拳', front, sight], ['左右开攻', front, sight],
        ['雷霆拳击', front, sight], ['全力开战', front, sight], ['猛砸', priority, front, sight],
      ],
      II: [
        ['万向拳击', '所有相邻泰坦', noTarget], ['狂怒猛砸', priority, front, sight], ['震天打击', '区域 2'],
        ['连锁之拳', priority, front, sight], ['诱导拳击', front, sight], ['腹腔断筋拳', priority, front, sight],
      ],
      III: [
        ['死亡百裂拳', priority, front, sight], ['雷霆交锋', priority, front, sight], ['断背', priority, front, sight],
        ['腹腔断筋破', front, sight], ['碎颅', front, sight], ['百手猛砸', '区域 3'],
      ],
      X: [['挥拳', front, sight]],
    },
    LABYRINTHAUROS: {
      I: [
        ['顶撞', front, sightRange, sight], ['顶撞拖行', front, sightRange, sight], ['重踏', '范围内最近且被击倒的泰坦', front, sight],
        ['头顶', front, sight], ['隧道视觉', priority, sightRange, sight], ['横行', front, sightRange, sight],
      ],
      II: [
        ['超级冲锋', front, sightRange, sight], ['封堵', sightPriority, sightRange], ['旋踢', '所有相邻泰坦', noTarget],
        ['啮咬', priority, downInFront, sight], ['频率冲锋', front, sightRange, sight], ['异世顶撞', '首要目标', sight],
      ],
      III: [
        ['光速顶撞', front, sightRange, sight], ['米诺陶洛斯逻辑', priority, front, sight], ['臣服迷宫', front, sight],
        ['本垒跑', '最近的泰坦'], ['精准定位', '前方最近的泰坦', sight, sight], ['异界真角', priority, downInFront, sight],
      ],
      X: [['本能顶撞', front, sightRange, sight]],
    },
    HERMESIAN_PURSUER: {
      I: [
        ['尖螯挥砍', front, sightRange], ['尖螯穿刺', front, sightRange], ['交叉挥砍', sightPriority, front, sightRange],
        ['鄙视', '视线内的首要目标', sight], ['神浆之触', blind, sightRange], ['不休推动', sightPriority, sightRange],
      ],
      II: [
        ['拖坠', priority, front, sightRange], ['燃烧围抱', blind, front, sightRange], ['审判', '视线内的首要目标', sight],
        ['尖螯狂舞', '区域 2'], ['神浆喷涌', front, sightRange], ['横扫攻击', sightPriority, sightRange],
      ],
      III: [
        ['飞翼之舞', '区域 2'], ['盛势审判', '视线内的首要目标', sight], ['裂空', blind, sightRange],
        ['开膛去脏', blind, sightPriority, sightRange], ['神浆流动', priority, front, sight], ['鸟喙吮吸', priority, front, sightRange],
      ],
      X: [['尖螯打击', front, sightRange]],
    },
    ALPHA_TEMENOS: {
      I: [
        ['右肢挥击', front, sight], ['左肢挥击', front, sight], ['前肢猛砸', priority, front, sight],
        ['触手鞭挞', advantage, front, sight], ['小型金字塔', front, sight], ['迷阵吐息', priority, front, sight],
      ],
      II: [
        ['触手抛掷', advantage, priority, front, sight], ['触手绞杀', advantage, priority, front, sight], ['金字塔', front, sight],
        ['前肢四联', front, sight], ['下潜', '迷宫板块上的所有泰坦', noTarget], ['迷阵之光', priority, front],
      ],
      III: [
        ['海星头顶', front, sight], ['迷阵之雨', '不在迷宫板块上的所有泰坦', noTarget], ['巨型金字塔', front, sight, noTarget],
        ['全身下潜', '迷宫板块上的所有泰坦', noTarget], ['破土', front, sight], ['吞噬', advantage, priority, front, sight],
      ],
      X: [['触手打击', '范围内不在前方的最近的泰坦', '范围内最近的泰坦', advantage, sight]],
    },
  };

  window.ATO_AI_CARD_CUE = src => {
    const match = /(?:^|\/)([A-Z_]+)_(AI|SIGNATURE)_(III|II|I|X)_(\d{3})\.jpg$/i.exec(src || '');
    if (!match || ((match[2] === 'SIGNATURE') !== (match[3] === 'X'))) return null;
    const entry = cards[match[1]]?.[match[3]]?.[Number(match[4]) - 1];
    if (!entry) return null;
    const [name, ...conditions] = entry;
    return { name, conditions };
  };
})();
