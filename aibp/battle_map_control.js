(function () {
  const cycleOneApostles = new Set([
    "HEKATON",
    "LABYRINTHAUROS",
    "HERMESIAN_PURSUER",
    "ALPHA_TEMENOS",
  ]);
  const labyrinthTerrain = ["Labyrinth I", "Labyrinth L", "Labyrinth O", "Labyrinth Z"];
  const c3SpecialTerrain = ["Red Anchor", "Blue Anchor", "Green Anchor", "Yellow Anchor"];
  const terrainPriorityByApostle = {
    CHIMERA_METASTASIOS: c3SpecialTerrain,
    CYCLONUS: c3SpecialTerrain,
    HYPERTIME_ORACLE: c3SpecialTerrain,
    ICARIAN_HARPY: c3SpecialTerrain,
    SUN_DESCENDANT: c3SpecialTerrain,
    THE_BURDEN: c3SpecialTerrain,
    THE_NIETZSCHEAN: c3SpecialTerrain,
    THE_NIETZSCJEAN: c3SpecialTerrain,
    DAHAKA: [
      "Ambrosia Cloud", "Irem Tower", "Irem City", "Abandoned Temple",
      "Argo Hull 1x4", "Argo Hull 1x5",
    ],
    TITAN_X: [
      "Staircase Entrance",
      "Endless Staircase Track 1 1x5",
      "Endless Staircase Track 2 1x4",
      "Endless Staircase Track 3 1x4",
      "Endless Staircase Track 4 1x5",
      "Inkblot",
      "Trireme Graveyard",
      "School Of Creatures",
      "Windblighted Fleet",
      "Wishstorm",
    ],
  };

  function getTerrainOrder(map, apostle) {
    const catalogNames = Object.keys(window.BattleTerrain.catalog);
    const existing = (map?.terrain || []).map((placement) => placement.name);
    const normalizedApostle = String(apostle || "").toUpperCase();
    const apostlePriority = cycleOneApostles.has(normalizedApostle)
      ? labyrinthTerrain
      : (terrainPriorityByApostle[normalizedApostle] || []);
    const c3SpecialFirst = apostlePriority === c3SpecialTerrain;
    const prioritized = [...new Set(c3SpecialFirst
      ? [...apostlePriority, ...existing]
      : [...existing, ...apostlePriority])]
      .filter((name) => window.BattleTerrain.catalog[name]);
    const prioritizedSet = new Set(prioritized);
    return [
      ...prioritized,
      ...catalogNames.filter((name) => !prioritizedSet.has(name)).sort((a, b) => a.localeCompare(b)),
    ];
  }

  function create(options) {
    const root = options.root;
    const board = root.querySelector("[data-battle-map-board]");
    const terrainLayer = root.querySelector("[data-battle-map-terrain-layer]");
    const startLayer = root.querySelector("[data-battle-map-start-layer]");
    const coordinateLayer = root.querySelector("[data-battle-map-coordinate-layer]");
    const terrainSelect = root.querySelector("[data-battle-map-add-select]");
    const addButton = root.querySelector("[data-battle-map-add]");
    const rotateLeftButton = root.querySelector("[data-battle-map-rotate-left]");
    const rotateRightButton = root.querySelector("[data-battle-map-rotate-right]");
    const flipButton = root.querySelector("[data-battle-map-flip]");
    const deleteButton = root.querySelector("[data-battle-map-delete]");
    const resetButton = root.querySelector("[data-battle-map-reset]");
    const startsToggle = root.querySelector("[data-battle-map-starts-toggle]");
    const coordinatesToggle = root.querySelector("[data-battle-map-coordinates-toggle]");
    const setupControl = root.querySelector("[data-battle-map-setup-control]");
    const setupSelect = root.querySelector("[data-battle-map-setup-select]");
    const selectionText = root.querySelector("[data-battle-map-selection]");
    const terrainCardList = root.querySelector("[data-battle-map-card-list]");
    const terrainCardCount = root.querySelector("[data-battle-map-card-count]");
    const terrainCardEmpty = root.querySelector("[data-battle-map-card-empty]");
    const losLayer = root.querySelector("[data-battle-map-los-layer]");
    const losControl = root.querySelector("[data-battle-map-los-control]");
    const losToggle = root.querySelector("[data-battle-map-los-toggle]");
    const losBody = root.querySelector("[data-battle-map-los-body]");
    const losSourceSelect = root.querySelector("[data-battle-map-los-source]");
    const losHint = root.querySelector("[data-battle-map-los-hint]");
    const losStats = root.querySelector("[data-battle-map-los-stats]");
    const losReachInput = root.querySelector("[data-battle-map-los-reach]");
    const losReachField = root.querySelector("[data-battle-map-los-reach-field]");
    const losReachDown = root.querySelector("[data-battle-map-los-reach-down]");
    const losReachUp = root.querySelector("[data-battle-map-los-reach-up]");
    const losFacingSelect = root.querySelector("[data-battle-map-los-facing]");
    const losFacingField = root.querySelector("[data-battle-map-los-facing-field]");
    const losDimToggle = root.querySelector("[data-battle-map-los-dim]");
    const losElevatedToggle = root.querySelector("[data-battle-map-los-elevated]");
    const losRangeToggle = root.querySelector("[data-battle-map-los-range]");
    const losPathTools = root.querySelector("[data-battle-map-los-path-tools]");
    const losPathSourceButton = root.querySelector("[data-battle-map-los-path-source]");
    const losPathTargetButton = root.querySelector("[data-battle-map-los-path-target]");
    const losPathClearButton = root.querySelector("[data-battle-map-los-path-clear]");
    const losPathSummary = root.querySelector("[data-battle-map-los-path-summary]");
    const tactics = root.querySelector("[data-board-tactics]");
    let nativeTitanTrail;
    const nativeTitanMoves = new Map();
    let nativeApostleTrail;
    let nativeApostleMovement;
    let apostleLimit;
    const forcedSpeeds = [1, 1, 1, 1];
    const tacticModes = ["titan-move", "titan-attack", "apostle-sight", "apostle-move"];
    const editBoard = () => options.canEditBoard?.() !== false;
    const hasTactics = (mode) => tacticModes.includes(mode);

    let selectedId = "";
    // Line-of-sight UI state.
    //   source  "titan" = 1 格；"apostle" = 当前始徒，尺寸/盲区/移速都读自面板数据。
    //   reach   攻击距离，默认 1（贴身近战）；射程 = 移速 + 攻击距离。远程 AI 牌自行调大。
    //   facing  朝向（版图上画黄箭头，盲区取其反向）。null = 跟随该图的初始朝向。
    // 迷宫感应（仅迷宫机牛 / ALPHA_TEMENOS）不设开关：板面限定「对泰坦的视线」，而
    // 始徒能看的目标只有泰坦，这个条件恒成立，所以有此特性就无条件生效。
    // 高地(循环IV+)是**手动复选框 + 自动跟随**：泰坦踩上高地板块时自动勾选、移下自动取消，
    // 但玩家随时可以手动改（比如手动关掉、或给始徒手动开）。自动只在「跨越高地边界」的
    // 那一刻触发（边沿触发），平时不覆盖手动选择——见 syncAutoElevated。
    const losState = {
      active: false,
      source: "apostle",
      anchor: null,
      dim: true,
      // 大迷宫红线（含端点）永远遮挡视野，无开关。唯一例外是迷宫感应（整块剥离）。
      // 高地：无视遮蔽与红线（云层仍挡）。默认关，泰坦踩上高地自动勾、移下自动取消。
      elevated: false,
      showRange: true,
      reach: 1,
      facing: null,
      pathMode: "source",
      moveTarget: null,
      mode: "",
      selectedTitan: 0,
      titanSpeeds: options.normalSpeed ? [] : [5, 5, 5, 5],
      forced: false,
      abilityMove: false,
      previewDestination: false,
      previewPoint: null,
      weapon: { kind: "melee", min: 2, max: 4, reach: 2 },
    };

    function coordinateLabel(row, column) {
      return `${String.fromCharCode(64 + Number(row))}${Number(column)}`;
    }

    function currentMap() {
      const map = options.getMap();
      const fixedSetup = options.getFixedSetup?.();
      if (fixedSetup && map?.setupId !== fixedSetup) {
        return window.BattleTerrain.createBattleMap(options.getApostle(), options.getLevel(), fixedSetup);
      }
      return window.BattleTerrain.normalizeBattleMap(
        map,
        options.getApostle(),
        options.getLevel()
      );
    }

    function sameMap(a, b) {
      return JSON.stringify(a) === JSON.stringify(b);
    }

    function ensureMap() {
      const original = options.getMap();
      const normalized = currentMap();
      if (!sameMap(original, normalized)) options.setMap(normalized);
      if (selectedId && !normalized.terrain.some((item) => item.id === selectedId)) selectedId = "";
      return normalized;
    }

    function commit(map) {
      options.setMap(map);
      renderMap(map);
    }

    function selectedPlacement(map) {
      return map.terrain.find((item) => item.id === selectedId) || null;
    }

    function renderTerrainOptions(map) {
      const previous = terrainSelect.value;
      const names = getTerrainOrder(map, options.getApostle());
      terrainSelect.replaceChildren();
      names.forEach((name) => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        terrainSelect.appendChild(option);
      });
      terrainSelect.value = names.includes(previous) ? previous : (names[0] || "");
    }

    function availableSetupOptions() {
      const choices = window.BattleTerrain.getSetupOptions(options.getApostle(), options.getSpecialSetup?.());
      const fixedSetup = options.getFixedSetup?.();
      return fixedSetup ? choices.filter((choice) => choice.id === fixedSetup) : choices;
    }

    function renderSetupOptions(map, choices) {
      setupControl.hidden = choices.length < 2;
      setupSelect.replaceChildren();
      choices.forEach((choice) => {
        const option = document.createElement("option");
        option.value = choice.id;
        option.textContent = choice.label;
        setupSelect.appendChild(option);
      });
      setupSelect.value = choices.some((choice) => choice.id === map.setupId)
        ? map.setupId
        : (choices[0]?.id || "");
    }

    function applyPlacementStyle(element, placement) {
      const definition = window.BattleTerrain.catalog[placement.name];
      const style = window.BattleTerrain.getTileStyle({ ...definition, ...placement });
      element.style.left = style.left;
      element.style.top = style.top;
      element.style.width = style.width;
      element.style.height = style.height;
      element.style.transform = `translate(-50%, -50%) rotate(${style.rotation})`;
    }

    function setStyleProperty(element, name, value) {
      if (typeof element.style.setProperty === "function") element.style.setProperty(name, value);
      else element.style[name] = value;
    }

    function renderSpecialTerrain(button, placement) {
      const definition = window.BattleTerrain.catalog[placement.name] || {};
      const label = document.createElement("span");
      button.className += " special-terrain";
      setStyleProperty(button, "--battle-special-color", definition.color || "#f0c15d");
      setStyleProperty(button, "--battle-special-glow", definition.glow || "rgba(240, 193, 93, 0.5)");
      label.className = "battle-map-special-label";
      label.textContent = definition.label || placement.name.slice(0, 1);
      button.appendChild(label);
    }

    function renderStarts(map) {
      if (window.BattleBoardPieces && (hasTactics(losState.mode) || (map.pieces && (options.alwaysRenderPieces || map.showStarts !== false)))) {
        const apostle = options.getApostle();
        const level = options.getLevel();
        const terrain = window.BattleTerrain;
        const pieces = terrain.getBoardPieces(map, apostle, level);
        const forced = losState.mode === "titan-move" && forcedMove();
        const priorityTarget = options.priorityTarget?.();
        const target = pieces.titans[priorityTarget];
        const priorityVisible = target && window.BattleLOS?.buildLosOverlay(map, { active: true, mode: "apostle-sight" },
          terrain, apostle, { level, targetCell: { c: target.column, r: target.row } }).targetVisible;
        window.BattleBoardPieces.render(startLayer, pieces, {
          apostle, size: window.BattleTerrain.getApostleProfile(apostle, level)?.size || 1,
          selected: losState.selectedTitan, mode: losState.mode, names: options.titanNames?.(), roster: options.titanRoster?.(),
          portraits: options.heroPortraits?.(), deadSeats: options.deadSeats?.(), priorityTarget, priorityVisible,
          aiTarget: options.aiTarget?.(), aiRoute: options.aiRoute?.(), forcedPreview: options.forcedPreview?.(),
          aiFootsteps: options.aiFootsteps?.(), settledAiMove: options.settledAiMove?.(),
          pendingCollisionSeats: options.pendingCollisionSeats?.(),
          trail: options.getTitanTrail?.() || (nativeTitanTrail?.map === options.getMap() ? nativeTitanTrail.move : null),
          bossTrail: options.getApostleTrail?.() || (nativeApostleTrail?.map === options.getMap() ? nativeApostleTrail.move : null),
          onSelectBoss: !forced && losState.mode !== "apostle-move" && editBoard() && tactics ? () => setTacticalMode("apostle-move") : undefined,
          onSelect: !forced && ["titan-attack", "titan-move"].includes(losState.mode) && options.allowTacticalControls !== false ? selectTitan : undefined,
        });
        return;
      }
      startLayer.replaceChildren();
      startLayer.hidden = map.showStarts === false;
      if (map.showStarts === false) return;
      const starts = window.BattleTerrain.getInitialPositions(
        options.getApostle(),
        map.startLevel,
        map.setupId,
        map.startPositionId
      );
      (starts.apostles || (starts.apostle ? [starts.apostle] : [])).forEach((position) => {
        const marker = document.createElement("div");
        const arrow = document.createElement("span");
        const style = window.BattleTerrain.getTileStyle(position);
        const facing = window.BattleTerrain.getInitialFacing(
          options.getApostle(),
          map.apostleFacing,
          map.setupId,
          map.startLevel,
          map.startPositionId
        );
        marker.className = "battle-map-start apostle";
        marker.textContent = position.label || "A";
        marker.title = `${options.getApostle().replaceAll("_", " ")} (${window.BattleTerrain.getFacingLabel(facing)})`;
        marker.style.left = style.left;
        marker.style.top = style.top;
        marker.style.width = style.width;
        marker.style.height = style.height;
        arrow.className = "battle-map-facing";
        arrow.textContent = "\u25b2";
        arrow.style.transform = `translate(-50%, -50%) rotate(${facing}deg) translateY(-1.05em)`;
        marker.appendChild(arrow);
        startLayer.appendChild(marker);
      });
      starts.titans.forEach((titan) => {
        const marker = document.createElement("div");
        marker.className = "battle-map-start titan";
        marker.textContent = titan.label;
        marker.style.left = `${(titan.column - 0.5) / 20 * 100}%`;
        marker.style.top = `${(14 - titan.row + 0.5) / 14 * 100}%`;
        marker.style.width = "5%";
        marker.style.height = `${100 / 14}%`;
        startLayer.appendChild(marker);
      });
    }

    function renderCoordinates(map) {
      if (!coordinateLayer) return;
      coordinateLayer.replaceChildren();
      coordinateLayer.hidden = map.showCoordinates !== true;
      if (coordinateLayer.hidden) return;
      for (let row = 14; row >= 1; row -= 1) {
        for (let column = 1; column <= 20; column += 1) {
          const cell = document.createElement("span");
          cell.className = "battle-map-coordinate";
          cell.textContent = coordinateLabel(row, column);
          cell.dataset.row = String(row);
          cell.dataset.column = String(column);
          coordinateLayer.appendChild(cell);
        }
      }
    }

    // ---- line of sight ---------------------------------------------------
    // 当前始徒的面板数据（尺寸/移速/盲点/特殊视线）。移速读 Boss 等级属性表，等级取
    // **当前等级**（升到 4 级就按 4 级算），拿不到当前等级时才退回该图的初始等级。
    function losLevel(map) {
      const level = options.getLevel?.();
      return level === undefined || level === null || level === "" ? map?.startLevel : level;
    }

    function losProfile(map) {
      if (losState.source !== "apostle") return null;
      return window.BattleTerrain.getApostleProfile(options.getApostle(), losLevel(map)) || null;
    }

    // 来源脚印边长：泰坦固定 1 格，始徒直接读面板图示的尺寸。
    function losSourceSize(map) {
      const profile = losProfile(map);
      return profile ? profile.size : 1;
    }

    // 脚印中心 / 占格：实现在 battle_los.js，第二屏共用同一份，避免两边算出不同脚印。
    function losSourceCenter(map) {
      return window.BattleLOS.losSourceCenter(losState.anchor, losSourceSize(map));
    }

    function losSourceCells(map) {
      return window.BattleLOS.losSourceCells(losState.anchor, losSourceSize(map));
    }

    // 朝向：未手动指定时跟随该图的初始朝向（没有初始位置的图退回“上”）。
    // 盲区由它推出，所以改朝向盲区会自动跟着转。
    function losFacing(map) {
      if (losState.facing !== null) return losState.facing;
      const facing = window.BattleTerrain.getInitialFacing(
        options.getApostle(),
        map?.apostleFacing,
        map?.setupId,
        map?.startLevel,
        map?.startPositionId
      );
      return facing === null ? 0 : facing;
    }

    // P39：盲点与攀爬点永远都不视作在始徒的视线内。盲区 = 正后方紧贴脚印的一排。
    function losBlindspotCells(map) {
      const center = losSourceCenter(map);
      const profile = losProfile(map);
      if (!center || !profile || !profile.blindspot) return [];
      return window.BattleTerrain.getBlindspotCells(
        options.getApostle(),
        map?.startLevel,
        center,
        losFacing(map)
      );
    }

    // 迷宫感应此刻是否真的在生效：始徒带这个特性，且图上真有大迷宫。泰坦来源没有
    // 始徒特性，自然不适用。
    function losMazesenseActive(map, occ) {
      const profile = losProfile(map);
      if (!profile || !profile.mazesense) return false;
      const model = occ || lastOcc;
      return !!(model && model.labyrinthTiles && model.labyrinthTiles.size);
    }

    // Last occluder model built by renderLos — renderLosControl runs right after
    // and uses it to tell the player when the chosen source sits on high ground.
    let lastOcc = null;
    let lastOverlay = null;
    let lastWeaponPreview = null;
    // 上一次判定「泰坦是否站在高地格上」的结果，用来做边沿触发：只有从「不在」变「在」
    // （或反过来）的那一刻才自动改复选框，平时不动，这样玩家的手动选择能保留。
    let lastOnHigh = false;

    // 泰坦是否站在高地板块格上（始徒不吃高地，恒 false）。
    function sourceOnHighGround(map) {
      if (["apostle-sight", "apostle-move"].includes(losState.mode) || (!losState.mode && losState.source !== "titan")) return false;
      const occ = lastOcc;
      if (!occ || !occ.elevated || !occ.elevated.size) return false;
      return (losState.mode ? lastOverlay?.source || [] : losSourceCells(map)).some(({ c, r }) => occ.elevated.has(`${c},${r}`));
    }

    // 边沿触发的自动勾选：泰坦踩上高地 → 自动勾；移下 → 自动取消。只在跨越边界时改，
    // 不覆盖玩家在「同一格状态」下的手动切换。返回 true 表示 losState.elevated 被改动。
    function syncAutoElevated(map) {
      const onHigh = sourceOnHighGround(map);
      let changed = false;
      if (onHigh !== lastOnHigh) {
        // 跨越了高地边界：跟着地形自动设成对应值。
        if (losState.elevated !== onHigh) { losState.elevated = onHigh; changed = true; }
        lastOnHigh = onHigh;
      }
      return changed;
    }

    // 计算与绘制都在 battle_los.js，第二屏调同一对函数，所以两屏逐格一致。
    // 移速取 Boss 等级属性表里**当前等级**的值（不是建图时的初始等级），所以升到 4 级
    // 的百臂巨人立刻从 6 变 7；这份 speed 也进 losState 快照，第二屏照抄同一个数。
    function renderLos(map) {
      if (!losLayer || !window.BattleLOS) return;
      // 移速已经算在 profile 里，这里连同当前等级一起交给引擎，避免它自己再按地图初始
      // 等级算一遍。
      const engineOptions = { level: options.getLevel?.(), speed: losProfile(map)?.speed, deadSeats: options.deadSeats?.(),
        autoElevated: Boolean(options.boardWeapon && losState.mode === "titan-attack") };
      // 先建一次拿到 occ，据此判断是否跨越高地边界；若自动改了 elevated，重建一次再画。
      const state = currentTacticalState(map);
      let overlay = window.BattleLOS.buildLosOverlay(
        map, state, window.BattleTerrain, options.getApostle(), engineOptions);
      lastOcc = overlay.occ;
      lastOverlay = overlay;
      if (options.allowTacticalControls !== false && syncAutoElevated(map)) {
        overlay = window.BattleLOS.buildLosOverlay(
          map, currentTacticalState(map), window.BattleTerrain, options.getApostle(), engineOptions);
        lastOcc = overlay.occ;
      }
      lastOverlay = overlay;
      const previewPoint = state.mode === "titan-move" && losState.previewDestination && losState.previewPoint;
      lastWeaponPreview = previewPoint && !state.noWeapon ? window.BattleLOS.buildLosOverlay(map,
        { ...state, mode: "titan-attack", previewPoint }, window.BattleTerrain, options.getApostle(),
        { ...engineOptions, autoElevated: true }) : null;
      window.BattleLOS.renderLosOverlay(losLayer, lastWeaponPreview || overlay);
      window.BattleLOS.renderTerrainEdges(terrainLayer, map, window.BattleTerrain, state.mode);
    }

    function speedLabel(speed) {
      if (speed === Infinity) return "∞";
      if (!Number.isFinite(speed)) return "—";
      return String(speed);
    }

    function formatMoveFacing(value) {
      return ({ 0: "上", 90: "右", 180: "下", 270: "左" })[
        ((Number(value) % 360) + 360) % 360
      ] || "上";
    }

    function stopReasonLabel(reason) {
      return ({
        "already-in-range": "已在攻击距离内",
        "in-range": "进入攻击距离",
        "speed-limit": "移速用尽",
        "speed-zero": "不可移动",
        "already-there": "已在指定地点",
        destination: "到达指定地点",
      })[reason] || reason || "已停止";
    }

    function footprintLabel(cells) {
      return (cells || [])
        .map(({ c, r }) => coordinateLabel(r, c))
        .join("/");
    }

    function pathSummaryLine(title, paths) {
      if (!paths || !paths.length) return `${title}: 无路径`;
      return `${title}: ${paths.map((path, index) =>
        `${index + 1}.${path.label} ${path.steps}步，终点${footprintLabel(path.finalFootprint)}，朝${formatMoveFacing(path.facing)}，${stopReasonLabel(path.stopReason)}`
      ).join("；")}`;
    }

    function renderPathSummary(map) {
      if (!losPathSummary) return;
      const profile = losProfile(map);
      const movement = lastOverlay?.movement;
      if (!losState.active || !profile || !losState.anchor || !movement) {
        losPathSummary.hidden = true;
        losPathSummary.textContent = "";
        return;
      }
      losPathSummary.hidden = false;
      losPathSummary.textContent = [
        `目标 ${coordinateLabel(movement.target.r, movement.target.c)}`,
        pathSummaryLine("规则停下", movement.rules),
        pathSummaryLine("直达指定地点", movement.direct),
      ].join(" · ");
    }

    // 面板数据一行：尺寸 / 移速 / 攻击距离 / 射程，并注明盲区与特殊视线。
    // 移速后面的小字是它取自 Boss 等级属性表的哪一级，方便核对。
    function renderLosStats(map) {
      if (!losStats) return;
      const profile = losProfile(map);
      if (!profile) {
        losStats.hidden = true;
        return;
      }
      losStats.hidden = false;
      const name = options.getApostle().replaceAll("_", " ");
      const speedLevel = Number.isFinite(Number(profile.speedLevel)) && profile.speedLevel > 1
        ? `${profile.speedLevel} 级`
        : "";
      const parts = [
        `${name} ${profile.size}×${profile.size}`,
        `移速 ${speedLabel(profile.speed)}${speedLevel ? `（${speedLevel}）` : ""}`,
        `攻击距离 ${losState.reach}`,
      ];
      if (profile.speed === Infinity) parts.push("射程 全图");
      else parts.push(`射程 ${profile.speed + losState.reach} 格`);
      // 朝向 0/90/180/270 = 上/右/下/左，后方即其反向。朝向对每个始徒都标（版图上
      // 有黄箭头），盲区只有带这个特性的才有。
      const face = { 0: "上", 90: "右", 180: "下", 270: "左" }[losFacing(map)] || "上";
      const rear = { 0: "下", 90: "左", 180: "上", 270: "右" }[losFacing(map)] || "下";
      parts.push(`朝${face}`);
      if (profile.blindspot) parts.push(`盲区 ${rear}方 ${profile.size} 格`);
      if (profile.alwaysLos) parts.push("总是有视线");
      if (profile.mazesense) parts.push("迷宫感应（无视大迷宫）");
      losStats.textContent = parts.join(" · ");
    }

    function renderLosControl(map) {
      if (!losToggle) return;
      const profile = losProfile(map);
      losToggle.setAttribute("aria-pressed", losState.active ? "true" : "false");
      losToggle.textContent = losState.active ? "关闭" : "开启";
      if (losBody) losBody.hidden = !losState.active || !!losState.mode;
      if (losState.mode) { losToggle.textContent = "开启"; return; }
      if (losSourceSelect) {
        // 始徒那一项的标签跟着当前始徒的面板尺寸走（尺寸与等级无关，用同一个等级口径即可）。
        const apostleOption = losSourceSelect.querySelector('option[value="apostle"]');
        if (apostleOption) {
          const size = window.BattleTerrain.getApostleProfile(options.getApostle(), losLevel(map))?.size;
          apostleOption.textContent = size ? `始徒（${size}×${size}）` : "始徒";
        }
        losSourceSelect.value = losState.source;
      }
      if (losReachField) losReachField.hidden = !profile;
      if (losReachInput) losReachInput.value = String(losState.reach);
      syncReachButtons();
      // 朝向对**任何**始徒都要显示：箭头是常驻标注，不再只服务于盲区。
      // 泰坦没有朝向（单格、无盲区、面板也没印），仍然隐藏。
      if (losFacingField) losFacingField.hidden = !profile;
      if (losFacingSelect) losFacingSelect.value = losState.facing === null ? "auto" : String(losState.facing);
      if (losDimToggle) losDimToggle.checked = losState.dim;
      if (losElevatedToggle) losElevatedToggle.checked = losState.elevated;
      // 没有高地时隐藏高地按钮。
      if (losElevatedToggle && typeof losElevatedToggle.closest === "function") {
        const hasElevated = !!(lastOcc && lastOcc.elevated && lastOcc.elevated.size);
        const wrap = losElevatedToggle.closest("label");
        if (wrap) wrap.hidden = !hasElevated;
      }
      if (losRangeToggle) {
        // 不再按 profile 禁用：泰坦没有面板数据、画不出射程框，但距离数字照样有用。
        losRangeToggle.checked = losState.showRange;
      }
      if (losPathTools) losPathTools.hidden = !profile;
      if (losPathSourceButton) losPathSourceButton.setAttribute("aria-pressed", losState.pathMode === "source" ? "true" : "false");
      if (losPathTargetButton) {
        losPathTargetButton.disabled = !losState.anchor;
        losPathTargetButton.setAttribute("aria-pressed", losState.pathMode === "target" ? "true" : "false");
      }
      if (losPathClearButton) losPathClearButton.disabled = !losState.moveTarget;
      renderLosStats(map);
      renderPathSummary(map);
      if (losHint) {
        // 高地是手动开关；泰坦踩上/移下高地会自动帮玩家勾选/取消（syncAutoElevated）。
        const onHigh = sourceOnHighGround(map);
        const hasCloud = !!(lastOcc && lastOcc.cloud && lastOcc.cloud.size);
        const notes = [];
        if (losState.elevated) {
          const auto = onHigh ? "（泰坦位于高地板块，已自动勾选）" : "（手动开启）";
          notes.push(hasCloud
            ? `高地${auto}：无视其他遮蔽地形与红线；云层地形（蓝框）例外，仍然遮挡。`
            : `高地${auto}：无视全部遮蔽地形与红线，视线不被地形阻挡。`);
        } else if (onHigh) {
          // 泰坦在高地格但被手动取消了：尊重手动选择，只提示可勾选。
          notes.push("泰坦位于高地板块，可勾选「高地」以无视遮蔽与红线（已被手动取消）。");
        } else if (profile && lastOcc && lastOcc.elevated && lastOcc.elevated.size
          && losSourceCells(map).some(({ c, r }) => lastOcc.elevated.has(`${c},${r}`))) {
          // 始徒踩在高地板块上：规则里高地只对泰坦生效。
          notes.push("来源所在板块带高地关键词，但高地（循环Ⅳ+）规则只对泰坦生效。");
        }
        notes.push(losState.anchor
          ? (profile
            ? "点击版图选择目标格，红/黄=两条可选移动路径会路过的格子，橙色=两条路线重叠；绿色=有视线，暗红=被遮挡。"
            : "绿色=有视线，红色=被遮挡。")
          : "点击版图选择来源位置，绿色为有视线，红色为被遮挡。");
        if (losState.showRange) {
          if (!profile) {
            notes.push("格内数字=到来源的正交距离（泰坦无面板数据，不画射程层）。");
          } else if (profile.speed === Infinity) {
            notes.push("移速 ∞，全图都在射程内，故不画射程层；格内数字=到来源的正交距离。");
          } else if (profile.speed === 0) {
            notes.push("该始徒不可移动，射程只有攻击距离（紫框）；格内数字=到来源的正交距离。");
          } else {
            notes.push("紫框=移动后能攻击到的格子；格内数字=到来源的正交距离。");
          }
        }
        if (profile) {
          notes.push(profile.blindspot
            ? "黄箭头=朝向，斜纹格=盲区（在朝向的反向），永远不算有视线。"
            : "黄箭头=朝向；该始徒没有盲区。");
        }
        if (profile && profile.mazesense) {
          notes.push(losMazesenseActive(map, lastOcc)
            ? "迷宫感应生效：虚线红线不遮挡。"
            : "迷宫感应：本图没有大迷宫板块，无从生效。");
        }
        losHint.textContent = notes.join("");
      }
    }

    function renderSelection(map) {
      const selected = selectedPlacement(map);
      const disabled = !selected;
      rotateLeftButton.disabled = disabled;
      rotateRightButton.disabled = disabled;
      flipButton.disabled = disabled;
      deleteButton.disabled = disabled;
      flipButton.setAttribute("aria-pressed", selected?.flipped ? "true" : "false");
      if (!selected) {
        selectionText.textContent = "双击地形选中，再次双击取消";
        return;
      }
      selectionText.replaceChildren();
      const name = document.createElement("strong");
      name.textContent = selected.name;
      const coordinates = document.createElement("span");
      coordinates.textContent = `R${selected.row} C${selected.column} · ${selected.rotation}°${selected.flipped ? " · 反面" : ""}`;
      selectionText.append(name, coordinates);
    }

    function renderTerrainCards(map) {
      const cards = window.BattleTerrain.getTerrainCards(map, options.cardAssetBase);
      terrainCardList.replaceChildren();
      terrainCardCount.textContent = `${cards.length} 张`;
      terrainCardEmpty.hidden = cards.length > 0;
      cards.forEach((card) => {
        const button = document.createElement("button");
        const image = document.createElement("img");
        const label = document.createElement("span");
        button.type = "button";
        button.className = "battle-map-card";
        button.title = `${card.label} - 点击查看大图`;
        button.setAttribute("aria-label", `查看 ${card.label} 地形卡`);
        image.src = card.src;
        image.alt = card.label;
        image.loading = "lazy";
        label.textContent = card.label;
        button.append(image, label);
        if (typeof options.openImageZoom === "function") {
          button.addEventListener("click", () => options.openImageZoom(card.src, card.label));
        }
        terrainCardList.appendChild(button);
      });
    }

    function renderLightCoverage(map) {
      const coverage = window.BattleTerrain.getLightCoverage(map);
      coverage.cells.forEach(({ c, r, sources }) => {
        const light = document.createElement("div");
        light.className = "battle-map-light-range";
        light.title = `光照 1：${sources.join("、")}`;
        light.style.left = `${(c - 1) / 20 * 100}%`;
        light.style.top = `${(14 - r) / 14 * 100}%`;
        light.style.width = `${100 / 20}%`;
        light.style.height = `${100 / 14}%`;
        terrainLayer.appendChild(light);
      });
    }

    function selectTitan(seat) {
      if (losState.mode === "apostle-sight" || options.deadSeats?.().includes(seat)) return;
      losState.selectedTitan = seat;
      renderLosAndNotify();
    }

    function forcedMove() {
      return Boolean(options.forcedByPhase?.() || losState.forced);
    }

    function hasTitanMovement(seat) {
      return options.getTitanMovement?.(seat, false, false) || options.getTitanMovement?.(seat, false, true)
        || options.getTitanMovement?.(seat, true, false);
    }

    function titanSpeed(seat) {
      if (forcedMove() || losState.abilityMove) return forcedSpeeds[seat];
      return losState.titanSpeeds[seat] ?? options.normalSpeed?.(seat) ?? 5;
    }

    function titanMovement(seat, map = currentMap()) {
      if (options.getTitanMovement) return options.getTitanMovement(seat, forcedMove(), losState.abilityMove);
      const stored = nativeTitanMoves.get(seat);
      if (!stored) return null;
      const pieces = window.BattleTerrain.getBoardPieces(map, options.getApostle(), options.getLevel());
      const cell = pieces.titans[seat];
      const last = stored.route.at(-1);
      if (stored.setupKey !== map.setupKey || cell?.column !== last.column || cell?.row !== last.row) {
        nativeTitanMoves.delete(seat);
        return null;
      }
      return stored;
    }

    function apostleMovement(map) {
      if (options.getApostleMovement) return options.getApostleMovement();
      if (nativeApostleMovement && (nativeApostleMovement.map === options.getMap() || sameMap(nativeApostleMovement.map, map))) {
        return nativeApostleMovement.move;
      }
      nativeApostleMovement = null;
      return null;
    }

    function apostleSpeed(map) {
      const speed = window.BattleTerrain.getApostleProfile(options.getApostle(), losLevel(map))?.speed;
      return apostleLimit ?? (Number.isFinite(speed) ? speed : null);
    }

    function currentTacticalState(map) {
      if (!losState.mode) return losState;
      const { weapon, selectedTitan } = losState;
      const equipped = options.boardWeapon?.(selectedTitan);
      const bossMovement = losState.mode === "apostle-move" ? apostleMovement(map) : null;
      const titanMove = losState.mode === "titan-move" ? titanMovement(selectedTitan, map) : null;
      return {
        ...losState, source: losState.mode.startsWith("apostle-") ? "apostle" : "titan",
        moveSpeed: options.canExecuteMove?.(selectedTitan, forcedMove(), losState.abilityMove) === false
          ? 0 : titanMove?.remaining ?? titanSpeed(selectedTitan),
        forced: forcedMove(),
        visited: titanMove?.route,
        ...(losState.mode === "apostle-move" && { apostleMoveRemaining: bossMovement ? bossMovement.remaining : apostleSpeed(map) }),
        weapon: equipped?.range || window.BattleLOS.normalizeWeapon(weapon.kind === "reach" ? { kind: "reach", max: weapon.reach } : weapon),
        noWeapon: Boolean(options.boardWeapon && !equipped?.range), previewPoint: null,
      };
    }

    function renderTactics(map) {
      if (!tactics) return;
      const mode = losState.mode;
      const moving = mode === "titan-move";
      const attacking = mode === "titan-attack";
      const bossSight = mode === "apostle-sight";
      const bossMove = mode === "apostle-move";
      const names = options.titanNames?.() || [];
      const pieces = window.BattleTerrain.getBoardPieces(map, options.getApostle(), options.getLevel());
      const managed = Boolean(options.boardWeapon);
      const equipment = options.boardWeapon?.(losState.selectedTitan);
      const control = key => tactics.querySelector(`[data-board-${key}]`);
      for (const item of ["", ...tacticModes]) {
        control(`mode="${item}"`).setAttribute("aria-pressed", String(item === mode));
      }
      for (const [name, visible] of [
        ["titan", moving || attacking], ["speed", moving], ["forced", moving && Boolean(options.forcedByPhase)], ["apostle-speed", bossMove && editBoard()], ["weapon", attacking && !managed],
        ["min", attacking && !managed && losState.weapon.kind === "ranged"], ["max", attacking && !managed && losState.weapon.kind !== "melee"],
        ["facing", editBoard()],
      ]) control(`${name}-field`).hidden = !visible;
      const seats = control("titan");
      const portraits = options.heroPortraits?.() || [];
      const oldSeat = seats.contains(document.activeElement) ? document.activeElement.dataset.boardTitanSeat : null;
      const buttons = pieces.titans.map((piece, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.boardTitanSeat = index;
        button.disabled = options.deadSeats?.().includes(index) === true || options.canMoveTitan?.(index) === false;
        button.setAttribute("aria-pressed", String(index === losState.selectedTitan));
        button.title = coordinateLabel(piece.row, piece.column);
        if (portraits[index]) {
          const image = document.createElement("img");
          image.src = portraits[index];
          image.alt = "";
          button.append(image);
        }
        button.append(names[index] || `泰坦 ${index + 1}`);
        return button;
      });
      seats.replaceChildren(...buttons);
      if (oldSeat != null && !buttons[oldSeat]?.disabled) buttons[oldSeat]?.focus({ preventScroll: true });
      const movement = moving ? titanMovement(losState.selectedTitan, map) : null;
      const speed = movement?.speed ?? titanSpeed(losState.selectedTitan);
      const moveBlocked = options.canExecuteMove?.(losState.selectedTitan, forcedMove(), losState.abilityMove) === false;
      const remaining = moveBlocked ? 0 : movement?.remaining ?? speed;
      const ability = control("ability-move");
      if (ability) {
        ability.closest("label").hidden = !moving || forcedMove() || options.forcedByPhase?.();
        ability.checked = losState.abilityMove;
        ability.disabled = Boolean(movement);
      }
      const preview = control("preview-destination");
      if (preview) {
        preview.hidden = !moving || !equipment?.range || forcedMove() || losState.abilityMove;
        preview.setAttribute("aria-pressed", String(losState.previewDestination));
        preview.textContent = losState.previewDestination ? "结束落点预览" : "预览落点的射程与视线";
      }
      const speedInput = control("speed");
      if (movement || speedInput !== document.activeElement) speedInput.value = speed;
      const forced = control("forced");
      forced.checked = forcedMove();
      forced.disabled = options.forcedByPhase?.() === true || Boolean(movement);
      if (managed) control('mode="titan-attack"').disabled =
        Boolean(options.getTitanMovement?.(losState.selectedTitan, false, false));
      speedInput.disabled = Boolean(movement);
      for (const step of control("speed-field").querySelectorAll("[data-board-speed-step]")) {
        const bound = Number(step.dataset.boardSpeedStep) < 0 ? Number(speedInput.min) : Number(speedInput.max);
        step.disabled = speedInput.disabled || speed === bound;
      }
      const bossMovement = bossMove ? apostleMovement(map) : null;
      const bossSpeed = bossMovement ? bossMovement.speed : apostleSpeed(map);
      const bossRemaining = bossMovement ? bossMovement.remaining : bossSpeed;
      const bossInput = control("apostle-speed");
      if (bossMovement || bossInput !== document.activeElement) bossInput.value = bossSpeed ?? "";
      bossInput.placeholder = "不限";
      bossInput.disabled = Boolean(bossMovement);
      const canUndo = (moving && movement && options.canMoveTitan?.(losState.selectedTitan) !== false)
        || (bossMove && bossMovement && editBoard());
      control("undo-move").hidden = !canUndo || moving && Boolean(movement?.resumeId && !movement.clicks.length);
      control("end-move").hidden = !canUndo;
      control("weapon").value = losState.weapon.kind;
      control("min").value = losState.weapon.min;
      control("max").value = losState.weapon.kind === "reach" ? losState.weapon.reach : losState.weapon.max;
      tactics.querySelectorAll("[data-board-face]").forEach(button => {
        button.setAttribute("aria-pressed", String(Number(button.dataset.boardFace) === pieces.apostle.facing));
        button.disabled = !editBoard();
      });
      control("place-boss").hidden = !editBoard();
      control("place-boss").textContent = bossMove ? "骇物移动中" : "移动骇物";
      const target = lastOverlay?.weaponTarget;
      const previewPoint = moving && losState.previewDestination && losState.previewPoint;
      const previewTarget = lastWeaponPreview?.weaponTarget;
      const rangeText = (result, previewing = false) => result
        ? `距骇物 ${result.distance} 格 · ${result.inRange ? "射程内" : "射程外"} · ${result.visible ? "有视线" : "视线受阻"}${result.legal ? (previewing ? " · 可从此格攻击" : " · 可宣告") : ""}` : "";

      control("tactics-info").textContent = moving ? '剩余步数 ' + remaining + ' / ' + speed
          + (forcedMove() ? ' · 非主动移动，按卡牌填写格数并手动结算冲撞、移位等效果。'
            : losState.abilityMove ? ' · 按牌面执行主动移动。'
            : moveBlocked ? ' · 普通移动当前不可用。'
              : losState.previewDestination ? (previewTarget ? ` · 预览 ${coordinateLabel(previewPoint.row, previewPoint.column)} · ${rangeText(previewTarget, true)}` : ' · 点一个可达格预览。')
              : remaining ? ' · 绿格数字为所需步数。本次走过的格子可用撤回回到。' : ' · 可以撤回上一步或结束本次移动。')
        : attacking ? (managed && !equipment?.range ? "选择武器并核对有效射程。" : "金框显示武器射程。")
          + (target ? rangeText(target) : "")
          : bossMove ? (bossRemaining === null ? "步数不限" : '剩余步数 ' + bossRemaining + ' / ' + bossSpeed)
            + " · 点目的地的左上占格，沿正交路线移动。"
            : bossSight ? "紫底表示骇物视线，斜纹表示盲区。" : "选择模式开始操作棋子。";
    }

    function setTacticalMode(mode) {
      losState.mode = hasTactics(mode) ? mode : "";
      losState.previewPoint = null;
      losState.previewDestination = false;
      if (mode !== "titan-move") losState.abilityMove = false;
      losState.active = Boolean(losState.mode);
      selectedId = "";
      renderLosAndNotify();
    }

    function endTitanMovement() {
      const seat = losState.selectedTitan;
      const move = options.canMoveTitan?.(seat) !== false && titanMovement(seat);
      const forced = forcedMove();
      const ability = losState.abilityMove;
      if (move && !options.onTitanEndMove) nativeTitanMoves.delete(seat);
      losState.forced = false;
      setTacticalMode("");
      if (move) options.onTitanEndMove?.(seat, move, forced, ability);
    }

    function endApostleMovement() {
      const move = editBoard() ? apostleMovement(currentMap()) : null;
      if (move && !options.onApostleEndMove) nativeApostleMovement = null;
      setTacticalMode("");
      if (move) options.onApostleEndMove?.(move);
    }

    function undoMovement() {
      const map = currentMap();
      const boss = losState.mode === "apostle-move";
      const seat = losState.selectedTitan;
      if (boss ? !editBoard() : options.canMoveTitan?.(seat) === false) return;
      const move = boss ? apostleMovement(map) : titanMovement(seat, map);
      if (!move) return;
      if (boss && options.onApostleUndoMove) return options.onApostleUndoMove(move);
      if (!boss && options.onTitanUndoMove) return options.onTitanUndoMove(seat, move, forcedMove(), losState.abilityMove);
      const { origin, previous } = window.BattleLOS.rewindTitanMove(move);
      const pieces = window.BattleTerrain.getBoardPieces(map, options.getApostle(), options.getLevel());
      const next = { ...map, pieces };
      if (boss) {
        Object.assign(pieces.apostle, origin);
        nativeApostleMovement = nativeApostleTrail = previous ? { map: next, move: previous } : null;
      } else {
        pieces.titans[seat] = origin;
        if (previous) nativeTitanMoves.set(seat, { ...previous, setupKey: map.setupKey });
        else nativeTitanMoves.delete(seat);
        nativeTitanTrail = previous ? { map: next, move: previous } : null;
      }
      commit(next);
      options.onLosChange?.();
    }

    if (tactics) {
      tactics.querySelector("[data-board-undo-move]").addEventListener("click", undoMovement);
      tactics.querySelector("[data-board-end-move]").addEventListener("click", () =>
        losState.mode === "apostle-move" ? endApostleMovement() : endTitanMovement());
      for (const mode of ["", ...tacticModes]) {
        tactics.querySelector(`[data-board-mode="${mode}"]`).addEventListener("click", () => {
          if (losState.mode === mode && mode === "titan-move") return endTitanMovement();
          if (mode === "titan-attack" && hasTitanMovement(losState.selectedTitan)) return;
          if (losState.mode === mode && mode === "apostle-move") return endApostleMovement();
          setTacticalMode(losState.mode === mode ? "" : mode);
        });
      }
      tactics.addEventListener("click", event => {
        const speedStep = event.target.closest("[data-board-speed-step]");
        if (speedStep) {
          const input = tactics.querySelector("[data-board-speed]");
          const speed = titanSpeed(losState.selectedTitan);
          if (speedStep.disabled || input.disabled) return;
          input.value = Math.max(Number(input.min), Math.min(Number(input.max), speed + Number(speedStep.dataset.boardSpeedStep)));
          input.dispatchEvent(new Event("change", { bubbles: true }));
          return;
        }
        if (event.target.closest("[data-board-preview-destination]")) {
          losState.previewDestination = !losState.previewDestination;
          losState.previewPoint = null;
          renderMap();
          return;
        }
        const seat = event.target.closest("[data-board-titan-seat]");
        if (seat && !seat.disabled) return selectTitan(Number(seat.dataset.boardTitanSeat));
        const button = event.target.closest("[data-board-face]");
        if (!button || !editBoard()) return;
        const facing = Number(button.dataset.boardFace);
        if (options.onApostleFace) return options.onApostleFace(facing);
        const map = ensureMap();
        const pieces = window.BattleTerrain.getBoardPieces(map, options.getApostle(), options.getLevel());
        if (pieces.apostle.facing === facing) return;
        pieces.apostle.facing = facing;
        const next = { ...map, pieces };
        if (nativeApostleMovement?.map === options.getMap()) nativeApostleMovement.map = next;
        if (nativeApostleTrail?.map === options.getMap()) nativeApostleTrail.map = next;
        commit(next);
        options.onLosChange?.();
      });
      tactics.addEventListener("change", event => {
        const field = event.target;
        const numeric = Number(field.value);
        if (field.matches("[data-board-forced]")) {
          losState.forced = field.checked;
          losState.abilityMove = false;
          losState.previewDestination = false;
          losState.previewPoint = null;
        }
        if (field.matches("[data-board-ability-move]")) {
          losState.abilityMove = field.checked;
          losState.previewDestination = false;
          losState.previewPoint = null;
        }
        if (field.matches("[data-board-speed]") && !titanMovement(losState.selectedTitan)) {
          const speeds = forcedMove() || losState.abilityMove ? forcedSpeeds : losState.titanSpeeds;
          speeds[losState.selectedTitan] = Math.min(20, Math.max(0, Math.round(numeric)));
        }
        if (field.matches("[data-board-apostle-speed]") && !apostleMovement(currentMap())) {
          apostleLimit = field.value === "" ? undefined : Math.min(32, Math.max(0, Math.round(numeric)));
        }
        if (field.matches("[data-board-weapon]")) losState.weapon.kind = field.value;
        if (field.matches("[data-board-min]")) {
          losState.weapon.min = Math.min(32, Math.max(2, Math.round(numeric)));
          losState.weapon.max = Math.max(losState.weapon.min, losState.weapon.max);
        }
        if (field.matches("[data-board-max]")) {
          const key = losState.weapon.kind === "reach" ? "reach" : "max";
          losState.weapon[key] = Math.min(32, Math.max(key === "reach" ? 1 : losState.weapon.min, Math.round(numeric)));
        }
        renderLosAndNotify();
      });
    }

    function tacticalClick(column, row) {
      const mode = losState.mode;
      if (mode === "titan-attack" || !Number.isFinite(column) || !Number.isFinite(row)) return;
      const map = ensureMap();
      const pieces = window.BattleTerrain.getBoardPieces(map, options.getApostle(), options.getLevel());
      if (mode === "titan-move") {
        const seat = losState.selectedTitan;
        if (options.canMoveTitan?.(seat) === false) return;
        const point = window.BattleTerrain.boardCell({ column, row });
        const route = window.BattleLOS.titanMoveRoute(lastOverlay, point);
        if (!route) return;
        if (losState.previewDestination) {
          losState.previewPoint = point;
          renderMap();
          return;
        }
        if (options.canExecuteMove?.(seat, forcedMove(), losState.abilityMove) === false) return;
        if (options.onTitanMove) options.onTitanMove(seat, point, titanSpeed(seat), titanMovement(seat, map), forcedMove(), losState.abilityMove);
        else {
          pieces.titans[seat] = point;
          const next = { ...map, pieces };
          const active = titanMovement(seat, map);
          const move = window.BattleLOS.appendTitanMove(active, {
            seat, speed: active?.speed ?? titanSpeed(seat), route,
          });
          nativeTitanMoves.set(seat, { ...move, setupKey: map.setupKey });
          nativeTitanTrail = { map: next, move };
          commit(next);
          options.onLosChange?.();
        }
      } else if (mode === "apostle-move" && editBoard()) {
        const clicked = window.BattleTerrain.boardCell({ column, row });
        const destination = window.BattleLOS.apostleMoveDestination(lastOverlay, clicked);
        if (!destination) {
          tactics.querySelector("[data-board-tactics-info]").textContent = "此格无法容纳骇物的完整占格。";
          return;
        }
        const position = { column: destination.c, row: destination.r };
        const route = window.BattleLOS.apostleMoveRoute(pieces.apostle, position);
        const active = apostleMovement(map);
        const speed = active ? active.speed : apostleSpeed(map);
        const remaining = active ? active.remaining : speed;
        if (route.length < 2) return;
        if (remaining !== null && route.length - 1 > remaining) {
          tactics.querySelector("[data-board-tactics-info]").textContent = "目的格超出剩余步数（" + remaining + " 格）。";
          return;
        }
        if (options.onApostleMove) return options.onApostleMove(position, speed);
        Object.assign(pieces.apostle, position);
        const next = { ...map, pieces };
        const move = window.BattleLOS.appendTitanMove(active, { speed, route });
        nativeApostleMovement = nativeApostleTrail = { map: next, move };
        commit(next);
        options.onLosChange?.();
      }
    }

    function renderTerrain(map) {
      renderTerrainOptions(map);
      terrainLayer.replaceChildren();
      window.BattleTerrain.getMapTiles(map).forEach((placement) => {
        const button = document.createElement("button");
        const definition = window.BattleTerrain.catalog[placement.name] || {};
        button.type = "button";
        button.className = `battle-map-terrain${placement.id === selectedId ? " selected" : ""}`;
        button.dataset.terrainId = placement.id;
        button.setAttribute("aria-label", placement.name);
        button.title = `${placement.name}（双击选中，再次双击取消）`;
        applyPlacementStyle(button, placement);
        if (definition.special && !definition.file) {
          renderSpecialTerrain(button, placement);
        } else {
          const image = document.createElement("img");
          const sources = window.BattleTerrain.getAssetSources(placement, options.assetBase);
          image.src = sources[0] || "";
          if (sources[1]) {
            image.addEventListener("error", () => {
              if (image.src !== sources[1]) image.src = sources[1];
            });
          }
          image.alt = "";
          image.style.transform = window.BattleTerrain.getTileFlipTransform(placement);
          button.appendChild(image);
        }
        button.addEventListener("click", (event) => {
          // 双击前的两次单击都不能移动地形或重建按钮，否则双击无法触发。
          if (!losState.active) event.stopPropagation();
        });
        button.addEventListener("dblclick", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (losState.active || !editBoard()) return;
          selectedId = selectedId === placement.id ? "" : placement.id;
          renderMap();
        });
        terrainLayer.appendChild(button);
      });
      renderLightCoverage(map);
      renderSelection(map);
      renderTerrainCards(map);
    }

    let terrainKey, setupOptionsKey, coordinatesVisible;
    function renderMap(map = ensureMap()) {
      const choices = availableSetupOptions();
      const nextSetup = JSON.stringify([map.setupId, choices]);
      if (nextSetup !== setupOptionsKey) {
        renderSetupOptions(map, choices);
        setupOptionsKey = nextSetup;
      }

      // Moving pieces and changing overlays leave the static map layers intact.
      const nextTerrain = JSON.stringify([options.getApostle(), selectedId, map.terrain]);
      if (nextTerrain !== terrainKey) {
        renderTerrain(map);
        terrainKey = nextTerrain;
      }
      const showCoordinates = map.showCoordinates === true;
      if (showCoordinates !== coordinatesVisible) {
        board.classList?.toggle("coordinates-visible", showCoordinates);
        renderCoordinates(map);
        if (coordinatesToggle) {
          coordinatesToggle.setAttribute("aria-pressed", showCoordinates ? "true" : "false");
          coordinatesToggle.textContent = showCoordinates ? "隐藏坐标" : "显示坐标";
        }
        coordinatesVisible = showCoordinates;
      }
      startsToggle.checked = map.showStarts !== false;
      renderStarts(map);
      renderLos(map);
      renderLosControl(map);
      renderTactics(map);
    }

    function updateSelected(transform) {
      if (!editBoard()) return;
      const map = ensureMap();
      const index = map.terrain.findIndex((item) => item.id === selectedId);
      if (index < 0) return;
      map.terrain[index] = transform({ ...map.terrain[index] });
      commit(map);
    }

    // losState 不在 battleMap 里，所以它的改动不会经过 commit()/setMap()，得单独通知
    // 一次，否则第二屏要等下一次抽卡之类的操作才跟着变。
    function renderLosAndNotify() {
      renderMap(ensureMap());
      options.onLosChange?.();
    }

    function boardClickPoint(event) {
      const rect = board.getBoundingClientRect();
      return {
        column: (event.clientX - rect.left) / rect.width * (window.BattleLOS?.COLUMNS ?? 20) + 0.5,
        row: (rect.top + rect.height - event.clientY) / rect.height * (window.BattleLOS?.ROWS ?? 14) + 0.5,
      };
    }

    if (options.onBoardPoint) board.addEventListener("click", event => {
      if (event.detail && options.onBoardPoint(window.BattleTerrain.boardCell(boardClickPoint(event)))) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);

    board.addEventListener("click", (event) => {
      const { column, row } = boardClickPoint(event);
      if (hasTactics(losState.mode)) return tacticalClick(column, row);
      // In LoS mode, a board click sets the source anchor instead of moving terrain.
      if (losState.active) {
        const profile = losProfile(ensureMap());
        if (!profile || losState.pathMode === "source" || !losState.anchor) {
          losState.anchor = { column, row };
          losState.moveTarget = null;
          losState.pathMode = profile ? "target" : "source";
        } else {
          losState.moveTarget = { column, row };
          losState.pathMode = "target";
        }
        renderLosAndNotify();
        return;
      }
      if (!selectedId) return;
      updateSelected((placement) => window.BattleTerrain.snapPlacement(placement, column, row));
    });

    losToggle?.addEventListener("click", () => {
      losState.active = !!losState.mode || !losState.active;
      losState.mode = "";
      if (!losState.active) {
        losState.anchor = null;
        losState.moveTarget = null;
        losState.pathMode = "source";
      }
      renderLosAndNotify();
    });

    losSourceSelect?.addEventListener("change", () => {
      losState.source = losSourceSelect.value;
      losState.moveTarget = null;
      losState.pathMode = "source";
      renderLosAndNotify();
    });

    losDimToggle?.addEventListener("change", () => {
      losState.dim = losDimToggle.checked;
      renderLosAndNotify();
    });

    // 高地是手动开关，但自动跟随泰坦位置。玩家手动切换时同步 lastOnHigh，避免下一次
    // 重绘（还没跨越边界）又把手动选择覆盖掉。
    losElevatedToggle?.addEventListener("change", () => {
      losState.elevated = losElevatedToggle.checked;
      lastOnHigh = sourceOnHighGround(ensureMap());
      renderLosAndNotify();
    });

    losRangeToggle?.addEventListener("change", () => {
      losState.showRange = losRangeToggle.checked;
      renderLosAndNotify();
    });

    // 攻击距离：近战填 1，远程 AI 牌按牌面写的距离填。
    const REACH_MIN = 0;
    const REACH_MAX = 20;
    // 把任意输入收敛成 0–20 的整数；空值/乱填退回下限。
    function normalizeReach(value) {
      const numeric = Math.round(Number(value));
      if (!Number.isFinite(numeric)) return REACH_MIN;
      return Math.min(REACH_MAX, Math.max(REACH_MIN, numeric));
    }
    // −／+ 与手动输入走同一条路：改 losState.reach → 重画 → 通知第二屏。
    function setReach(value) {
      const next = normalizeReach(value);
      if (losReachInput) losReachInput.value = String(next);
      if (next === losState.reach) return;
      losState.reach = next;
      renderLosAndNotify();
    }
    // 步进器按钮到边界就置灰，让「不能再调」一眼可见。
    function syncReachButtons() {
      if (losReachDown) losReachDown.disabled = losState.reach <= REACH_MIN;
      if (losReachUp) losReachUp.disabled = losState.reach >= REACH_MAX;
    }

    losReachDown?.addEventListener("click", () => setReach(losState.reach - 1));
    losReachUp?.addEventListener("click", () => setReach(losState.reach + 1));

    losReachInput?.addEventListener("input", () => {
      const numeric = Math.round(Number(losReachInput.value));
      // 输入框清空或填了非数字时先不动，等 blur 再收敛，免得打字打到一半被改掉。
      if (!Number.isFinite(numeric)) return;
      losState.reach = normalizeReach(numeric);
      renderLosAndNotify();
    });

    // 失焦时把输入框拉回合法的整数，避免留下空框或 37 这种越界值。
    losReachInput?.addEventListener("blur", () => {
      losReachInput.value = String(losState.reach);
    });

    losFacingSelect?.addEventListener("change", () => {
      const value = losFacingSelect.value;
      losState.facing = value === "auto" ? null : Number(value);
      renderLosAndNotify();
    });

    losPathSourceButton?.addEventListener("click", () => {
      losState.pathMode = "source";
      renderLosAndNotify();
    });

    losPathTargetButton?.addEventListener("click", () => {
      if (!losState.anchor) return;
      losState.pathMode = "target";
      renderLosAndNotify();
    });

    losPathClearButton?.addEventListener("click", () => {
      losState.moveTarget = null;
      losState.pathMode = losState.anchor ? "target" : "source";
      renderLosAndNotify();
    });

    rotateLeftButton.addEventListener("click", () => {
      updateSelected((placement) => {
        const rotated = { ...placement, rotation: (placement.rotation + 270) % 360 };
        return window.BattleTerrain.snapPlacement(rotated, rotated.column, rotated.row);
      });
    });

    rotateRightButton.addEventListener("click", () => {
      updateSelected((placement) => {
        const rotated = { ...placement, rotation: (placement.rotation + 90) % 360 };
        return window.BattleTerrain.snapPlacement(rotated, rotated.column, rotated.row);
      });
    });

    flipButton.addEventListener("click", () => {
      updateSelected((placement) => ({ ...placement, flipped: !placement.flipped }));
    });

    deleteButton.addEventListener("click", () => {
      const map = ensureMap();
      map.terrain = map.terrain.filter((item) => item.id !== selectedId);
      selectedId = "";
      commit(map);
    });

    addButton.addEventListener("click", () => {
      const map = ensureMap();
      const name = terrainSelect.value;
      if (!window.BattleTerrain.catalog[name]) return;
      const placement = window.BattleTerrain.snapPlacement({
        id: `terrain-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        row: 7.5,
        column: 10.5,
        rotation: 180,
        flipped: false,
      }, 10.5, 7.5);
      map.terrain.push(placement);
      selectedId = placement.id;
      commit(map);
    });

    startsToggle.addEventListener("change", () => {
      const map = ensureMap();
      map.showStarts = startsToggle.checked;
      commit(map);
    });

    coordinatesToggle?.addEventListener("click", () => {
      const map = ensureMap();
      map.showCoordinates = map.showCoordinates !== true;
      commit(map);
    });

    setupSelect.addEventListener("change", () => {
      if (!availableSetupOptions().some((choice) => choice.id === setupSelect.value)) {
        renderSetupOptions(ensureMap());
        return;
      }
      selectedId = "";
      commit(window.BattleTerrain.createBattleMap(
        options.getApostle(),
        options.getLevel(),
        setupSelect.value
      ));
    });

    resetButton.addEventListener("click", () => {
      selectedId = "";
      commit(window.BattleTerrain.createBattleMap(
        options.getApostle(),
        options.getLevel(),
        options.getFixedSetup?.() || (setupControl.hidden ? undefined : setupSelect.value)
      ));
    });

    return {
      render() { renderMap(); },
      weaponTarget(seat, range) {
        return window.BattleLOS.buildLosOverlay(currentMap(),
          { active: true, mode: "titan-attack", selectedTitan: seat, weapon: range }, window.BattleTerrain,
          options.getApostle(), { level: options.getLevel(), deadSeats: options.deadSeats?.(), autoElevated: true }).weaponTarget;
      },
      openTitanAttack(seat) {
        if (!tactics || options.allowTacticalControls === false || hasTitanMovement(seat)) return false;
        losState.selectedTitan = seat;
        setTacticalMode("titan-attack");
        return true;
      },
      openTitanMovement(seat, ability = false, forced = false) {
        if (!tactics || options.allowTacticalControls === false || options.canMoveTitan?.(seat) === false) return false;
        losState.selectedTitan = seat;
        losState.forced = forced;
        losState.abilityMove = ability;
        setTacticalMode("titan-move");
        return true;
      },
      closeFinishedMovement(seat) {
        if (losState.mode === "titan-move" && losState.selectedTitan === seat && !forcedMove()) setTacticalMode("");
      },
      // 第二屏要画同样的标注，但 losState 不属于 battleMap（不该写进存档），所以单独
      // 导出一份可序列化快照，由 index.html 塞进第二屏 payload 的 los 字段。
      applyTacticalSnapshot(snapshot = {}) {
        if (snapshot.active !== false && !hasTactics(snapshot.mode)) return;
        losState.mode = snapshot.active === false ? "" : snapshot.mode;
        losState.active = Boolean(losState.mode);
        if (snapshot.elevated !== undefined) lastOnHigh = losState.elevated = Boolean(snapshot.elevated);
        if (Number.isInteger(snapshot.selectedTitan)) losState.selectedTitan = snapshot.selectedTitan;
        if (snapshot.titanSpeeds) losState.titanSpeeds = snapshot.titanSpeeds.slice();
        losState.forced = snapshot.forced === true;
        if (losState.mode !== "titan-move") losState.abilityMove = false;
        if (snapshot.weaponControls) losState.weapon = { ...losState.weapon, ...snapshot.weaponControls };
        renderMap();
      },
      getLosSnapshot({ keepTactics = false } = {}) {
        const trailMap = options.getMap();
        const bossTrail = options.getApostleTrail?.() || (nativeApostleTrail?.map === trailMap ? nativeApostleTrail.move : null);
        const titanTrail = options.getTitanTrail?.() || (nativeTitanTrail?.map === trailMap ? nativeTitanTrail.move : null);
        if (!losState.active) return { active: false,
          ...(keepTactics && { mode: "", selectedTitan: losState.selectedTitan, titanSpeeds: losState.titanSpeeds.slice(),
            weaponControls: { ...losState.weapon }, forced: losState.forced, elevated: losState.elevated }),
          ...(bossTrail && { bossTrail }), ...(titanTrail && { titanTrail }),
        };
        if (hasTactics(losState.mode)) {
          const map = currentMap();
          const state = currentTacticalState(map);
          const pieces = window.BattleTerrain.getBoardPieces(map, options.getApostle(), options.getLevel());
          return {
            active: true, mode: state.mode, source: state.source, selectedTitan: state.selectedTitan,
            anchor: state.source === "apostle" ? pieces.apostle : pieces.titans[state.selectedTitan],
            facing: state.source === "apostle" ? pieces.apostle.facing : null,
            weapon: state.weapon, weaponControls: state.mode === "titan-attack" && options.boardWeapon && !state.noWeapon
              ? { ...state.weapon, reach: state.weapon.max } : { ...losState.weapon },
            moveSpeed: state.moveSpeed, visited: state.visited, forced: losState.forced, apostleMoveRemaining: state.apostleMoveRemaining, titanSpeeds: state.titanSpeeds.slice(),
            bossTrail,
            titanTrail,
            elevated: state.elevated, level: options.getLevel(),
          };
        }
        const profile = losProfile(currentMap());
        return {
          active: true,
          source: losState.source,
          anchor: losState.anchor
            ? { column: losState.anchor.column, row: losState.anchor.row }
            : null,
          dim: losState.dim,
          // elevated 进快照：主屏（含自动勾选的结果）是唯一真相，第二屏照搬即可，
          // 不在引擎里按位置重算，这样两屏永远一致、也尊重玩家的手动选择。
          elevated: losState.elevated,
          showRange: losState.showRange,
          reach: losState.reach,
          // 移速跟着快照走：第二屏没有 Boss 等级属性表，照搬这个数才能和主屏逐格一致。
          // 快照要过 JSON，而 JSON 会把 Infinity 变成 null，所以 ∞ 用「∞」字符串表示；
          // 泰坦没有面板数据，干脆不传这个字段（传 null 会被当成 0）。
          ...(profile ? { speed: profile.speed === Infinity ? "∞" : profile.speed } : {}),
          facing: losState.facing,
          moveTarget: losState.moveTarget
            ? { column: losState.moveTarget.column, row: losState.moveTarget.row }
            : null,
        };
      },
      reset() {
        selectedId = "";
        commit(window.BattleTerrain.createBattleMap(
          options.getApostle(),
          options.getLevel(),
          options.getFixedSetup?.() || (setupControl.hidden ? undefined : setupSelect.value)
        ));
      },
    };
  }

  window.BattleMapControl = { create, getTerrainOrder };
})();
