(function (root) {
  'use strict';

  function cardId(src) {
    return String(src || '').split('/').at(-1).replace(/\.jpg(?:[?#].*)?$/i, '');
  }

  function footprintDistance(point, cells) {
    return Math.min(...cells.map(cell => Math.abs(point.column - cell.c) + Math.abs(point.row - cell.r)));
  }

  function inFront(point, cells, facing) {
    if (facing === 0) return cells.every(cell => point.row > cell.r);
    if (facing === 90) return cells.every(cell => point.column > cell.c);
    if (facing === 180) return cells.every(cell => point.row < cell.r);
    return facing === 270 && cells.every(cell => point.column < cell.c);
  }

  function zoneCells(zone, anchor, facing, los) {
    if (!zone || !anchor || ![0, 90, 180, 270].includes(facing)) return [];
    const offsets = [];
    if (zone.offsets) {
      offsets.push(...zone.offsets);
    } else if (zone.radius) {
      for (let x = -zone.radius; x <= zone.radius; x++) {
        for (let y = -zone.radius; y <= zone.radius; y++) {
          if (Math.abs(x) > 1 || Math.abs(y) > 1) offsets.push([x, y]);
        }
      }
    } else {
      zone.rows.forEach((row, y) => row.forEach(x => {
        offsets.push([x, y]);
        if (y) offsets.push([x, -y]);
      }));
    }
    return offsets.map(([x, y]) => {
      if (facing === 0) [x, y] = [-y, x];
      else if (facing === 180) [x, y] = [y, -x];
      else if (facing === 270) [x, y] = [-x, -y];
      return { column: anchor.column + x, row: anchor.row + y };
    }).filter(cell => cell.column >= 1 && cell.column <= los.COLUMNS && cell.row >= 1 && cell.row <= los.ROWS);
  }

  function zonePreview(room, card, route, los) {
    if (!card?.zone || !los) return null;
    const pieces = room.board?.map?.pieces;
    const boss = pieces?.apostle;
    const cells = zoneCells(card.zone, route?.finalCenter || boss, route?.facing ?? boss?.facing, los);
    const seats = pieces?.titans.flatMap((point, seat) => point && room.heroes[seat]?.condition !== 'dead'
      && cells.some(cell => cell.column === point.column && cell.row === point.row) ? [seat] : []) || [];
    return { cells, seats };
  }

  function recommend(room, card, terrain, los) {
    if (!card || !terrain || !los) return null;
    const board = room.board;
    const pieces = board?.map?.pieces;
    const boss = pieces?.apostle;
    const profile = terrain.getApostleProfile(board?.apostle, board?.level);
    if (!boss || !profile) return null;
    const footprint = los.losSourceCells(boss, profile.size);
    if (!footprint.length) return null;
    const style = { active: true, mode: 'apostle-sight' };
    const sight = los.buildLosOverlay(board.map, style, terrain, board.apostle, { level: board.level });
    const visibleKeys = new Set(sight.visible.map(cell => cell.c + ',' + cell.r));
    const priority = room.priorityTarget?.seat;
    const speedModifier = (room.projection?.tokens || []).reduce((total, token) =>
      total + (token.file === 'SP+.png' ? token.count : token.file === 'SP-.png' ? -token.count : 0), 0);
    const speed = profile.speed === Infinity ? Infinity : Math.max(0, Number(profile.speed) + speedModifier);
    const candidates = pieces.titans.flatMap((point, seat) => {
      if (!point || room.heroes[seat]?.condition === 'dead') return [];
      const key = point.column + ',' + point.row;
      return [{
        seat, point, distance: footprintDistance(point, footprint),
        visible: visibleKeys.has(key), blind: sight.blindspots.has(key),
        maze: sight.occ.labyrinthCells.has(key), condition: room.heroes[seat]?.condition,
      }];
    });

    for (const [index, line] of card.lines.entries()) {
      const { text, kind, rank, filters = [] } = line;
      const detail = { text, line: index + 1 };
      if (!['titan', 'multiple'].includes(kind)) return { kind, ...detail };
      if (filters.includes('range') && ((!card.reach && !card.zone) || Number.isNaN(speed))) return { kind: 'manual', ...detail };
      if (filters.includes('priority') && !Number.isInteger(priority)) return { kind: 'manual', ...detail };
      let matches = candidates.filter(candidate => !candidate.blind || filters.includes('blind'));
      for (const filter of filters) {
        matches = matches.filter(candidate => {
          switch (filter) {
            case 'visible': return candidate.visible;
            case 'front': return candidate.visible && inFront(candidate.point, footprint, boss.facing);
            case 'priority': return candidate.seat === priority;
            case 'adjacent': return candidate.distance === 1;
            case 'blind': return candidate.blind;
            case 'down': return ['down', 'rising'].includes(candidate.condition);
            case 'not-front': return !inFront(candidate.point, footprint, boss.facing);
            case 'on-maze': return candidate.maze;
            case 'off-maze': return !candidate.maze;
            case 'range': {
              const reach = card.zone ? 1 : card.reach;
              if (!card.zone && candidate.distance > speed + reach) return false;
              const options = { sourceAnchor: boss, targetAnchor: candidate.point, size: profile.size,
                speed, reach, facing: boss.facing };
              return los.computeApostleMovePaths(options)?.rules.some(path => card.zone
                ? zoneCells(card.zone, path.finalCenter, path.facing, los).some(cell =>
                  cell.column === candidate.point.column && cell.row === candidate.point.row)
                : path.stopReason === 'in-range' || path.stopReason === 'already-in-range');
            }
            default: return false;
          }
        });
      }
      if (!matches.length) continue;
      if (rank) {
        const distances = matches.map(candidate => candidate.distance);
        const distance = rank === 'closest' ? Math.min(...distances) : Math.max(...distances);
        matches = matches.filter(candidate => candidate.distance === distance);
      }
      const seats = matches.map(candidate => candidate.seat);
      if (kind === 'multiple') return { kind, seats, ...detail };
      if (seats.length === 1 || seats.includes(priority)) {
        return { kind: 'target', seat: seats.length === 1 ? seats[0] : priority, ...detail };
      }
      return { kind: 'choice', seats, ...detail };
    }
    return { kind: 'routine' };
  }

  const api = { cardId, recommend, zoneCells, zonePreview };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ATO_CYCLE1_TARGETING = api;
})(globalThis);
