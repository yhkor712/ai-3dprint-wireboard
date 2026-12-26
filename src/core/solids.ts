import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d";
import type { Layout, RoutedWire } from "./layout.ts";
import { type Rect, segments } from "./plane.ts";
import type { Vec } from "./types.ts";

const EPS = 0.01;
const ROUND = 64;

export type Part = {
  name: string;
  /** 组装位置：底板背面在 z = 0，正面朝 +z，走线层往 -z 叠 */
  assembled: Manifold;
  /** 打印方向：平放在 z = 0，槽口朝上 */
  print: Manifold;
};

export function makeParts(m: ManifoldToplevel, l: Layout): Part[] {
  const { Manifold: M, CrossSection: C } = m;
  const { s } = l;
  const [W, H] = l.size;
  const flat = (r: Rect) => C.square([r.max[0] - r.min[0], r.max[1] - r.min[1]]).translate(r.min);
  const disc = (c: Vec, d: number) => C.circle(d / 2, ROUND).translate(c);
  /** 把平面图形拉成 z0 到 z1 的实体 */
  const slab = (c: CrossSection, z0: number, z1: number) => c.extrude(z1 - z0).translate([0, 0, z0]);
  const board = flat({ min: [0, 0], max: [W, H] });
  const holes = C.union([
    ...l.screws.map((c) => disc(c, s.screwHole)),
    ...l.locators.map((c) => disc(c, s.pinHole)),
  ]);
  const groove = (w: RoutedWire) =>
    C.union(segments(w.points).map(([a, b]) => C.hull([disc(a, w.groove), disc(b, w.groove)])));

  // 底板：正面开模组槽，槽底开焊接窗口
  let base = slab(board.subtract(holes), 0, l.base);
  const cuts = l.modules.flatMap((q) => [
    slab(flat(q.pocket), l.floor, l.base + EPS),
    ...q.bumps.map((b) => slab(flat(b), l.floor - b.height - 0.2, l.base + EPS)),
  ]);
  cuts.push(...l.windows.map((w) => slab(flat(w.rect), -EPS, l.floor + EPS)));
  base = base.subtract(M.union(cuts));
  const parts: Part[] = [{ name: "底板", assembled: base, print: base }];
  // 翻面用旋转，不用镜像，否则左右会反
  const flip = (solid: Manifold, bottom: number) => solid.rotate([0, 180, 0]).translate([W, 0, bottom]);

  l.layers.forEach((layer, i) => {
    const inner = -layer.start;
    const outer = inner - layer.thickness;
    const opened = C.union([holes, ...l.windows.map((w) => flat(w.rect))]);
    const mine = l.wires.filter((w) => w.route.layer === i + 1);
    const slots = mine.map((w) => slab(groove(w), outer - EPS, outer + w.od));
    let solid = slab(board.subtract(opened), outer, inner);
    if (slots.length) solid = solid.subtract(M.union(slots));
    parts.push({ name: `走线层${i + 1}`, assembled: solid, print: flip(solid, inner) });
  });

  if (s.cover > 0) {
    // 排针可能凸出最外层，盖板在那里开孔
    const open = C.union([holes, ...l.windows.filter((w) => w.kind === "header").map((w) => flat(w.rect))]);
    const solid = slab(board.subtract(open), -l.stack - s.cover, -l.stack);
    parts.push({ name: "盖板", assembled: solid, print: flip(solid, -l.stack) });
  }
  if (l.locators.length) {
    const length = l.base + l.stack + s.cover - 0.6;
    const pins = M.union(l.locators.map((c) => slab(disc(c, s.pinDiameter), l.base - 0.3 - length, l.base - 0.3)));
    const upright = M.union(l.locators.map((_, i) => slab(disc([5 + i * 10, 5], s.pinDiameter), 0, length)));
    parts.push({ name: "定位销", assembled: pins, print: upright });
  }
  return parts;
}
