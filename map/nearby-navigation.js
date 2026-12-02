(() => {
  const directions = [
    ["upper-left", "左上", -1, -1], ["up", "上", 0, -1], ["upper-right", "右上", 1, -1],
    ["left", "左", -1, 0], ["current", "当前位置", 0, 0], ["right", "右", 1, 0],
    ["lower-left", "左下", -1, 1], ["down", "下", 0, 1], ["lower-right", "右下", 1, 1],
  ];
  const edges = { up: ["TOP", "BOTTOM"], right: ["RIGHT", "LEFT"],
    down: ["BOTTOM", "TOP"], left: ["LEFT", "RIGHT"] };
  // Keys match the printed edge markers, including the parallel passages on 010.
  const splitC1Faces = {
    "009-alt": { TOP_MIDDLE: "α", LEFT_MIDDLE: "α", RIGHT_TOP: "α", RIGHT_BOTTOM: "β", BOTTOM_MIDDLE: "β" },
    "010": { TOP_MIDDLE: "α", LEFT_TOP: "α", RIGHT_TOP: "α", LEFT_BOTTOM: "β", RIGHT_BOTTOM: "β", BOTTOM_MIDDLE: "β" },
    "018-alt": { LEFT_MIDDLE: "α", RIGHT_MIDDLE: "β" },
    "035-alt": { LEFT_MIDDLE: "α", BOTTOM_MIDDLE: "α", TOP_MIDDLE: "β", RIGHT_MIDDLE: "β" },
  };
  const routeLanes = ["α", "β"];
  const layouts = new WeakMap();

  function splitFace(cycle, state, id) {
    return cycle.id === "c1" && splitC1Faces[id + (state.tileVariants?.[id] === "alternate" ? "-alt" : "")];
  }

  function currentRoute(cycle, state) {
    return splitFace(cycle, state, state.currentTile) && routeLanes.includes(state.argoRoute) ? state.argoRoute : "";
  }

  function routeOptions(cycle, state, tile, direction) {
    const edge = edges[direction];
    if (!edge) return [];
    const [outgoing, incoming] = edge;
    const id = window.ATO_NEMESIS_PATH.effectiveTile(cycle, state, tile).neighbors?.[direction];
    const destination = id && cycle.tiles.find(candidate => candidate.id === id);
    if (!destination) return [];

    const origin = splitFace(cycle, state, tile.id);
    const target = splitFace(cycle, state, id);
    const suffixes = (ports, side) => Object.keys(ports).filter(key => key.startsWith(side + "_"));
    const from = origin ? suffixes(origin, outgoing).filter(port => origin[port] === currentRoute(cycle, state)) : [];
    if (origin && !from.length) return [];
    if (!target) return [{ id, lane: "" }];

    const to = suffixes(target, incoming);
    const matching = origin ? to.filter(port => from.some(source => source.split("_")[1] === port.split("_")[1])) : to;
    return [...new Set(matching.map(port => target[port]))].map(lane => ({ id, lane }));
  }

  function nearbyTiles(cycle, state) {
    const current = cycle?.tiles.find(tile => tile.id === state?.currentTile);
    if (!current) return [];
    if (!layouts.has(cycle)) layouts.set(cycle, window.ATO_NEMESIS_PATH.displayLayout(cycle));
    const layout = layouts.get(cycle);
    const origin = layout.position(current);
    const byId = new Map(cycle.tiles.map(tile => [tile.id, tile]));
    const neighbors = new Map();
    for (const tile of cycle.tiles) {
      if (tile.id === current.id) continue;
      const position = layout.position(tile);
      const x = (position.x - origin.x) / layout.tileWidth;
      const y = (position.y - origin.y) / layout.tileWidth;
      const dx = Math.round(x), dy = Math.round(y);
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || (!dx && !dy)) continue;
      const distance = Math.hypot(x - dx, y - dy);
      const key = `${dx},${dy}`;
      if (distance <= 0.4 && distance < (neighbors.get(key)?.distance ?? Infinity)) {
        neighbors.set(key, { tile, distance });
      }
    }
    return directions.map(([direction, label, dx, dy]) => {
      const routes = routeOptions(cycle, state, current, direction);
      const route = byId.get(routes[0]?.id);
      const tile = direction === "current" ? current : route || neighbors.get(`${dx},${dy}`)?.tile;
      return { direction, label, tile, available: Boolean(route), routes };
    });
  }

  function revealed(state, id) {
    const markers = state.tokens?.markers?.[id];
    return Boolean(state.explored?.[id] || state.previewRevealed?.[id]
      || markers?.hs || markers?.ENGIN || markers?.night_nymph);
  }

  function revealedFace(cycle, state, tile) {
    if (state.tileVariants?.[tile.id] === "alternate") {
      if (cycle.id === "c5") return tile.back || tile.front;
      if (cycle.id === "c1" && Object.hasOwn(window.ATO_NEMESIS_PATH.c1AlternateTileConnections, tile.id)) {
        return `./images/c1-tile-${tile.id}-alt-front.jpg`;
      }
    }
    return tile.front;
  }

  window.ATO_MAP_NAVIGATION = { nearbyTiles, routeOptions, splitFace, currentRoute, revealed, revealedFace };
})();
