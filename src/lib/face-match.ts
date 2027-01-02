/**
 * The rules of a face check, shared by the phone (to guide the person) and the server (to decide).
 *
 * The browser turns each picture into 128 numbers with the model in public/face; two sets of numbers
 * from the same face lie close together. A photo held up to the camera would pass that alone, so the
 * server also asks for moves in a random order (turn left, turn right, open the mouth), and the face
 * has to come back to the middle after each one. Any other move ends the check.
 *
 * What this cannot stop: someone who feeds the browser a made-up camera picture or calls the server
 * by hand. It keeps colleagues from checking in for each other; it is not a way to sign in.
 */
export const FACE_MODEL = "face-api-1.7.15/resnet34-128";
export const FACE_MODEL_PATH = "/face/v1";
export const FACE_NUMBERS = 128;
/** Change when the wording people agree to changes (the consent text in face-scanner.tsx). */
export const CONSENT_VERSION = "2027-01";

/**
 * Distances between two faces' numbers. The model's authors use 0.6; photos of the same person taken
 * years apart measured 0.33 to 0.43 here, so attendance asks for more than they do.
 */
export const MATCH_DISTANCE = 0.45;
/** No single picture of a check may be further off than this. */
export const MATCH_DISTANCE_MAX = 0.52;
/** Two logins whose faces are closer than this are shown to the Admin as the same face. */
export const SAME_FACE_DISTANCE = 0.4;

export const FACE_MOVES = ["LEFT", "RIGHT", "MOUTH"] as const;
export type FaceMove = (typeof FACE_MOVES)[number];
export const isFaceMove = (value: string): value is FaceMove => (FACE_MOVES as readonly string[]).includes(value);

/** One look at the face: when (ms since the check began), how far it is turned, how open the mouth is. */
export type PoseSample = { t: number; turn: number; mouth: number };
type Point = { x: number; y: number };

/**
 * Reads the pose from the 68 face points, in the camera's own (unmirrored) picture.
 * turn: 0 looking straight, positive towards the person's left, about ±0.3 for a clear turn.
 * mouth: 0 closed, above 0.35 clearly open.
 */
export function poseOf(points: readonly Point[]): { turn: number; mouth: number } {
  const [rightEye, leftEye, nose] = [points[36], points[45], points[30]];
  const eyes = { x: leftEye.x - rightEye.x, y: leftEye.y - rightEye.y };
  const width2 = eyes.x ** 2 + eyes.y ** 2 || 1;
  const along = ((nose.x - rightEye.x) * eyes.x + (nose.y - rightEye.y) * eyes.y) / width2;
  const gap = Math.hypot(points[62].x - points[66].x, points[62].y - points[66].y);
  const wide = Math.hypot(points[60].x - points[64].x, points[60].y - points[64].y) || 1;
  return { turn: 2 * along - 1, mouth: gap / wide };
}

const STRAIGHT_TURN = 0.2;
const STRAIGHT_MOUTH = 0.3;
const MOVE_TURN = 0.26;
const MOVE_MOUTH = 0.22;
const BACK_TURN = 0.13;
const BACK_MOUTH = 0.13;
const BASELINE_LOOKS = 3;

export type FollowState = "straight" | "move" | "back" | "done" | "wrong";

/** Follows a check look by look. The phone shows `state`; the server replays the same looks. */
export class MoveFollower {
  state: FollowState = "straight";
  /** Which move is being waited for, or was last made. */
  index = 0;
  private looks: PoseSample[] = [];
  private base = { turn: 0, mouth: 0 };
  private readonly moves: readonly FaceMove[];

  constructor(moves: readonly FaceMove[]) {
    this.moves = moves;
  }

  get move(): FaceMove | null {
    return this.state === "move" || this.state === "back" ? this.moves[this.index] : null;
  }

  /** Between 0 and 1, for the ring around the face. */
  get progress(): number {
    if (this.state === "done") return 1;
    const parts = this.moves.length * 2 + 1;
    if (this.state === "straight") return Math.min(this.looks.length / BASELINE_LOOKS, 0.9) / parts;
    return (1 + this.index * 2 + (this.state === "back" ? 1 : 0)) / parts;
  }

  push(look: PoseSample): FollowState {
    if (this.state === "done" || this.state === "wrong") return this.state;
    if (this.state === "straight") {
      if (Math.abs(look.turn) > STRAIGHT_TURN || look.mouth > STRAIGHT_MOUTH) this.looks = [];
      else this.looks.push(look);
      if (this.looks.length >= BASELINE_LOOKS) {
        const mean = (key: "turn" | "mouth") => this.looks.reduce((sum, l) => sum + l[key], 0) / this.looks.length;
        this.base = { turn: mean("turn"), mouth: mean("mouth") };
        this.state = "move";
      }
      return this.state;
    }
    const turn = look.turn - this.base.turn;
    const mouth = look.mouth - this.base.mouth;
    if (this.state === "back") {
      if (Math.abs(turn) < BACK_TURN && mouth < BACK_MOUTH) {
        this.index += 1;
        this.state = this.index >= this.moves.length ? "done" : "move";
      }
      return this.state;
    }
    // Turning the head also changes how the mouth looks, so the mouth counts only while facing ahead.
    const made: FaceMove | null = turn >= MOVE_TURN ? "LEFT" : turn <= -MOVE_TURN ? "RIGHT" : mouth >= MOVE_MOUTH && Math.abs(turn) < BACK_TURN ? "MOUTH" : null;
    if (made) this.state = made === this.moves[this.index] ? "back" : "wrong";
    return this.state;
  }
}

/** The server's check of the looks the phone reports: in order, taking a believable time, and making the moves asked for. */
export function movesFollowed(looks: readonly PoseSample[], moves: readonly FaceMove[], elapsedMs: number): boolean {
  if (looks.length < 4 || looks.length > 1500) return false;
  const follower = new MoveFollower(moves);
  let last = -1;
  for (const look of looks) {
    if (![look.t, look.turn, look.mouth].every(Number.isFinite) || look.t <= last) return false;
    last = look.t;
    follower.push(look);
  }
  const took = last - looks[0].t;
  return follower.state === "done" && took >= 300 * moves.length && took <= elapsedMs + 2000;
}

export function faceDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < FACE_NUMBERS; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}

export const nearest = (face: ArrayLike<number>, others: readonly ArrayLike<number>[]): number =>
  others.reduce((best, other) => Math.min(best, faceDistance(face, other)), Infinity);

/** True for 128 numbers of the length the model gives (its output is close to, or under, length 2). */
export function isFace(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === FACE_NUMBERS &&
    value.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 2) &&
    value.some((n) => n !== 0)
  );
}

/** Real pictures never give exactly the same numbers again; something sent a second time does. */
const COPY_DISTANCE = 1e-5;
export const isCopy = (faces: readonly ArrayLike<number>[], known: readonly ArrayLike<number>[] = []): boolean =>
  (faces.length > 1 && faces.every((face) => faceDistance(face, faces[0]) < COPY_DISTANCE)) || faces.some((face) => nearest(face, known) < COPY_DISTANCE);

/** Whether the pictures of a check show the registered face: the middle one is a good match and none is far off. */
export function facesMatch(faces: readonly ArrayLike<number>[], registered: readonly ArrayLike<number>[]): boolean {
  if (faces.length === 0 || registered.length === 0) return false;
  const distances = faces.map((face) => nearest(face, registered)).sort((a, b) => a - b);
  return distances[Math.floor(distances.length / 2)] <= MATCH_DISTANCE && distances[distances.length - 1] <= MATCH_DISTANCE_MAX;
}
