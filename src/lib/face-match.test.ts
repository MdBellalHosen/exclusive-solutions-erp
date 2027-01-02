import { test } from "node:test";
import assert from "node:assert/strict";
import { facesMatch, isCopy, isFace, MoveFollower, movesFollowed, poseOf, type FaceMove, type PoseSample } from "./face-match.ts";

/** Looks 100 ms apart: each entry is [turn, mouth]. */
const looks = (...poses: [number, number][]): PoseSample[] => poses.map(([turn, mouth], i) => ({ t: i * 100, turn, mouth }));
const AHEAD: [number, number] = [0.02, 0.05];
const LEFT: [number, number] = [0.4, 0.1];
const RIGHT: [number, number] = [-0.4, 0.1];
const MOUTH: [number, number] = [0.03, 0.5];
const check = (...moves: [number, number][]) => looks(AHEAD, AHEAD, AHEAD, ...moves);

test("the moves asked for, in order and back to the middle, pass", () => {
  assert.equal(movesFollowed(check(LEFT, AHEAD, MOUTH, AHEAD), ["LEFT", "MOUTH"], 5000), true);
  assert.equal(movesFollowed(check(RIGHT, AHEAD, LEFT, AHEAD), ["RIGHT", "LEFT"], 5000), true);
});

test("a still picture, a wrong order, another move or an unfinished one do not pass", () => {
  const moves: FaceMove[] = ["LEFT", "MOUTH"];
  assert.equal(movesFollowed(looks(...Array.from({ length: 40 }, () => AHEAD)), moves, 9000), false);
  assert.equal(movesFollowed(check(MOUTH, AHEAD, LEFT, AHEAD), moves, 9000), false);
  assert.equal(movesFollowed(check(RIGHT, AHEAD, LEFT, AHEAD, MOUTH, AHEAD), moves, 9000), false);
  assert.equal(movesFollowed(check(LEFT, AHEAD, MOUTH), moves, 9000), false);
});

test("looks out of order, too quick, or longer than the check itself do not pass", () => {
  const good = check(LEFT, AHEAD, MOUTH, AHEAD);
  assert.equal(movesFollowed([...good].reverse(), ["LEFT", "MOUTH"], 9000), false);
  assert.equal(movesFollowed(good.map((l) => ({ ...l, t: l.t / 100 })), ["LEFT", "MOUTH"], 9000), false);
  assert.equal(movesFollowed(good.map((l) => ({ ...l, t: l.t * 20 })), ["LEFT", "MOUTH"], 3000), false);
  assert.equal(movesFollowed(good.map((l) => ({ ...l, turn: NaN })), ["LEFT", "MOUTH"], 9000), false);
});

test("someone who holds their head slightly aside is judged from there", () => {
  const aside = (turn: number, mouth: number): [number, number] => [turn + 0.12, mouth];
  const poses = [aside(0, 0), aside(0, 0), aside(0, 0), aside(-0.3, 0), aside(0, 0), aside(0.3, 0), aside(0, 0)];
  assert.equal(movesFollowed(looks(...poses), ["RIGHT", "LEFT"], 5000), true);
});

test("progress only grows while the check goes well", () => {
  const follower = new MoveFollower(["LEFT", "MOUTH"]);
  const seen = check(LEFT, AHEAD, MOUTH, AHEAD).map((look) => (follower.push(look), follower.progress));
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b));
  assert.equal(seen.at(-1), 1);
});

test("the pose is read from the face points", () => {
  const points = Array.from({ length: 68 }, () => ({ x: 0, y: 0 }));
  Object.assign(points, { 36: { x: 100, y: 100 }, 45: { x: 200, y: 100 }, 30: { x: 175, y: 140 }, 60: { x: 120, y: 170 }, 64: { x: 180, y: 170 }, 62: { x: 150, y: 160 }, 66: { x: 150, y: 184 } });
  const { turn, mouth } = poseOf(points);
  assert.ok(Math.abs(turn - 0.5) < 1e-9 && Math.abs(mouth - 0.4) < 1e-9);
});

const face = (shift = 0) => Array.from({ length: 128 }, (_, i) => Math.sin(i) * 0.1 + (i === 0 ? shift : 0));

test("faces match when the middle picture is close and none is far off", () => {
  const registered = [face()];
  assert.equal(facesMatch([face(0.3), face(0.35), face(0.4)], registered), true);
  assert.equal(facesMatch([face(0.3), face(0.47), face(0.5)], registered), false);
  assert.equal(facesMatch([face(0.3), face(0.3), face(0.6)], registered), false);
  assert.equal(facesMatch([], registered), false);
  assert.equal(facesMatch([face()], []), false);
});

test("copies and things that are not a face are refused", () => {
  assert.equal(isCopy([face(0.1), face(0.1)]), true);
  assert.equal(isCopy([face(0.1), face(0.1), face(0.2)]), false);
  assert.equal(isCopy([face(0.1)], [face(0.1)]), true);
  assert.equal(isFace(face()), true);
  for (const bad of [null, [], face().slice(1), [...face().slice(1), "1"], [...face().slice(1), Infinity], Array(128).fill(0)]) assert.equal(isFace(bad), false);
});
