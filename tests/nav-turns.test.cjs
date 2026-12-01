const test = require("node:test");
const assert = require("node:assert/strict");
const {buildTurnList, nextTurnCue} = require("../nav-turns.js");

test("대각선 길을 격자로 표현한 계단 모양과 한 칸 우회는 직진으로 안내한다", () => {
  const diagonal = [[0, 0]];
  for (let i = 1; i <= 8; i++) diagonal.push([10 * i, 10 * (i - 1)], [10 * i, 10 * i]);
  assert.deepEqual(buildTurnList(diagonal), []);
  assert.deepEqual(buildTurnList([[0, 0], [0, 30], [10, 30], [10, 40], [0, 40], [0, 80]]), []);
});

test("좌우는 이동 방향을 기준으로 정하고 거리에는 격자까지의 연결 구간을 포함한다", () => {
  const route = [[0, 0], [0, 30], [40, 30], [40, 60]];
  assert.deepEqual(buildTurnList(route, 7), [{along:37, kind:"right"}, {along:77, kind:"left"}]);
  assert.deepEqual(buildTurnList([[0, 0], [0, -30], [40, -30]]), [{along:30, kind:"left"}]);
});

test("다음 회전을 미리 알리고 지나간 회전은 GPS가 다시 가리켜도 반복하지 않는다", () => {
  const turns = [{along:50, kind:"right"}, {along:80, kind:"left"}];
  assert.deepEqual(nextTurnCue(turns, 0, 24), {index:0});
  assert.match(nextTurnCue(turns, 0, 30).title, /약 20m 앞에서 우회전/);
  assert.match(nextTurnCue(turns, 0, 51).title, /이 부근에서 우회전/);
  const next = nextTurnCue(turns, 0, 57);
  assert.equal(next.index, 1);
  assert.match(next.title, /좌회전/);
  assert.deepEqual(nextTurnCue(turns, next.index, 48), {index:1});
  assert.deepEqual(nextTurnCue(turns, next.index, 87), {index:2});
});

test("중복 좌표, 짧은 경로와 되돌아가는 경로를 처리한다", () => {
  for (const route of [[], [[0, 0]], [[0, 0], [0, 10]], [[0, 0], [0, 0], [0, 0]]]) {
    assert.deepEqual(buildTurnList(route), []);
  }
  assert.deepEqual(buildTurnList([[0, 0], [0, 30], [0, 30], [0, 0]]), [{along:30, kind:"back"}]);
});
