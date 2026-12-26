import { ownerOf, WIRE_COLORS } from "./edit.ts";
import type { Layout, RoutedWire } from "./layout.ts";
import { dist, pointToSegment, type Rect, type Segment, segmentGap, segments, segmentToRect } from "./plane.ts";
import type { Project, Vec } from "./types.ts";

/** 画图用的走线：位置可能为了看清楚而挪开一点，不是打印的位置 */
export type Line = { wire: RoutedWire; points: Vec[] };
/** 写在线上的「从哪到哪」：左边的名称就在左边那一头。放不下就只写一头，箭头指着它。from、to 是字底下要铺线色的那一段，turn 是逆时针角度 */
export type Tag = { route: string; text: string; at: Vec; turn: number; size: number; from: Vec; to: Vec };

const GAP = 0.5;
/** 字大约有多宽，以字高为 1 */
export const wide = (t: string) => [...t].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1 : 0.62), 0);
const same = (a: Vec, b: Vec) => dist(a, b) < 1e-6;
const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1];
const unit = ([a, b]: Segment): Vec => { const n = dist(a, b) || 1; return [(b[0] - a[0]) / n, (b[1] - a[1]) / n]; };
const normal = (s: Segment): Vec => { const [x, y] = unit(s); return [-y, x]; };

/** 上下层走在同一个位置的线，一起看时只看得到上面那条，所以画成并排 */
export function sideBySide(l: Layout): Line[] {
  const segs = l.wires.map((w) => segments(w.points));
  const shift = segs.map((list) => list.map(() => 0));
  const pins = [...l.pins.values()].map((q) => q.at);
  l.wires.forEach((a, i) => l.wires.forEach((b, j) => {
    if (a.route.layer >= b.route.layer) return;
    segs[i].forEach((s, m) => segs[j].forEach((t, n) => {
      const [u, v] = [unit(s), normal(s)];
      if (Math.abs(dot(v, unit(t))) > 0.02) return;
      const off = dot(add(t[0], s[0], -1), v);
      const need = (a.od + b.od) / 2 + GAP - Math.abs(off);
      const [p, q] = t.map((c) => dot(add(c, s[0], -1), u)).sort((x, y) => x - y);
      if (need <= GAP + 0.2 || Math.min(q, dist(...s)) - Math.max(p, 0) < 2) return;
      // 往哪边挪：先看原来偏哪边，刚好重叠就挑离脚位远的
      const crowd = (d: number) => [[s, -d], [t, d]].reduce((sum, [g, k]) => {
        const moved = (g as Segment).map((c) => add(c, v, ((k as number) * need) / 2)) as Segment;
        return sum + pins.filter((c) => pointToSegment(c, moved) < 1.6).length + moved.filter((c) => c.some((x, e) => x < 0.8 || x > l.size[e] - 0.8)).length * 3;
      }, 0);
      const d = Math.abs(off) > 0.05 ? Math.sign(off) : crowd(1) <= crowd(-1) ? 1 : -1;
      const put = (w: number, k: number, by: number) => { if (Math.abs(by) > Math.abs(shift[w][k])) shift[w][k] = by; };
      put(i, m, (-d * need) / 2);
      put(j, n, ((d * need) / 2) * Math.sign(dot(v, normal(t))));
    }));
  }));
  return l.wires.map((wire, i) => {
    const pts = wire.points, by = shift[i];
    if (!by.some(Boolean)) return { wire, points: pts };
    const pin = (c: Vec) => wire.pins.some((q) => same(q.at, c));
    const out: Vec[] = [];
    // 脚位不能动，线从脚位出来一小段再挪开
    const leave = (at: Vec, k: number, dir: number) => out.push(add(add(at, unit(segs[i][k]), dir * Math.min(Math.max(1.3, Math.abs(by[k])), dist(...segs[i][k]) / 2)), normal(segs[i][k]), by[k]));
    pts.forEach((c, k) => {
      if (pin(c) || k === 0 || k === pts.length - 1) {
        if (k && by[k - 1]) leave(c, k - 1, -1);
        out.push(c);
        if (k < by.length && by[k]) leave(c, k, 1);
        return;
      }
      const [n1, n2] = [normal(segs[i][k - 1]), normal(segs[i][k])];
      const det = n1[0] * n2[1] - n1[1] * n2[0];
      out.push(Math.abs(det) < 0.2 ? add(c, n1, by[k - 1] || by[k]) : add(c, [(by[k - 1] * n2[1] - by[k] * n1[1]) / det, (n1[0] * by[k] - n2[0] * by[k - 1]) / det]));
    });
    return { wire, points: out };
  });
}

/** 每一段脚位到脚位的线上写「从哪 ↔ 到哪」；太短的两头本来就看得到，不写 */
export function tagsOf(l: Layout, lines: Line[], avoid: Rect[] = []): Tag[] {
  const pins = [...l.pins.values()].map((q) => q.at);
  return lines.flatMap(({ wire: w, points }) => {
    const above = lines.filter((o) => o.wire.route.layer < w.route.layer).flatMap((o) => segments(o.points).map((s) => [s, o.wire.od / 2] as const));
    const tags: Tag[] = [];
    const route = w.route.id;
    let begin = 0;
    for (let n = 1; n < w.pins.length; n++) {
      const end = points.findIndex((c, i) => i > begin && same(c, w.pins[n].at));
      const hop = segments(points.slice(begin, end + 1));
      begin = end;
      const [a, b] = [ownerOf(w.pins[n - 1].ref), ownerOf(w.pins[n].ref)];
      if (a === b) continue;
      const total = hop.reduce((sum, s) => sum + dist(...s), 0);
      let best: { tag: Tag; far: number } | undefined;
      const short = wide(a) < wide(b) ? a : b;
      const tries = [[`${a} ↔ ${b}`, 1], [`${a} ↔ ${b}`, 0.85], [`→ ${short}`, 1], [`→ ${short}`, 0.75]] as const;
      for (const [words, k] of tries) {
        const size = Math.min(1.3, w.od * 0.78) * k;
        const half = (wide(words) * size) / 2 + 0.3;
        let gone = 0;
        for (const s of hop) {
          const [long, u] = [dist(...s), unit(s)];
          for (let t = half; t <= long - half; t += 0.1) {
            const at = add(s[0], u, t);
            const mine: Segment = [add(at, u, -half), add(at, u, half)];
            const far = Math.abs(gone + t - total / 2);
            if (best && far >= best.far) continue;
            if (pins.some((c) => pointToSegment(c, mine) < 0.9 + size / 2)) continue;
            if (above.some(([o, r]) => segmentGap(o, mine) < r + size / 2)) continue;
            if (avoid.some((r) => segmentToRect(mine, r) < size / 2)) continue;
            // 字永远由左往右读，名称和箭头跟着线真正的方向
            const flip = u[0] < -1e-6 || (Math.abs(u[0]) < 1e-6 && u[1] < 0);
            const angle = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
            best = { far, tag: { route, text: words.includes("↔") ? (flip ? `${b} ↔ ${a}` : `${a} ↔ ${b}`) : (short === b) !== flip ? `→ ${short}` : `← ${short}`, at, turn: flip ? angle + (angle > 0 ? -180 : 180) : angle, size, from: mine[0], to: mine[1] } };
          }
          gone += long;
        }
        if (best) break;
      }
      if (best) tags.push(best.tag);
    }
    return tags;
  });
}

/** 左右相反看的时候，字要跟着掉头 */
export const mirrored = (text: string) => (text.includes("↔") ? text.split(" ↔ ").reverse().join(" ↔ ") : text.replace(/^[→←]/, (c) => (c === "→" ? "←" : "→")));

/** 线色上面的字：浅色的线用黑字 */
export const inkOn = (color: string) => {
  const hex = /^#(..)(..)(..)$/.exec(color)?.slice(1).map((v) => parseInt(v, 16));
  const light = hex ? hex[0] * 0.3 + hex[1] * 0.59 + hex[2] * 0.11 > 140 : /white|yellow|light|pink|gold|beige|ivory|cyan|aqua|lime|orange|silver/i.test(color);
  return light ? "#111" : "#fff";
};

/** 每组线一个颜色：电源用暖色，地用深色，信号用冷色 */
const PALETTE: Record<string, string[]> = {
  [WIRE_COLORS.power]: ["#e0242b", "#f28c1a", "#d63fa0", "#dfae00", "#a8431c", "#ff7a6b"],
  [WIRE_COLORS.ground]: ["#1d2025", "#74808c", "#7a4b2a", "#5c6b2f", "#4b4f8a", "#a08c78"],
  [WIRE_COLORS.signal]: ["#3b6fe0", "#1f9d55", "#8a46d8", "#0fa3b1", "#7fae1b", "#5fa8f5"],
};
/** 只用来画图，不要存回项目。另外指定过颜色的照指定的画 */
export function painted(p: Project): Project {
  const count: Record<string, number> = {};
  const nets = (p.nets ?? []).map((n) => {
    const list = PALETTE[n.color];
    if (!list) return n;
    const i = (count[n.color] = (count[n.color] ?? -1) + 1);
    return { ...n, color: list[i % list.length] };
  });
  const by = new Map(nets.flatMap((n) => n.pins.map((r) => [r, n.color] as const)));
  return { ...p, ...(p.nets && { nets }), routes: p.routes.map((r) => ({ ...r, color: by.get(r.path[0] as string) ?? r.color })) };
}

/** 脚位名称写在模组内侧；横排的直着写才不会叠 */
export type Label = { ref: string; name: string; at: Vec; anchor: "start" | "end"; turn: number; rect: Rect };
export function labelsOf(l: Layout): Label[] {
  return l.modules.flatMap((m) => {
    const mid = [0, 1].map((n) => (m.outline.min[n] + m.outline.max[n]) / 2);
    const mine = [...l.pins.values()].filter((q) => q.kind !== "exit" && ownerOf(q.ref) === m.id);
    return mine.map((q): Label => {
      const mates = mine.filter((o) => o.group === q.group);
      const row = mates.length > 1 && Math.abs(mates[0].at[1] - mates[1].at[1]) < 0.01;
      const long = wide(q.name) * 1.25;
      const back = row ? q.at[1] > mid[1] : q.at[0] >= mid[0];
      const at: Vec = row ? [q.at[0], q.at[1] + (back ? -1.4 : 1.4)] : [q.at[0] + (back ? -1.4 : 1.4), q.at[1]];
      const [lo, hi] = back ? [-long, 0] : [0, long];
      const rect: Rect = row ? { min: [at[0] - 0.6, at[1] + lo], max: [at[0] + 0.6, at[1] + hi] } : { min: [at[0] + lo, at[1] - 0.6], max: [at[0] + hi, at[1] + 0.6] };
      return { ref: q.ref, name: q.name, at, anchor: back ? "end" : "start", turn: row ? -90 : 0, rect };
    });
  });
}

/** 模组名称的位置和大小：小一点，缩到模组里放得下，避开脚位 */
export function titleOf(m: Layout["modules"][number], l: Layout): { at: Vec; size: number } {
  const { min, max } = m.outline;
  const mid: Vec = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
  const size = Math.max(0.9, Math.min(1.6, (max[0] - min[0] - 1) / wide(m.id)));
  const half = (wide(m.id) * size) / 2;
  const pins = [...l.pins.values()].filter((q) => q.kind !== "exit" && ownerOf(q.ref) === m.id);
  // 脚位旁边还有它的名称，所以往模组里面多算一段
  const clear = (y: number) => Math.min(9, ...pins.map((q) => {
    const row = pins.some((o) => o !== q && o.group === q.group && Math.abs(o.at[1] - q.at[1]) < 0.01);
    const label = wide(q.name) * 1.25 + 1.4;
    const [dx, dy] = row ? [0.75, label] : [label, 0.75];
    const inward = [q.at[0] < mid[0] ? 1 : -1, q.at[1] > mid[1] ? -1 : 1];
    const xs = row ? [q.at[0] - dx, q.at[0] + dx] : [q.at[0], q.at[0] + inward[0] * dx].sort((a, b) => a - b);
    const ys = row ? [q.at[1], q.at[1] + inward[1] * dy].sort((a, b) => a - b) : [q.at[1] - dy, q.at[1] + dy];
    if (xs[0] > mid[0] + half || xs[1] < mid[0] - half) return 9;
    return Math.max(ys[0] - y - (row ? 0.9 : 0), y - ys[1] - (row ? 0.9 : 0)) - size / 2;
  }));
  let best = mid[1];
  for (let y = mid[1], d = 0; d <= (max[1] - min[1]) / 2 - size / 2 - 0.2; d += 0.25) for (const v of [y + d, y - d]) if (clear(best) < 0 && clear(v) > clear(best)) best = v;
  // 模组太小，里面放不下，写在外面
  if (clear(best) < 0) best = max[1] + size * 0.8;
  return { at: [mid[0], best], size };
}
