# ATO 阿尔戈视觉版与联机备战交接

## 本地版本

- 工作树位于 `/Users/bytedance/Documents/ChatGPT/ATO-cycle-i-technology`，分支为 `codex/cycle-i-technology-focus`。
- 本轮以 `10200c5817ef0eb119a85ea77e1671ce6e5a9ba4` 为基线，实现提交为 `37c1ff9ebc20d67568bc25db3949b5f71c017ea8`。改动已构建到 28191 本地预览，正式站仍在原版本。
- [战役主控台](http://127.0.0.1:28191/#dashboard) · [一循环科技页](http://127.0.0.1:28191/technology/?cycle=c1) · [百手巨魔](http://127.0.0.1:28191/aibp/?cycle=c1#HEKATON)
- 28191 是本地反向代理，静态文件由 28190 从当前工作树的 `cloudflare/public` 提供，战役存档与战斗室 API 由 27661 的本地 Worker 提供。代理脚本在 `/tmp/ato-tech-focus/proxy.mjs`。这几个端口属于本机预览。

## 本轮联机备战

- 房主在骇物页打开备战后，可以在「战斗备战」内设置本场等级。该控件沿用现有骇物下拉框，驱动页首、牌堆、版图及真实开战参数。手选等级沿用骇物页的本机覆盖规则。选回「跟随记录表」后使用记录表等级，固定等级骇物仍走原规则。
- 「阿尔戈号记录表 · 骇物进化轨」可在同页展开编辑。每次点击即时保存到当前存档，对应骇物的标记、共用格和重复印刷等级均沿用记录表的数据。编辑器显示普通进化格。计数格、倒三角及船况等字段仍在完整记录表处理。
- 保存附带账号、存档与记录表修订号校验。遇到并发写入时重读最新记录，重试时合并这次点击的进化格；其他记录表字段保留。保存期间开战入口提示稍候。
- 页首采用同一条标题带容纳骇物名与势力关系，工具行通过细线分隔。开战核对移到提交按钮附近，既有战斗目标、阿尔戈能力配置和创伤牌库入口沿用。

实现入口为 `aibp/battle-room.js` 的 `prepareSquadBattle` 和 `squadEvolutionEditor`。等级选择沿用 `aibp/index.html`，进化格解析在 `record/enemy-evolution.js`，样式在 `aibp/battle-room.css` 与 `assets/argo-bronze/modules.css`。

## 验收与复测

1. 用本地存档打开「联机小队」，创建独立测试小队，以房主进入备战，选择百手巨魔。将本场等级设为 II，核对页首等级及牌堆响应。
2. 展开进化轨，切换百手巨魔与迷宫机牛共用的最后一格 IV。等保存提示后刷新，确认标记仍在。手选 II 时本场仍是 II，选回「跟随记录表」则读取存档等级。切到机牛查看共用格，再切回百手巨魔。
3. 在独立测试房填战斗目标，勾选核对项，选 II 开战，确认战斗室使用 II。390 像素宽可先用菜单按钮折叠骇物列表，检查控件换行、进化格选中状态和底部操作。

Chrome 已在 1440 与 390 像素宽用独立账号和小队，通过真实本地 Worker 验证上述等级切换、共用格写入、刷新及 II 级开战。测试在进化格写入前制造了一次真实记录表修订冲突，确认重试保留并发修改的存档名。两种宽度均无横向溢出。脚本与截图保存在本机 `/tmp/ato-tech-focus/squad-prep.cjs`、`squad-prep-1440.png` 和 `squad-prep-390.png`。

Pages 构建通过。相关 Node 测试 65 项中 64 项通过。其余 1 项是科技快照测试缺少 `window`，已在本轮基线复现。命令如下。

```sh
node --test tests/record-nemesis.test.cjs tests/dashboard-constant-sync.test.cjs tests/nemesis-battle.test.cjs tests/save-normalization-regressions.test.cjs
```

重建可先为 `cloudflare` 安装锁定依赖，再运行以下命令。本次使用本机官中素材目录。

```sh
ATO_CARD_ART_DIR='/Users/bytedance/Downloads/ATO_中文素材_2026-11-17/图片' node cloudflare/build-pages.js
```

## 前序视觉参考

- 科技页交接见 [一循环科技页 · 本地开发测试交接](./cycle-i-technology-handoff.md)。此预览分支已包含后续焦点改进 `9816258`。
- 主控台封面、战斗切换和骇物选择器见 `30b21fa`。日历式日期轨及骇物桌面见 `69922bf`。牌背周围的浅纸色和暖铜操作按钮见 `94b3293`、`023b623`、`10200c5`。
- 继续开发时以预览分支当前提交核对视觉，合到新的共享开发或发布基线时，检查战役主控台、骇物页及战斗室的并行改动。
