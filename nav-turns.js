"use strict";

// 10m 격자 한 칸 안의 굴곡을 걷어 내고, 회전 위치는 원래 경로를 따른 거리로 보존한다.
function buildTurnList(points, startGap = 0) {
  if (points.length < 3) return [];
  const along = [startGap];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i], [px, py] = points[i - 1];
    along.push(along[i - 1] + Math.hypot(x - px, y - py));
  }

  const tolerance = 10.5;
  const last = points.length - 1;
  const corners = [0, last], sections = [[0, last]];
  while (sections.length) {
    const [first, end] = sections.pop();
    const [ax, ay] = points[first], [bx, by] = points[end];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let furthest = -1, maxOffset = tolerance;
    for (let i = first + 1; i < end; i++) {
      const x = points[i][0] - ax, y = points[i][1] - ay;
      const t = len2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / len2)) : 0;
      const offset = Math.hypot(x - t * dx, y - t * dy);
      if (offset > maxOffset) { maxOffset = offset; furthest = i; }
    }
    if (furthest !== -1) {
      corners.push(furthest);
      sections.push([first, furthest], [furthest, end]);
    }
  }
  corners.sort((a, b) => a - b);
  const turns = [];
  for (let i = 1; i < corners.length - 1; i++) {
    const a = points[corners[i - 1]], b = points[corners[i]], c = points[corners[i + 1]];
    const x1 = b[0] - a[0], y1 = b[1] - a[1], x2 = c[0] - b[0], y2 = c[1] - b[1];
    const angle = Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2) * 180 / Math.PI;
    if (Math.abs(angle) < 35) continue;
    const kind = Math.abs(angle) >= 155 ? "back" : angle > 0 ? "left" : "right";
    turns.push({along:along[corners[i]], kind});
  }
  return turns;
}

// 회전점을 5m 지나면 다음 안내로 넘어가 GPS가 조금 튀어도 같은 안내를 반복하지 않는다.
function nextTurnCue(turns, index, along) {
  while (index < turns.length && along > turns[index].along + 5) index++;
  const turn = turns[index];
  if (!turn || turn.along - along > 25) return {index};
  const metersAhead = turn.along - along;
  const prefix = metersAhead <= 5 ? "이 부근에서" : `약 ${Math.round(metersAhead / 5) * 5}m 앞에서`;
  const instructions = {left:["좌회전하세요", "↰"], right:["우회전하세요", "↱"], back:["되돌아가세요", "↶"]};
  const [action, symbol] = instructions[turn.kind];
  return {index, title:`${prefix} ${action}`, symbol};
}

if (typeof module !== "undefined" && module.exports) module.exports = {buildTurnList, nextTurnCue};
