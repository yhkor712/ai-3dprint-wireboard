import type { Vec } from "./types.ts";

/** 轴对齐矩形 */
export type Rect = { min: Vec; max: Vec };
export type Segment = [Vec, Vec];

export const rect = (c: Vec, w: number, h: number): Rect => ({
  min: [c[0] - w / 2, c[1] - h / 2],
  max: [c[0] + w / 2, c[1] + h / 2],
});
export const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const segments = (p: Vec[]): Segment[] => p.slice(1).map((q, i) => [p[i], q]);
export const lengthOf = (p: Vec[]) => segments(p).reduce((s, [a, b]) => s + dist(a, b), 0);
export const rectGap = (a: Rect, b: Rect) =>
  Math.hypot(...[0, 1].map((i) => Math.max(0, a.min[i] - b.max[i], b.min[i] - a.max[i])));

export function pointToSegment(p: Vec, [a, b]: Segment) {
  const d: Vec = [b[0] - a[0], b[1] - a[1]];
  const l2 = d[0] ** 2 + d[1] ** 2;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
  return dist(p, [a[0] + t * d[0], a[1] + t * d[1]]);
}

const side = (a: Vec, b: Vec, c: Vec) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));

export function segmentGap(s: Segment, t: Segment) {
  const crosses = side(...s, t[0]) * side(...s, t[1]) < 0 && side(...t, s[0]) * side(...t, s[1]) < 0;
  if (crosses) return 0;
  return Math.min(pointToSegment(s[0], t), pointToSegment(s[1], t), pointToSegment(t[0], s), pointToSegment(t[1], s));
}

export function segmentToRect(s: Segment, r: Rect) {
  if (s.some((p) => p.every((v, i) => v >= r.min[i] && v <= r.max[i]))) return 0;
  const c: Vec[] = [r.min, [r.max[0], r.min[1]], r.max, [r.min[0], r.max[1]]];
  return Math.min(...c.map((p, i) => segmentGap(s, [p, c[(i + 1) % 4]])));
}

/** 去掉线段落在圆内的部分 */
export function outsideCircle([a, b]: Segment, c: Vec, r: number): Segment[] {
  const d: Vec = [b[0] - a[0], b[1] - a[1]];
  const f: Vec = [a[0] - c[0], a[1] - c[1]];
  const A = d[0] ** 2 + d[1] ** 2;
  const B = 2 * (f[0] * d[0] + f[1] * d[1]);
  const D = B * B - 4 * A * (f[0] ** 2 + f[1] ** 2 - r * r);
  if (A === 0) return dist(a, c) < r ? [] : [[a, b]];
  if (D <= 0) return [[a, b]];
  const [t0, t1] = [-1, 1].map((s) => (B * -1 + s * Math.sqrt(D)) / (2 * A));
  if (t1 <= 0 || t0 >= 1) return [[a, b]];
  const at = (t: number): Vec => [a[0] + t * d[0], a[1] + t * d[1]];
  return [...(t0 > 0 ? [[a, at(t0)] as Segment] : []), ...(t1 < 1 ? [[at(t1), b] as Segment] : [])];
}

/** 线自己跟自己的最小距离够不够。转角附近（沿线 2 倍距离以内）本来就靠近，不算。 */
export function clearOfSelf(points: Vec[], need: number): boolean {
  const segs = segments(points);
  const along = (a: Vec, b: Vec, d: number): Vec => {
    const n = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + ((b[0] - a[0]) * d) / n, a[1] + ((b[1] - a[1]) * d) / n];
  };
  const len = segs.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]));
  for (let i = 0; i < segs.length; i++) {
    let between = 0;
    for (let j = i + 2; j < segs.length; j++) {
      between += len[j - 1];
      const cut = Math.max(0, need - between / 2);
      if (cut >= len[i] || cut >= len[j]) continue;
      const a: Segment = [segs[i][0], along(segs[i][1], segs[i][0], cut)];
      const b: Segment = [along(segs[j][0], segs[j][1], cut), segs[j][1]];
      if (segmentGap(a, b) < need - 1e-3) return false;
    }
  }
  return true;
}
