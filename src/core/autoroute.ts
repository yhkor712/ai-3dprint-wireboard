import { check } from "./check.ts";
import { elbow, simplify, unique } from "./edit.ts";
import { layoutOf, type Layout, MIN_CONTACT, type Pin, pinContact } from "./layout.ts";
import { missingLinks } from "./nets.ts";
import { clearOfSelf, dist, outsideCircle, rect, type Rect, type Segment, segmentGap, segments, segmentToRect } from "./plane.ts";
import type { Net, Path, Project, Route, Vec } from "./types.ts";

export type Stuck = { net: string; from: string; to: string; /** 挡路的线；空的表示被窗口、孔或板边挡住 */ blockedBy: string[] };
export type Result = { project: Project; added: number; stuck: Stuck[]; /** 多加一层就排得完 */ extraLayer: boolean };

const STEP = 0.5;
/** 排不进去时，用细格再试一次刚好够宽的缝 */
const FINE = 0.25;
const TOL = 1e-6;
const DIRS: Vec[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const BEND = [0, 1.2, 2.5];
const FREE = 8;

type Obstacle = {
  shape: { seg: Segment } | { rect: Rect };
  need: number;
  /** 接在同一针脚时，针脚附近不算 */
  near: Vec[];
  /** 属于哪一段自动线；没有就是不能动的东西 */
  hop?: number;
  /** 属于哪根已有的线，用来说明被谁挡住 */
  route?: string;
};
type Hop = { net: Net; a: Pin; b: Pin; /** 同一条串接里的编号，相邻的可以合成一根线 */ chain: number; od: number; half: number };
type Placed = { layer: number; points: Vec[] };
type Found = Placed & { cost: number };

/** 一组连线的串接顺序：出口在两端，中间走最短。 */
function chainOf(net: Net, pins: Pin[]): { chain: Pin[]; extra: [Pin, Pin][] } {
  const exits = pins.filter((q) => q.kind === "exit");
  const inner = pins.filter((q) => q.kind !== "exit");
  // 供电端排前面，电流从那里分出去
  exits.sort((a, b) => Number(!!b.source) - Number(!!a.source));
  const [head, tail] = [exits[0], exits[1]];
  let order = inner;
  if (!net.ordered && inner.length > 1) {
    const length = (seq: Pin[]) => {
      const all = [...(head ? [head] : []), ...seq, ...(tail ? [tail] : [])];
      return all.slice(1).reduce((n, q, i) => n + dist(all[i].at, q.at), 0);
    };
    let best = Infinity;
    if (inner.length <= 7) {
      const walk = (done: Pin[], rest: Pin[]) => {
        if (!rest.length) { const n = length(done); if (n < best - TOL) [best, order] = [n, done]; return; }
        rest.forEach((q, i) => walk([...done, q], rest.filter((_, k) => k !== i)));
      };
      walk([], inner);
    } else {
      // 针脚多时：最近邻，再两两对调改善
      const rest = [...inner];
      let last = head ?? rest.find((q) => q.source) ?? rest[0];
      order = [];
      while (rest.length) {
        rest.sort((x, y) => dist(last.at, x.at) - dist(last.at, y.at));
        order.push((last = rest.shift()!));
      }
      best = length(order);
      for (let again = true; again;) {
        again = false;
        for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
          const next = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
          if (length(next) < best - TOL) [best, order, again] = [length(next), next, true];
        }
      }
    }
  }
  const chain = [...(head ? [head] : []), ...order, ...(tail ? [tail] : [])];
  const nearest = (e: Pin) => [...(inner.length ? inner : [head])].sort((x, y) => dist(x.at, e.at) - dist(y.at, e.at))[0];
  return { chain, extra: exits.slice(2).map((e) => [nearest(e), e]) };
}

function hopsOf(p: Project, l: Layout): Hop[] {
  const drawn = new Set(p.routes.flatMap((r) => r.path));
  let chain = 0;
  return (p.nets ?? []).flatMap((net): Hop[] => {
    const od = p.wires[net.wire].od;
    const make = (a: Pin, b: Pin, id: number): Hop => ({ net, a, b, chain: id, od, half: (od + l.s.grooveClearance) / 2 });
    if (net.pins.some((r) => drawn.has(r))) return missingLinks(p, l, net).map(([a, b]) => make(a, b, chain++));
    const pins = net.pins.map((r) => l.pins.get(r)).filter((q): q is Pin => !!q);
    const { chain: seq, extra } = chainOf(net, pins);
    const id = chain++;
    return [...seq.slice(1).map((q, i) => make(seq[i], q, id)), ...extra.map(([a, b]) => make(a, b, chain++))];
  });
}

class Router {
  readonly l: Layout;
  private readonly step: number;
  /** 格点离障碍这么近时，相邻的格边要精确量 */
  private readonly band: number;
  readonly hops: Hop[];
  readonly exitLayer: Map<string, number>;
  readonly placed: (Placed | undefined)[];
  private readonly nx: number;
  private readonly ny: number;
  private readonly statics = new Map<string, { near: Map<number, Obstacle[]>; edges: Uint8Array }>();
  private readonly g: Float64Array;
  private readonly from: Int32Array;
  private readonly stamp: Int32Array;
  private tick = 0;

  constructor(l: Layout, hops: Hop[], exitLayer: Map<string, number>, step = STEP) {
    this.step = step;
    this.band = step * Math.SQRT1_2 + 0.01;
    this.l = l;
    this.hops = hops;
    this.exitLayer = exitLayer;
    this.placed = hops.map(() => undefined);
    this.nx = Math.floor(l.size[0] / this.step) + 1;
    this.ny = Math.floor(l.size[1] / this.step) + 1;
    const states = this.nx * this.ny * 9;
    this.g = new Float64Array(states);
    this.from = new Int32Array(states);
    this.stamp = new Int32Array(states);
  }

  layersFor(h: Hop): number[] {
    const wanted = [h.a, h.b].filter((q) => q.kind === "exit").map((q) => this.exitLayer.get(q.group)!);
    if (new Set(wanted).size > 1) return [];
    return wanted.length ? [wanted[0]] : this.l.layers.map((_, i) => i + 1);
  }

  /** 接在同一针脚的两根线，在针脚附近可以靠在一起 */
  private trimmed(seg: Segment, near: Vec[]) {
    const r = this.l.s.windowWidth / 2 + this.l.s.minWall;
    return near.reduce((gs, c) => gs.flatMap((g) => outsideCircle(g, c, r)), [seg]);
  }
  private wireObstacles(h: Hop, points: Vec[], groove: number, pins: Vec[], tag: { hop?: number; route?: string }): Obstacle[] {
    const near = [h.a.at, h.b.at].filter((c) => pins.some((q) => dist(q, c) < TOL));
    return segments(points).flatMap((s) => this.trimmed(s, near)).map((seg) => ({ shape: { seg }, need: h.half + groove / 2 + this.l.s.minWall, near, ...tag }));
  }

  /** 这段线在这一层碰不得的东西：孔、别人的窗口、旁边的针、已经画好的线 */
  private hard(h: Hop, layer: number, withWires = true): Obstacle[] {
    const { l } = this;
    const need = h.half + l.s.minWall;
    const solid = (r: Rect, extra = 0): Obstacle => ({ shape: { rect: r }, need: need + extra, near: [] });
    const groups = [h.a.group, h.b.group];
    return [
      ...l.screws.map((c) => solid(rect(c, 0, 0), l.s.screwHole / 2)),
      ...l.locators.map((c) => solid(rect(c, 0, 0), l.s.pinHole / 2)),
      ...l.windows.filter((w) => !groups.includes(w.group)).map((w) => solid(w.rect)),
      ...[...l.pins.values()].filter((q) => q !== h.a && q !== h.b && groups.includes(q.group))
        .map((q): Obstacle => ({ shape: { rect: rect(q.at, 0, 0) }, need: h.od / 2 + 1, near: [] })),
      ...(withWires ? this.drawn(h, layer) : []),
    ];
  }
  private drawn(h: Hop, layer: number): Obstacle[] {
    return this.l.wires.filter((w) => w.route.layer === layer)
      .flatMap((w) => this.wireObstacles(h, w.points, w.groove, w.pins.map((q) => q.at), { route: w.route.id }));
  }
  private soft(i: number, layer: number): Obstacle[] {
    const h = this.hops[i];
    return this.placed.flatMap((q, k) => {
      if (!q || k === i || q.layer !== layer) return [];
      const o = this.hops[k];
      return this.wireObstacles(h, q.points, 2 * o.half, [o.a.at, o.b.at], { hop: k });
    });
  }

  private gap(seg: Segment, o: Obstacle): number {
    let best = Infinity;
    for (const s of o.near.length ? this.trimmed(seg, o.near) : [seg])
      best = Math.min(best, "seg" in o.shape ? segmentGap(s, o.shape.seg) : segmentToRect(s, o.shape.rect));
    return best - o.need;
  }

  /** 每个格点附近有哪些障碍，找路时只量这些 */
  private index(obstacles: Obstacle[]) {
    const near = new Map<number, Obstacle[]>();
    for (const o of obstacles) {
      const [a, b] = "seg" in o.shape ? o.shape.seg : [o.shape.rect.min, o.shape.rect.max];
      const reach = o.need + this.band;
      const lo = [0, 1].map((k) => Math.max(0, Math.ceil((Math.min(a[k], b[k]) - reach) / this.step)));
      const hi = [0, 1].map((k) => Math.min([this.nx, this.ny][k] - 1, Math.floor((Math.max(a[k], b[k]) + reach) / this.step)));
      for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
        const c: Vec = [x * this.step, y * this.step];
        const d = "seg" in o.shape ? segmentGap([c, c], o.shape.seg) : segmentToRect([c, c], o.shape.rect);
        if (d >= reach) continue;
        const n = y * this.nx + x;
        const list = near.get(n);
        if (list) list.push(o); else near.set(n, [o]);
      }
    }
    return near;
  }

  private inside(q: Vec, half: number) {
    const m = half + this.l.s.edgeWall - TOL;
    return q[0] >= m && q[1] >= m && q[0] <= this.l.size[0] - m && q[1] <= this.l.size[1] - m;
  }

  /** 从针脚接到附近格点的几种方式 */
  private links(q: Pin, half: number): { node: number; points: Vec[]; cost: number }[] {
    let base: Vec = q.at;
    const head: Vec[] = [q.at];
    if (q.kind === "exit") {
      const [W, H] = this.l.size;
      const reach = Math.ceil((this.l.s.exitZone + 1.5) / this.step) * this.step;
      base = q.at[0] === 0 ? [reach, q.at[1]] : q.at[0] === W ? [Math.floor((W - reach) / this.step) * this.step, q.at[1]]
        : q.at[1] === 0 ? [q.at[0], reach] : [q.at[0], Math.floor((H - reach) / this.step) * this.step];
      head.push(base);
    }
    const out: { node: number; points: Vec[]; cost: number }[] = [];
    const cx = Math.round(base[0] / this.step);
    const cy = Math.round(base[1] / this.step);
    for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
      if (x < 0 || y < 0 || x >= this.nx || y >= this.ny) continue;
      const c: Vec = [x * this.step, y * this.step];
      if (!this.inside(c, half)) continue;
      const corner = dist(c, base) < TOL ? undefined : elbow(base, c, false);
      const points = [...head, ...(corner ? [corner] : []), ...(dist(c, base) < TOL ? [] : [c])];
      out.push({ node: y * this.nx + x, points, cost: dist(c, base) * 3 });
    }
    return out;
  }

  /** 在一层上找最便宜的路。penalty 决定穿过可移动的线要付多少，Infinity 表示不能穿。 */
  private search(i: number, layer: number, limit: number, penalty: (o: Obstacle) => number, fixedSoft = false): Found | undefined {
    const h = this.hops[i];
    const key = `${i}|${layer}|${fixedSoft}`;
    let still = this.statics.get(key);
    if (!still) {
      still = { near: this.index(this.hard(h, layer, !fixedSoft)), edges: new Uint8Array(this.nx * this.ny * 4) };
      this.statics.set(key, still);
    }
    const moving = this.index([...this.soft(i, layer), ...(fixedSoft ? this.drawn(h, layer) : [])]);
    const at = (n: number): Vec => [(n % this.nx) * this.step, Math.floor(n / this.nx) * this.step];
    const blocked = (points: Vec[]) => {
      for (const s of segments(points)) for (const n of [points[0], points.at(-1)!]) {
        const node = Math.round(n[1] / this.step) * this.nx + Math.round(n[0] / this.step);
        for (const o of still.near.get(node) ?? []) if (this.gap(s, o) < -TOL) return true;
        for (const o of moving.get(node) ?? []) if (penalty(o) === Infinity && this.gap(s, o) < -TOL) return true;
      }
      return false;
    };
    const starts = this.links(h.a, h.half).filter((s) => !blocked(s.points));
    const goals = new Map(this.links(h.b, h.half).filter((s) => !blocked(s.points)).map((s) => [s.node, s]));
    if (!starts.length || !goals.size) return undefined;
    const target = at([...goals.keys()][Math.floor(goals.size / 2)]);
    const guess = (n: number) => {
      const c = at(n);
      const [dx, dy] = [Math.abs(c[0] - target[0]), Math.abs(c[1] - target[1])];
      return Math.max(0, Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy) - 2);
    };

    const tick = ++this.tick;
    const heapKey: number[] = [];
    const heap: number[] = [];
    const push = (s: number, f: number) => {
      let k = heap.length;
      heap.push(s); heapKey.push(f);
      while (k > 0) {
        const up = (k - 1) >> 1;
        if (heapKey[up] <= f) break;
        heap[k] = heap[up]; heapKey[k] = heapKey[up]; k = up;
      }
      heap[k] = s; heapKey[k] = f;
    };
    const pop = (): [number, number] => {
      const top: [number, number] = [heap[0], heapKey[0]];
      const s = heap.pop()!; const f = heapKey.pop()!;
      const size = heap.length;
      if (size) {
        let k = 0;
        for (;;) {
          let c = 2 * k + 1;
          if (c >= size) break;
          if (c + 1 < size && heapKey[c + 1] < heapKey[c]) c++;
          if (heapKey[c] >= f) break;
          heap[k] = heap[c]; heapKey[k] = heapKey[c]; k = c;
        }
        heap[k] = s; heapKey[k] = f;
      }
      return top;
    };
    const offer = (s: number, cost: number, parent: number) => {
      if (this.stamp[s] === tick && this.g[s] <= cost) return;
      const f = cost + guess((s / 9) | 0);
      if (f >= limit) return;
      this.stamp[s] = tick; this.g[s] = cost; this.from[s] = parent;
      push(s, f);
    };
    // 出口进来的方向固定，其他针脚可以往任何方向走
    const facing = (points: Vec[], pin: Pin) => {
      if (pin.kind !== "exit") return FREE;
      const [a, b] = points.slice(-2);
      return DIRS.findIndex((d) => Math.sign(Math.round((b[0] - a[0]) * 1e4)) === d[0] && Math.sign(Math.round((b[1] - a[1]) * 1e4)) === d[1]);
    };
    for (const s of starts) offer(s.node * 9 + facing(s.points, h.a), s.cost, -1 - s.node);
    const windows = this.l.windows.filter((w) => w.group === h.a.group || w.group === h.b.group).map((w) => w.rect);
    const goalDir = new Map([...goals].map(([n, s]) => [n, facing(s.points, h.b)]));

    while (heap.length) {
      const [s, f] = pop();
      const n = (s / 9) | 0;
      const dir = s % 9;
      const cost = this.g[s];
      if (f > cost + guess(n) + 1e-9) continue;
      const goal = goals.get(n);
      if (goal) {
        const gd = goalDir.get(n)!;
        const turn = gd === FREE || dir === FREE ? 0 : Math.abs(((dir - ((gd + 4) % 8) + 12) % 8) - 4);
        if (turn <= 2) {
          const nodes: Vec[] = [];
          let c = s;
          for (; c >= 0; c = this.from[c]) nodes.push(at((c / 9) | 0));
          nodes.reverse();
          const first = starts.find((q) => q.node === -1 - c)!;
          const points = [...first.points, ...nodes, ...[...goal.points].reverse()];
          return { layer, cost: cost + goal.cost, points: clean(points) };
        }
      }
      const c = at(n);
      const [x, y] = [n % this.nx, (n / this.nx) | 0];
      for (let d = 0; d < 8; d++) {
        const turn = dir === FREE ? 0 : Math.min((d - dir + 8) % 8, (dir - d + 8) % 8);
        if (turn > 2) continue;
        const [x2, y2] = [x + DIRS[d][0], y + DIRS[d][1]];
        if (x2 < 0 || y2 < 0 || x2 >= this.nx || y2 >= this.ny) continue;
        const m = y2 * this.nx + x2;
        const e = at(m);
        const len = d % 2 ? this.step * Math.SQRT2 : this.step;
        // 同一条格边从两端走都用同一格记忆
        const slot = d < 4 ? n * 4 + d : m * 4 + d - 4;
        let state = still.edges[slot];
        const seg: Segment = [c, e];
        if (!state) {
          const hit = !this.inside(c, h.half) || !this.inside(e, h.half)
            || [n, m].some((q) => still.near.get(q)?.some((o) => this.gap(seg, o) < -TOL));
          state = still.edges[slot] = hit ? 2 : 1;
        }
        if (state === 2) continue;
        let price = len * (windows.some((w) => e[0] > w.min[0] && e[0] < w.max[0] && e[1] > w.min[1] && e[1] < w.max[1]) ? 2 : 1);
        const seen = new Set<Obstacle>();
        for (const q of [n, m]) for (const o of moving.get(q) ?? []) {
          if (seen.has(o)) continue;
          seen.add(o);
          if (this.gap(seg, o) < -TOL) price += len * penalty(o);
        }
        if (price === Infinity) continue;
        offer(m * 9 + d, cost + price + BEND[turn], s);
      }
    }
    return undefined;
  }

  /** 稍微偏好内层；焊不牢排针的那一层尽量避开 */
  bias(h: Hop, layer: number): number {
    const weak = [h.a, h.b].filter((q) => q.kind === "header").length && pinContact(this.l, layer, h.od) < MIN_CONTACT;
    return (layer - 1) * 2 + (weak ? 15 : 0);
  }

  /** 在允许的层里选最好的 */
  route(i: number, penalty: (o: Obstacle) => number, fixedSoft = false): Found | undefined {
    const h = this.hops[i];
    let best: Found | undefined;
    for (const layer of this.layersFor(h)) {
      const mates = this.placed.filter((q, k) => q && k !== i && this.hops[k].chain === h.chain);
      // 尽量整组放同一层
      const bias = this.bias(h, layer) + (mates.some((q) => q!.layer !== layer) ? 12 : 0);
      const found = this.search(i, layer, (best?.cost ?? Infinity) - bias, penalty, fixedSoft);
      if (found && found.cost + bias < (best?.cost ?? Infinity)) best = { ...found, cost: found.cost + bias };
    }
    return best;
  }

  /** 这条路碰到哪些线 */
  conflicts(i: number, q: Placed, includeFixed = false): Obstacle[] {
    const all = [...this.soft(i, q.layer), ...(includeFixed ? this.drawn(this.hops[i], q.layer) : [])];
    const segs = segments(q.points);
    return all.filter((o) => segs.some((s) => this.gap(s, o) < -TOL));
  }

  private legal(i: number, q: Placed): boolean {
    const h = this.hops[i];
    const exits = [h.a, h.b].filter((e) => e.kind === "exit");
    for (const c of q.points) if (!exits.some((e) => dist(e.at, c) < TOL) && !this.inside(c, h.half)) return false;
    for (const e of exits) {
      const [a, b] = e === h.a ? q.points : [...q.points].reverse();
      const across = a[0] === 0 || a[0] === this.l.size[0] ? 1 : 0;
      if (Math.abs(a[across] - b[across]) > 1e-3 || dist(a, b) < this.l.s.exitZone) return false;
    }
    const segs = segments(q.points);
    if (!clearOfSelf(q.points, 2 * h.half + this.l.s.minWall)) return false;
    const all = [...this.hard(h, q.layer), ...this.soft(i, q.layer)];
    return segs.every((s) => all.every((o) => this.gap(s, o) >= -TOL));
  }

  /** 少转弯、去掉对齐格点产生的小折线 */
  tidy(i: number) {
    const q = this.placed[i];
    if (!q) return;
    let points = q.points;
    const accept = (next: Vec[]) => {
      const c = clean(next);
      if (price(c) >= price(points) - 1e-3 || !this.legal(i, { layer: q.layer, points: c })) return false;
      points = c;
      return true;
    };
    for (let again = true, rounds = 0; again && rounds < 8; rounds++) {
      again = false;
      // 两点之间改用一个转折
      for (let gap = points.length - 1; gap >= 2 && !again; gap--) for (let a = 0; a + gap < points.length && !again; a++)
        for (const first of [true, false]) {
          const [s, e] = [points[a], points[a + gap]];
          const corner = elbow(s, e, first);
          if (accept([...points.slice(0, a + 1), ...(corner ? [corner] : []), ...points.slice(a + gap)])) { again = true; break; }
        }
      if (again) continue;
      // 把靠近针脚的长线段平移到针脚正上方
      for (const reverse of [false, true]) {
        const pts = reverse ? [...points].reverse() : points;
        for (let k = 1; k < pts.length - 2 && k < 5 && !again; k++) {
          const hit = meet(pts[0], [pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]], pts[k + 1], [pts[k + 2][0] - pts[k + 1][0], pts[k + 2][1] - pts[k + 1][1]]);
          if (!hit) continue;
          const next = [pts[0], hit, ...pts.slice(k + 2)];
          again = accept(reverse ? next.reverse() : next);
        }
        if (again) break;
      }
    }
    this.placed[i] = { layer: q.layer, points };
  }
}

const clean = (points: Vec[]): Vec[] =>
  simplify(points.map((c): Vec => [Math.round(c[0] * 1e4) / 1e4, Math.round(c[1] * 1e4) / 1e4]), () => [0, 0]) as Vec[];

/** 两条直线的交点 */
function meet(a: Vec, d: Vec, b: Vec, e: Vec): Vec | undefined {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-9) return undefined;
  const t = ((b[0] - a[0]) * e[1] - (b[1] - a[1]) * e[0]) / den;
  return [a[0] + t * d[0], a[1] + t * d[1]];
}

/** 长度加转弯；往回折和很短的小段特别贵 */
function price(points: Vec[]): number {
  const segs = segments(points);
  return segs.reduce((sum, [a, b], i) => {
    const len = dist(a, b);
    let bend = 0;
    if (i) {
      const [p, q] = segs[i - 1];
      const cos = ((q[0] - p[0]) * (b[0] - a[0]) + (q[1] - p[1]) * (b[1] - a[1])) / (dist(p, q) * len);
      bend = cos < -0.01 ? 30 : cos < 0.5 ? BEND[2] : BEND[1];
    }
    return sum + len + bend + (len < 1 ? 1 : 0);
  }, 0);
}

type Attempt = { router: Router; missing: number[]; cost: number };

/** 逐条排；自动线互相挡住时拆掉对方重排，越常被拆的越不容易再被拆。 */
function* attempt(l: Layout, hops: Hop[], exitLayer: Map<string, number>, order: number[]): Generator<number, Attempt> {
  const router = new Router(l, hops, exitLayer);
  const ripped = hops.map(() => 0);
  const hopeless = new Set<number>();
  const queue = [...order];
  let best: { placed: (Placed | undefined)[]; left: number } = { placed: [], left: Infinity };
  const budget = hops.length * 8 + 20;
  const patience = hops.length + 6;
  let idle = 0;
  for (let round = 0; queue.length && round < budget && idle < patience; round++) {
    yield 1 - queue.length / hops.length;
    const i = queue.shift()!;
    const found = router.route(i, (o) => 4 * (1 + ripped[o.hop!]));
    if (!found) { hopeless.add(i); continue; }
    for (const k of new Set(router.conflicts(i, found).map((o) => o.hop!))) {
      router.placed[k] = undefined;
      ripped[k]++;
      queue.push(k);
    }
    router.placed[i] = found;
    idle++;
    if (queue.length + hopeless.size < best.left) idle = 0, best = { placed: [...router.placed], left: queue.length + hopeless.size };
  }
  if (queue.length) best.placed.forEach((q, k) => { router.placed[k] = q; });
  // 剩下的只走空位，不再拆别人
  for (const i of order) if (!router.placed[i]) { yield 0.9; router.placed[i] = router.route(i, () => Infinity); }
  for (let pass = 0; pass < 2; pass++) for (const i of order) router.tidy(i);
  const missing = order.filter((i) => !router.placed[i]);
  const cost = router.placed.reduce((sum, q, i) => sum + (q ? price(q.points) + router.bias(hops[i], q.layer) : 0), 0);
  return { router, missing, cost };
}

/** 把同一条串接、同一层的相邻段合成一根线 */
function toRoutes(p: Project, hops: Hop[], placed: (Placed | undefined)[]): { routes: Route[]; members: Map<string, number[]> } {
  const routes: Route[] = [];
  const members = new Map<string, number[]>();
  const taken = p.routes.map((r) => r.id);
  hops.forEach((h, i) => {
    const q = placed[i];
    if (!q) return;
    const path: Path = [h.a.ref, ...q.points.slice(1, -1), h.b.ref];
    const last = routes.at(-1);
    if (last && i > 0 && placed[i - 1] && hops[i - 1].chain === h.chain && last.layer === q.layer && last.path.at(-1) === h.a.ref && h.a.kind !== "exit") {
      last.path = [...last.path, ...path.slice(1)];
      members.get(last.id)!.push(i);
      return;
    }
    const id = unique(h.net.id, taken);
    taken.push(id);
    routes.push({ id, wire: h.net.wire, color: h.net.color, layer: q.layer, path });
    members.set(id, [i]);
  });
  return { routes, members };
}

/** 就算没有别的自动线也接不通的，不管怎么重排都没用 */
function* impossible(l: Layout, hops: Hop[], list: Iterable<number>, step: number): Generator<number, Set<number>> {
  const open = new Set(list);
  const used = new Map(l.exits.map((e) => [e.id, l.wires.some((w) => w.pins.some((q) => q.group === e.id)) ? e.layer : 0]));
  for (let layer = 1; layer <= l.layerCount && open.size; layer++) {
    const router = new Router(l, hops, new Map([...used].map(([id, at]) => [id, at || layer])), step);
    for (const i of open) {
      yield 0;
      if (router.layersFor(hops[i]).includes(layer) && router.route(i, () => Infinity)) open.delete(i);
    }
  }
  return open;
}

/** complete：只想知道能不能全部排完，确定不行就提早结束；quick：只排一轮 */
function* solve(base: Project, complete = false, quick = false): Generator<number, Omit<Result, "extraLayer">> {
  const l = layoutOf(base);
  const hops = hopsOf(base, l);
  if (!hops.length) return { project: base, added: 0, stuck: [] };
  const used = new Map(l.exits.filter((e) => l.wires.some((w) => w.pins.some((q) => q.group === e.id))).map((e) => [e.id, e.layer]));
  const n = l.layerCount;
  const length = (i: number) => dist(hops[i].a.at, hops[i].b.at);
  const dead = yield* impossible(l, hops, hops.keys(), STEP);
  if (complete && dead.size && (yield* impossible(l, hops, dead, FINE)).size) return { project: base, added: 0, stuck: [...dead].map((i) => ({ net: hops[i].net.id, from: hops[i].a.ref, to: hops[i].b.ref, blockedBy: [] })) };
  const all = hops.map((_, i) => i).filter((i) => !dead.has(i));
  // 粗线先排，因为它最难绕；同样粗的先排短的
  const thick = [...all].sort((a, b) => hops[b].od - hops[a].od || length(a) - length(b));
  const short = [...all].sort((a, b) => length(a) - length(b));
  const long = [...short].reverse();
  const inner = new Map(l.exits.map((e) => [e.id, used.get(e.id) ?? 1]));
  const spread = new Map(l.exits.map((e, k) => [e.id, used.get(e.id) ?? (k % n) + 1]));
  const outer = new Map(l.exits.map((e) => [e.id, used.get(e.id) ?? n]));
  const plans: [Map<string, number>, number[]][] = [[inner, thick], [inner, long], ...(n > 1 && l.exits.length ? [[spread, thick], [outer, thick]] as [Map<string, number>, number[]][] : []), [inner, short]];
  let best: Attempt | undefined;
  for (const [exits, order] of quick ? plans.slice(0, 1) : plans) {
    const a = yield* attempt(l, hops, exits, order);
    if (!best || a.missing.length < best.missing.length || (a.missing.length === best.missing.length && a.cost < best.cost - 1e-6)) best = a;
    if (!best.missing.length) break;
  }
  const { router } = best!;
  if (router.placed.some((q) => !q)) {
    const fine = new Router(l, hops, router.exitLayer, FINE);
    router.placed.forEach((q, i) => { fine.placed[i] = q; });
    for (const i of hops.keys()) if (!fine.placed[i]) {
      yield 0.95;
      fine.placed[i] = router.placed[i] = fine.route(i, () => Infinity);
      router.tidy(i);
      fine.placed[i] = router.placed[i];
    }
  }

  // 最后由正式检查把关：自动线不能带来新的错误
  const old = new Set(check(base, l).filter((i) => i.level === "错误").map((i) => i.message));
  let made = toRoutes(base, hops, router.placed);
  for (;;) {
    const next = { ...base, routes: [...base.routes, ...made.routes] };
    const wrong = check(next, layoutOf(next)).find((i) => i.level === "错误" && !old.has(i.message) && i.targets.some((t) => made.members.has(t.slice(6)) && t.startsWith("route:")));
    if (!wrong) break;
    const id = wrong.targets.map((t) => t.slice(6)).find((t) => made.members.has(t))!;
    for (const i of made.members.get(id)!) router.placed[i] = undefined;
    made = toRoutes(base, hops, router.placed);
  }

  const owner = new Map([...made.members].flatMap(([id, list]) => list.map((i) => [i, id])));
  const stuck = hops.flatMap((h, i): Stuck[] => {
    if (router.placed[i]) return [];
    const through = router.route(i, () => 4, true);
    const names = through ? router.conflicts(i, through, true).map((o) => o.route ?? owner.get(o.hop!)!) : [];
    return [{ net: h.net.id, from: h.a.ref, to: h.b.ref, blockedBy: [...new Set(names)] }];
  });
  return { project: { ...base, routes: [...base.routes, ...made.routes] }, added: hops.length - stuck.length, stuck };
}

/** 补完接线表里还没画的线，已经有的不动。每一步都让出，方便显示进度和停止。 */
export function* autoroute(base: Project): Generator<number, Result> {
  const result = yield* solve(base);
  if (!result.stuck.length) return { ...result, extraLayer: false };
  const more = yield* solve({ ...base, layers: base.layers + 1 }, true);
  return { ...result, extraLayer: !more.stuck.length };
}

/** 换串接顺序，直线总长短的在前。线只在针脚上分叉，先接谁后接谁都一样通；指定了顺序的不动 */
function otherChains(p: Project, l: Layout): Project[] {
  const total = (n: Net) => {
    const { chain, extra } = chainOf(n, n.pins.map((r) => l.pins.get(r)!));
    return [...chain.slice(1).map((q, i) => [chain[i], q]), ...extra].reduce((sum, [a, b]) => sum + dist(a.at, b.at), 0);
  };
  let list: { nets: Net[]; over: number }[] = [{ nets: [], over: 0 }];
  for (const net of p.nets ?? []) {
    let choices = [{ net, over: 0 }];
    // 同一个模组的针脚放在一起，整组换顺序
    const groups = [...new Set(net.pins.map((r) => l.pins.get(r)?.group))].map((g) => net.pins.filter((r) => l.pins.get(r)?.group === g));
    if (!net.ordered && !groups.some((g) => !l.pins.get(g[0])) && groups.length > 1 && groups.length <= 6 && net.pins.length > 2) {
      const all = orders(groups).map((o) => {
        const pick = o.reduce<string[][]>((done, g) => done.flatMap((d) => (g.length > 1 ? [g, [...g].reverse()] : [g]).map((q) => [...d, ...q])), [[]]);
        return pick.map((pins): Net => ({ ...net, pins, ordered: true })).map((n) => ({ net: n, over: total(n) })).sort((a, b) => a.over - b.over)[0];
      }).sort((a, b) => a.over - b.over);
      // 正着接和倒着接是同一条
      const seen = new Set<string>();
      choices = all.filter(({ net: n }) => !seen.has([...n.pins].reverse().join()) && seen.add(n.pins.join())).slice(0, 14).map((c) => ({ net: c.net, over: c.over - all[0].over }));
    }
    list = list.flatMap((a) => choices.map((c) => ({ nets: [...a.nets, c.net], over: a.over + c.over }))).sort((a, b) => a.over - b.over).slice(0, 300);
  }
  return list.map((q) => ({ ...p, nets: q.nets }));
}
const orders = <T>(a: T[]): T[][] => (a.length < 2 ? [a] : a.flatMap((v, i) => orders([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [v, ...r])));

/** 排不完时换串接顺序再试，全部接通才算；limit 是毫秒 */
export function* rechain(base: Project, limit: number): Generator<number, Result | undefined> {
  if (base.routes.length) return undefined;
  const end = Date.now() + limit;
  for (const p of otherChains(base, layoutOf(base))) {
    const run = solve(p, true, true);
    let step = run.next();
    while (!step.done) {
      if (Date.now() > end) return undefined;
      yield step.value;
      step = run.next();
    }
    if (!step.value.stuck.length) return { ...step.value, project: { ...step.value.project, nets: base.nets }, extraLayer: false };
  }
  return undefined;
}

export function finish<T>(run: Generator<number, T>): T {
  for (;;) {
    const step = run.next();
    if (step.done) return step.value;
  }
}
export const autorouteNow = (p: Project): Result => finish(autoroute(p));
