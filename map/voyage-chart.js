// Chart annotations describe the campaign's existing position and legal routes.
// The selected route is a view preference for this open map only.
(() => {
  const chart = document.querySelector('#voyageChart');
  if (!chart) return;
  const select = chart.querySelector('select');
  const toolsToggle = document.querySelector('.chart-tools-toggle');
  const toolsPanel = document.querySelector('#chartMapTools');
  const narrowScreen = window.matchMedia('(max-width: 640px)');
  let toolsOpen = false;
  function syncTools() {
    const compact = narrowScreen.matches && !document.body.classList.contains('second-screen-map');
    toolsToggle.hidden = !compact;
    toolsPanel.hidden = compact && !toolsOpen;
    toolsToggle.setAttribute('aria-expanded', String(!toolsPanel.hidden));
    toolsToggle.textContent = toolsOpen ? '收起地图工具' : '展开地图工具';
  }
  toolsToggle.addEventListener('click', () => { toolsOpen = !toolsOpen; syncTools(); });
  narrowScreen.addEventListener('change', syncTools);
  syncTools();
  const grid = document.querySelector('#tileGrid');
  const helm = chart.querySelector('[data-chart-ship]');
  const log = chart.querySelector('[data-chart-last]');
  let routeScope = '';
  let shownRoutes = new Map();
  let geometry;
  const svgNS = 'http://www.w3.org/2000/svg';

  function paintCourse() {
    grid.querySelector('.chart-course')?.remove();
    const route = shownRoutes.get(select.value);
    if (!route) return;
    const dest = geometry.position(route.tile);
    const unit = geometry.tileWidth;
    const dx = dest.x - geometry.origin.x, dy = dest.y - geometry.origin.y;
    const distance = Math.hypot(dx, dy);
    if (!distance) return;
    const startX = geometry.origin.x + unit / 2, startY = geometry.origin.y + unit / 2;
    const group = document.createElementNS(svgNS, 'g');
    group.setAttribute('transform', 'translate(' + startX + ' ' + startY + ') rotate(' + (Math.atan2(dy, dx) * 180 / Math.PI) + ')');
    const line = document.createElementNS(svgNS, 'line');
    line.setAttribute('x1', unit * .2);
    line.setAttribute('x2', distance - unit * .2);
    const tip = document.createElementNS(svgNS, 'path');
    const end = distance - unit * .2;
    tip.setAttribute('d', 'M ' + (end - unit * .13) + ' ' + (-unit * .10) + ' L ' + end + ' 0 l ' + (-unit * .13) + ' ' + (unit * .10));
    group.append(line, tip);
    const overlay = document.createElementNS(svgNS, 'svg');
    overlay.classList.add('chart-course');
    overlay.setAttribute('viewBox', '0 0 ' + geometry.width + ' ' + geometry.height);
    overlay.setAttribute('preserveAspectRatio', 'none');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.append(group);
    grid.append(overlay);
  }

  function update(cycle, saved, profile, showBack) {
    const originId = saved.currentTile || saved.tokens?.AG;
    const last = cycle.tiles.find(t => t.id === saved.latestRevealedTile);
    const rawDay = saved.exploredDays?.[last?.id];
    const day = /^\d+$/.test(String(rawDay ?? '')) ? String(rawDay) : '';
    helm.textContent = originId || '尚未定位';
    log.textContent = last ? last.id + (day ? ' · 第 ' + day + ' 日' : '') : '尚无记录';
    if (last && !showBack) {
      const card = grid.querySelector('.tile-card[data-id="' + CSS.escape(last.id) + '"]');
      if (card && window.ATO_MAP_NAVIGATION.revealed(saved, last.id)) {
        const stamp = document.createElement('span');
        stamp.className = 'chart-reveal-stamp';
        stamp.textContent = day ? 'D' + day : '新';
        stamp.setAttribute('aria-label', '最新揭示 ' + log.textContent);
        card.append(stamp);
        card.title += ' / 最新揭示 ' + log.textContent;
      }
    }
    const scope = JSON.stringify([profile, cycle.id, originId]);
    const previous = scope === routeScope ? select.value : '';
    routeScope = scope;
    const navState = originId === saved.currentTile ? saved : { ...saved, currentTile: originId };
    const routes = window.ATO_MAP_NAVIGATION.nearbyTiles(cycle, navState).filter(cell => cell.available);
    const origin = cycle.tiles.find(tile => tile.id === originId);
    const layout = window.ATO_NEMESIS_PATH.displayLayout(cycle);
    geometry = origin && { ...layout, origin: layout.position(origin) };
    select.replaceChildren(new Option(routes.length ? '选择航向' : '暂无可预览航向', ''));
    shownRoutes = new Map();
    for (const cell of routes) {
      // The back of a tile never discloses its internal passages.
      const known = !showBack && window.ATO_MAP_NAVIGATION.revealed(saved, cell.tile.id);
      const options = known ? cell.routes : [{ id: cell.tile.id, lane: '' }];
      for (const route of options) {
        const value = cell.direction + '/' + route.id + '/' + route.lane;
        select.add(new Option(cell.label + ' · ' + route.id + (route.lane ? ' · ' + route.lane : ''), value));
        shownRoutes.set(value, cell);
      }
    }
    if (shownRoutes.has(previous)) select.value = previous;
    select.disabled = !routes.length;
    paintCourse();
  }
  select.addEventListener('change', paintCourse);
  window.ATO_VOYAGE_CHART = { update };
})();
