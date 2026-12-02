(function () {
  const svgNS = "http://www.w3.org/2000/svg";
  const accents = ["#79d1ef", "#f1c57d", "#b8df97", "#d8a8f9"];
  const forcedRoles = {
    source: { label: "来源", accent: "#82dfff" },
    target: { label: "目标", accent: "#ffa78b" },
  };
  let nextClip = 0;

  function spriteNode(document, sprite, facing) {
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", sprite.crop.join(" "));
    svg.setAttribute("aria-hidden", "true");
    if (sprite.restored) {
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.dataset.restoredArtwork = "true";
      const image = document.createElementNS(svgNS, "image");
      image.setAttribute("href", sprite.restored);
      image.setAttribute("width", "100"); image.setAttribute("height", "100");
      image.setAttribute("preserveAspectRatio", "xMidYMid meet"); svg.appendChild(image);
      const artworkFacing = sprite.artworkFacing ?? sprite.nativeFace * 90;
      const rotation = facing - artworkFacing;
      svg.style.transform = `rotate(${rotation}deg)`;
      if (sprite.artworkScale) svg.style.scale = sprite.artworkScale;
      return svg;
    }
    const defs = document.createElementNS(svgNS, "defs");
    const clip = document.createElementNS(svgNS, "clipPath");
    const path = document.createElementNS(svgNS, "path");
    const id = "battle-piece-clip-" + ++nextClip;
    clip.setAttribute("id", id);
    path.setAttribute("d", sprite.path);
    if (sprite.clipRule) path.setAttribute("clip-rule", sprite.clipRule);
    clip.appendChild(path);
    defs.appendChild(clip);
    const image = document.createElementNS(svgNS, "image");
    image.setAttribute("href", sprite.url);
    if (sprite.offset) {
      image.setAttribute("x", sprite.offset[0]);
      image.setAttribute("y", sprite.offset[1]);
    }
    image.setAttribute("width", sprite.size[0]);
    image.setAttribute("height", sprite.size[1]);
    image.setAttribute("clip-path", "url(#" + id + ")");
    if (sprite.nativeFace != null) svg.style.transform = "rotate(" + (facing - sprite.nativeFace * 90) + "deg)";
    svg.append(defs, image);
    return svg;
  }

  function drawTrail(layer, trail, boss = false, suggested = false, role, size = 1) {
    const route = trail?.route;
    if (!route || route.length < 2) return;
    const document = layer.ownerDocument;
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 20 14");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "battle-piece-trail" + (boss ? " battle-piece-boss-trail" : ""));
    svg.setAttribute("role", "img");
    if (suggested) svg.classList.add("battle-piece-suggested-route");
    if (role) svg.dataset.forcedRoute = role;
    const square = point => {
      const { column, row } = role ? window.ATO_FORCED_MOVEMENT.upperLeft(point, size) : point;
      return String.fromCharCode(64 + row) + column;
    };
    svg.setAttribute("aria-label", (role ? forcedRoles[role].label + "路线 " : suggested ? "AI 建议路线 " : boss ? "骇物正交移动路线 " : "泰坦移动路线 ") + route.map(square).join(" → "));
    svg.style.setProperty("--piece-accent", role ? forcedRoles[role].accent : suggested ? "#f9d478" : boss ? "#f4a284" : accents[trail.seat]);
    const line = document.createElementNS(svgNS, "polyline");
    line.setAttribute("points", route.map(({ column, row }) => (column - 0.5) + "," + (14.5 - row)).join(" "));
    line.setAttribute("vector-effect", "non-scaling-stroke");
    svg.appendChild(line);
    for (const [index, { column, row }] of route.entries()) {
      const dot = document.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", column - 0.5);
      dot.setAttribute("cy", 14.5 - row);
      dot.setAttribute("r", index === 0 ? 0.32 : 0.12);
      dot.setAttribute("class", index === 0 ? "trail-origin" : "trail-step");
      svg.appendChild(dot);
      if ((boss || role) && (index > 0 || suggested)) {
        const label = document.createElementNS(svgNS, "text");
        label.setAttribute("x", column - .5); label.setAttribute("y", (index === 0 ? 14.60 : 14.4) - row);
        label.setAttribute("class", "trail-step-number"); label.setAttribute("text-anchor", "middle");
        label.textContent = index === 0 ? (role ? forcedRoles[role].label[0] : "起") : String(index); svg.appendChild(label);
      }
    }
    layer.appendChild(svg);
  }

  function drawFootsteps(layer, points) {
    if (!points || points.length < 2) return;
    const document = layer.ownerDocument;
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 20 14");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "battle-piece-footsteps");
    svg.setAttribute("aria-hidden", "true");
    points.slice(0, -1).forEach((point, index) => {
      const next = points[index + 1];
      const angle = Math.atan2(next.column - point.column, next.row - point.row) * 180 / Math.PI;
      const path = document.createElementNS(svgNS, "path");
      path.setAttribute("d", "M-.19 .06Q-.29-.08-.19-.23Q-.1-.31-.05-.17L-.04-.02Z M.04 .19L.04 .07Q.11-.12.19-.06Q.27.04.18.2Z");
      path.setAttribute("transform", "translate(" + (point.column - .5) + " " + (14.5 - point.row) + ") rotate(" + angle + ")");
      svg.appendChild(path);
    });
    layer.appendChild(svg);
  }

  function drawPendingDirections(layer, decision) {
    if (!decision) return;
    const document = layer.ownerDocument;
    const overlay = document.createElementNS(svgNS, "svg");
    overlay.setAttribute("viewBox", "0 0 20 14");
    overlay.setAttribute("preserveAspectRatio", "none");
    overlay.setAttribute("class", "battle-piece-pending-directions");
    overlay.setAttribute("aria-hidden", "true");
    const { column, row } = decision.point;
    const x = column - .5, y = 14.5 - row;
    for (const option of decision.options) {
      const dx = option.point.column - column, dy = row - option.point.row;
      const arrow = document.createElementNS(svgNS, "path");
      const endX = x + dx * .86, endY = y + dy * .86;
      const baseX = endX - dx * .24, baseY = endY - dy * .24;
      arrow.dataset.forcedCandidate = option.id;
      arrow.setAttribute("d", `M${x + dx * .29} ${y + dy * .29} L${endX} ${endY}
        M${baseX - dy * .14} ${baseY + dx * .14} L${endX} ${endY} L${baseX + dy * .14} ${baseY - dx * .14}`);
      arrow.setAttribute("vector-effect", "non-scaling-stroke");
      overlay.appendChild(arrow);
    }
    layer.appendChild(overlay);
  }

  function drawPriorityLink(layer, boss, target, name) {
    if (!boss || !target) return;
    const document = layer.ownerDocument;
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 20 14");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "battle-piece-priority-link");
    svg.setAttribute("role", "img");
    const label = "首要目标状态 · " + name;
    svg.setAttribute("aria-label", label);
    const x = boss.column - .5, y = 14.5 - boss.row;
    const dx = target.column - boss.column, dy = boss.row - target.row;
    const distance = Math.hypot(dx, dy);
    const shape = document.createElementNS(svgNS, distance ? "path" : "circle");
    if (distance) {
      // Bow the thread away from a straight route to the same Titan.
      const bow = Math.min(.95, distance * .22);
      const midX = x + dx / 2 - dy / distance * bow;
      const midY = y + dy / 2 + dx / distance * bow;
      shape.setAttribute("d", `M${x} ${y} Q${midX} ${midY} ${x + dx} ${y + dy}`);
    } else {
      shape.setAttribute("cx", x);
      shape.setAttribute("cy", y);
      shape.setAttribute("r", .58);
      svg.classList.add("is-coincident");
    }
    shape.setAttribute("vector-effect", "non-scaling-stroke");
    svg.appendChild(shape);
    layer.appendChild(svg);
  }

  function drawAttackZone(layer, cells) {
    if (!cells?.length) return;
    const document = layer.ownerDocument;
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 20 14");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "battle-piece-attack-zone");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "骇物区域攻击 · " + cells.length + " 格");
    for (const { column, row } of cells) {
      const rect = document.createElementNS(svgNS, "rect");
      rect.setAttribute("x", column - 1);
      rect.setAttribute("y", 14 - row);
      rect.setAttribute("width", 1);
      rect.setAttribute("height", 1);
      rect.setAttribute("vector-effect", "non-scaling-stroke");
      svg.appendChild(rect);
    }
    layer.appendChild(svg);
  }

  function drawRouteGhost(layer, route, sprite, size, role, fallback) {
    if (!route?.finalCenter) return;
    const { column, row } = route.finalCenter;
    const document = layer.ownerDocument;
    const ghost = document.createElement("span");
    ghost.className = "battle-piece battle-piece-route-ghost";
    ghost.style.left = (column - 0.5) * 5 + "%";
    ghost.style.top = (14.5 - row) / 14 * 100 + "%";
    ghost.style.width = size * 5 + "%";
    ghost.style.height = size / 14 * 100 + "%";
    if (role) ghost.setAttribute("aria-hidden", "true");
    if (sprite) ghost.appendChild(spriteNode(document, sprite, route.facing));
    else if (fallback) {
      const image = document.createElement("img");
      image.src = fallback;
      image.alt = "";
      ghost.appendChild(image);
    }
    if (role) {
      ghost.dataset.forcedGhost = role;
      ghost.style.setProperty("--forced-preview-accent", forcedRoles[role].accent);
    }
    if (!role) {
      const direction = { 0: "上", 90: "右", 180: "下", 270: "左" }[route.facing];
      const position = route.steps ? "落点" : "原地";
      ghost.dataset.landingFacing = String(route.facing);
      ghost.setAttribute("role", "img");
      ghost.setAttribute("aria-label", "骇物" + position + "预览" + (direction ? " · 朝" + direction : ""));
      const label = document.createElement("span");
      label.className = "battle-piece-landing";
      label.textContent = position;
      ghost.appendChild(label);
    }
    if (Number.isFinite(route.facing)) {
      const arrow = document.createElement("span");
      arrow.className = "battle-piece-facing";
      arrow.style.transform = "translate(-50%, -50%) rotate(" + route.facing + "deg)";
      arrow.textContent = "▲";
      ghost.appendChild(arrow);
    }
    layer.appendChild(ghost);
  }

  function render(layer, pieces, {
    apostle, size = 1, selected = 0, mode, names = [], roster, portraits = [], titanStates = [], deadSeats = [], priorityTarget, aiTarget, aiRoute, aiZone, aiFootsteps, settledAiMove, forcedPreview, pendingCollisionSeats = [], trail, bossTrail, onSelect, onSelectBoss,
  } = {}) {
    layer.replaceChildren();
    layer.hidden = false;
    const routes = forcedPreview?.effect && Object.keys(forcedRoles).map(role => ({
      role, id: forcedPreview.effect[role], path: forcedPreview.result?.[role + "Path"],
    }));
    if (!routes) drawAttackZone(layer, aiZone);
    if (Number.isInteger(priorityTarget) && !deadSeats.includes(priorityTarget)) {
      drawPriorityLink(layer, pieces.apostle, pieces.titans[priorityTarget], (priorityTarget + 1) + "号 · " + (names[priorityTarget] || "泰坦"));
    }
    if (!routes && aiRoute) {
      drawTrail(layer, { route: aiRoute.centers }, true, true);
    } else if (!routes) {
      if (!deadSeats.includes(trail?.seat)) drawTrail(layer, trail);
      if (!settledAiMove || bossTrail?.id !== settledAiMove || mode === "apostle-move") drawTrail(layer, bossTrail, true);
      drawFootsteps(layer, aiFootsteps);
    }
    const document = layer.ownerDocument;
    const sprites = window.BattleBoardSprites || {};
    const bossSprite = sprites.forApostle?.(apostle);
    if (!routes && aiRoute) drawRouteGhost(layer, aiRoute, aiRoute.steps ? bossSprite : null, size);
    function token(piece, span, name, index, sprite, fallback) {
      const boss = index === null;
      const id = boss ? "apostle" : index;
      const route = routes?.find(item => item.id === id);
      const select = !routes && (boss ? onSelectBoss : onSelect && (() => onSelect(index)));
      if (route?.path?.length > 1) {
        const facing = boss ? forcedPreview.result.positions.apostle.facing : undefined;
        drawRouteGhost(layer, { finalCenter: route.path.at(-1), facing }, sprite, span, route.role, fallback || portraits[index]);
      }
      const interactive = Boolean(select);
      const marker = document.createElement(interactive ? "button" : "div");
      if (interactive) {
        marker.type = "button";
        marker.addEventListener("click", event => {
          event.stopPropagation();
          select();
        });
      }
      marker.className = "battle-piece " + (boss ? "battle-piece-apostle" : "battle-piece-titan");
      marker.classList.toggle("is-selected", boss ? mode?.startsWith("apostle-") : selected === index && mode?.startsWith("titan-"));
      marker.classList.toggle("is-ai-target", !routes && !boss && index === aiTarget);
      marker.classList.toggle("is-ai-route-crossed", !routes && !boss && aiRoute?.crossedSeats?.includes(index));
      const pendingCollision = !boss && pendingCollisionSeats.includes(index);
      if (route) {
        marker.classList.toggle("is-forced-origin", route.path?.length > 1);
        marker.dataset.forcedModel = route.role;
        marker.style.setProperty("--forced-preview-accent", forcedRoles[route.role].accent);
      }
      if (!boss) marker.style.setProperty("--piece-accent", accents[index]);
      marker.style.left = (piece.column - 0.5) * 5 + "%";
      marker.style.top = (14 - piece.row + 0.5) / 14 * 100 + "%";
      marker.style.width = span * 5 + "%";
      marker.style.height = span / 14 * 100 + "%";
      const square = String.fromCharCode(64 + Math.ceil(piece.row)) + Math.ceil(piece.column);
      marker.title = name + " " + square + (!routes && !boss && index === aiTarget ? " · 本次目标" : "") + (pendingCollision ? " · 待结算冲撞" : "");
      marker.setAttribute("aria-label", marker.title);
      marker.classList.toggle("is-ai-collision-pending", pendingCollision);
      if (pendingCollision) {
        const badge = document.createElement("span");
        badge.className = "battle-piece-collision-badge";
        badge.setAttribute("aria-hidden", "true");
        badge.textContent = "冲";
        marker.appendChild(badge);
      }
      if (sprite) marker.appendChild(spriteNode(document, sprite, piece.facing));
      else if (fallback) {
        const image = document.createElement("img");
        image.src = fallback;
        image.alt = "";
        marker.appendChild(image);
      }
      const label = document.createElement("span");
      label.className = "battle-piece-label";
      label.textContent = boss ? "骇" : String(index + 1);
      marker.appendChild(label);
      const status = !boss && titanStates[index];
      if (status) {
        const condition = { down: '倒地', rising: '起身', standing: '站立' }[status.condition] || '站立';
        const badge = document.createElement("span");
        badge.className = "battle-piece-turn-badge";
        badge.dataset.condition = status.condition || "standing";
        badge.textContent = [status.rank ? "✓" + status.rank : status.current ? "▶" : "", condition === "站立" ? "" : condition].filter(Boolean).join(" ");
        if (condition === "站立") {
          badge.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="3.2" r="1.3"/><path d="M8 6v5m-3-3 3-2 3 2M6 14l2-3 2 3"/></svg>');
        }
        badge.setAttribute("aria-hidden", "true");
        marker.appendChild(badge);
        marker.title += " · " + condition + (status.rank ? " · 第 " + status.rank + " 位，已结束回合" : status.current ? " · 行动中" : "");
        marker.setAttribute("aria-label", marker.title);
      }
      if (!boss && portraits[index]) {
        const avatar = document.createElement("img");
        avatar.className = "battle-piece-hero";
        avatar.alt = "";
        avatar.src = portraits[index];
        marker.appendChild(avatar);
      }
      if (!boss && priorityTarget === index) {
        const priority = document.createElement("span");
        priority.className = "battle-piece-priority";
        priority.textContent = "◎";
        priority.title = "首要目标";
        priority.setAttribute("aria-hidden", "true");
        marker.appendChild(priority);
        marker.title += " · 首要目标";
        marker.setAttribute("aria-label", marker.title);
      }
      if (boss) {
        const facing = document.createElement("span");
        facing.className = "battle-piece-facing";
        facing.style.transform = "translate(-50%, -50%) rotate(" + piece.facing + "deg)";
        facing.textContent = "▲";
        facing.setAttribute("aria-hidden", "true");
        marker.appendChild(facing);
      }
      layer.appendChild(marker);
    }
    token(pieces.apostle, size, "骇物", null, bossSprite);
    pieces.titans.forEach((piece, index) => {
      if (deadSeats.includes(index)) return;
      const titan = roster?.[index];
      const panel = window.ATO_GEAR_INVENTORY?.dreamwalkerPanel(titan);
      const type = window.ATO_GEAR_INVENTORY?.titanType(titan);
      const sprite = sprites[roster ? (panel?.sprite || type?.id) : "t" + (index + 1)];
      const portrait = titan && !sprite ? window.ATO_BATTLE_ASSETS?.titanArt(titan) : null;
      token(piece, 1, names[index] || "泰坦 " + (index + 1), index, sprite,
        portrait?.label === "查看泰坦插图" ? portrait.src : null);
    });
    if (routes) {
      for (const { role, id, path } of routes) drawTrail(layer, { route: path }, id === "apostle", true, role, id === "apostle" ? size : 1);
      drawPendingDirections(layer, forcedPreview.result?.pending);
    }
  }

  window.BattleBoardPieces = { render };
})();
