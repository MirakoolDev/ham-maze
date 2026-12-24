// Points for a finished run. Shared by the game (to show the breakdown) and the referee (which recomputes the
// maze from the day's seed and settings and signs only what it computed itself). No three.js here.
import { generateMaze } from './maze.js';

export const POINTS = {
  time: 6000, // at par; up to 2x for beating par
  route: 2000, // walking exactly the shortest route
  sentry: 400, // per sentry destroyed
  rival: 600, // per rival beaten in a live match (Maze Royale)
};
export const PAR_SPEED = 5.6; // m/s, the walking speed: par is the shortest route at a steady walk
export const MAX_SPEED = 9; // m/s, sprint: nothing can finish faster than this along the shortest route

/** Shortest route in cells from the start corner (0,0) to the monolith, using the maze's walls. */
export function shortestCells(maze) {
  const { width: W, depth: D } = maze, key = (x, z) => x * D + z;
  const prev = new Map([[0, -1]]), q = [[0, 0]];
  const open = (c, dx, dz) => (dx === 1 ? !c.R : dx === -1 ? !c.L : dz === 1 ? !c.F : !c.B);
  while (q.length) {
    const [x, z] = q.shift();
    if (x === maze.goal.x && z === maze.goal.z) break;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = x + dx, b = z + dz;
      if (a < 0 || b < 0 || a >= W || b >= D || prev.has(key(a, b)) || !open(maze.cell(x, z), dx, dz)) continue;
      prev.set(key(a, b), key(x, z)); q.push([a, b]);
    }
  }
  let k = key(maze.goal.x, maze.goal.z), n = 0;
  while (prev.has(k) && prev.get(k) !== -1) { k = prev.get(k); n++; }
  return n;
}

/** Metres from the spawn to the monolith's face along the shortest route (the pillar is 3 m wide). */
export function shortestMetres(maze, cellSize) {
  return Math.max(cellSize, shortestCells(maze) * cellSize - 1.5);
}

/** The day's maze exactly as the game builds it. */
export function dayMaze(seed, cfg) {
  return generateMaze(cfg.mazeSize, cfg.mazeSize, seed, cfg.loops);
}

/**
 * Score a run. Faster, shorter, more sentries and more rivals all add up.
 * @returns {{ time:number, route:number, sentries:number, rivals:number, total:number }}
 */
export function scoreRun({ timeMs, walked, kills = 0, rivals = 0 }, shortest) {
  const t = Math.max(1, timeMs / 1000), par = shortest / PAR_SPEED;
  const time = Math.round(POINTS.time * Math.min(2, par / t));
  const route = Math.round(POINTS.route * Math.min(1, shortest / Math.max(walked, shortest)));
  const sentries = Math.round(kills) * POINTS.sentry;
  const rivalPts = Math.round(rivals) * POINTS.rival;
  return { time, route, sentries, rivals: rivalPts, total: time + route + sentries + rivalPts };
}

// `shortest` is the Manhattan distance along the grid (cell to cell), but a real player moves
// continuously and cuts every corner instead of walking each turn's full L - corridors are a cell
// wide (CELL minus two wall thicknesses, so a few metres of clearance), plenty of room to go
// diagonally through a turn. Over a path with many turns that legitimately saves a large chunk of
// the Manhattan distance, so the margins below have to tolerate that, not just rounding error.
const CORNER_CUT = 0.6; // a genuine run can cover as little as this fraction of the Manhattan route

/** Why a run is not believable, or null. Used by the referee before it signs. `skip`: metres of route the
 *  day's Blink crates can jump (src/crates.js blinkSkipMetres), which a run doesn't have to walk or time. */
export function implausible({ timeMs, walked, kills = 0, rivals = 0 }, shortest, cfg, skip = 0) {
  if (!(timeMs > 0) || !(walked >= 0)) return 'bad numbers';
  if (timeMs > 3 * 3600e3) return 'run too long';
  const least = Math.max(0, shortest * CORNER_CUT - skip);
  if (timeMs / 1000 < least / MAX_SPEED) return 'faster than possible';
  if (walked < least) return 'walked less than the shortest route';
  if (walked > (MAX_SPEED * timeMs) / 1000 + 5) return 'walked further than possible in that time';
  if (kills < 0 || kills > cfg.sentries) return 'more sentries than exist';
  if (rivals < 0 || rivals > 3) return 'too many rivals';
  return null;
}

// ── Unfinished runs (died, or ended with "End run, keep my score") ─────────────────────────
// They score the sentries destroyed plus credit for how far along the maze the run got, measured in route steps
// toward the monolith (not straight-line distance), so wandering doesn't count. There's no speed or route score:
// those belong to a finish, and the progress credit is kept below what a finish earns for its route.
export const PROGRESS_POINTS = 800; // the whole way to the monolith without touching it

/** Steps from every cell to the monolith along the maze, as an array indexed x * depth + z (-1 = unreachable). */
export function stepsToGoal(maze) {
  const { width: W, depth: D } = maze, key = (x, z) => x * D + z;
  const dist = new Array(W * D).fill(-1), q = [[maze.goal.x, maze.goal.z]];
  dist[key(maze.goal.x, maze.goal.z)] = 0;
  const open = (c, dx, dz) => (dx === 1 ? !c.R : dx === -1 ? !c.L : dz === 1 ? !c.F : !c.B);
  while (q.length) {
    const [x, z] = q.shift();
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = x + dx, b = z + dz;
      if (a < 0 || b < 0 || a >= W || b >= D || dist[key(a, b)] !== -1 || !open(maze.cell(x, z), dx, dz)) continue;
      dist[key(a, b)] = dist[key(x, z)] + 1; q.push([a, b]);
    }
  }
  return dist;
}

/** Points for an unfinished run. `progress` is 0..1: the share of the route to the monolith the run got through. */
export function scorePartial({ kills = 0, rivals = 0, progress = 0 }) {
  const p = Math.max(0, Math.min(1, Number(progress) || 0));
  const prog = Math.round(PROGRESS_POINTS * p);
  const sentries = Math.round(kills) * POINTS.sentry;
  const rivalPts = Math.round(rivals) * POINTS.rival;
  return { time: 0, route: 0, progress: prog, sentries, rivals: rivalPts, total: prog + sentries + rivalPts, partial: true };
}

/** Why an unfinished run is not believable, or null: it can't have got further than it walked, or walked further
 *  than its time allows. */
export function implausiblePartial({ timeMs, walked, kills = 0, rivals = 0, progress = 0 }, shortest, cfg, skip = 0) {
  if (!(timeMs > 0) || !(walked >= 0) || !(progress >= 0 && progress <= 1)) return 'bad numbers';
  if (timeMs > 3 * 3600e3) return 'run too long';
  if (progress >= 0.999) return 'a run that reached the monolith is a finished run';
  const least = Math.max(0, progress * shortest * CORNER_CUT - skip);
  if (walked < least) return 'got further than it walked';
  if (walked > (MAX_SPEED * timeMs) / 1000 + 5) return 'walked further than possible in that time';
  if (kills < 0 || kills > cfg.sentries) return 'more sentries than exist';
  if (rivals < 0 || rivals > 3) return 'too many rivals';
  return null;
}
