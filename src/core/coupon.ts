import type { Manifold, ManifoldToplevel } from "manifold-3d";
import { digits } from "./digits.ts";

/** 试片参数，单位 mm。 */
export const COUPON = {
  grooveWidths: [1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 2.6, 2.8],
  grooveDepth: 2.4,
  windowWidths: [3, 4, 5, 6],
  windowDepths: [2.5, 4.5, 6.5],
  windowLength: 12.2, // 4 针 × 2.54 + 两端余量
  pocket: 20,
  screwHoles: [3.0, 3.2, 3.4, 3.6],
  postHoles: [4.1, 4.2, 4.3, 4.4],
  post: 4,
  pinPitch: 2.54,
  combWidth: 1.7,
};

const EPS = 0.01; // 切割体多伸出一点，避免留下零厚度的面
const MARK = 0.4; // 刻字深度
const LABEL = 2.6; // 字高

export type Coupon = { name: string; solid: Manifold };

export function makeCoupons(m: ManifoldToplevel): Coupon[] {
  const { Manifold: M } = m;
  const box = (x: number, y: number, z: number, dx: number, dy: number, dz: number) =>
    M.cube([dx, dy, dz]).translate([x, y, z]);
  const label = (text: string, x: number, y: number, top: number) =>
    digits(m, text, LABEL, MARK + EPS).translate([x, y, top - MARK]);
  const hole = (x: number, y: number, d: number, h: number) =>
    M.cylinder(h + 2 * EPS, d / 2, d / 2, 64).translate([x, y, -EPS]);

  // 1 槽宽：每条槽从左边进、转 90 度、从上边出
  const grooves = () => {
    const [W, H, T, pitch] = [90, 60, 3, 6.5];
    const z = T - COUPON.grooveDepth;
    const cuts = COUPON.grooveWidths.flatMap((w, i) => {
      const y = 4 + pitch * i;
      const x = W - 6 - pitch * i;
      return [
        box(-EPS, y - w / 2, z, x + w / 2 + EPS, w, T),
        box(x - w / 2, y - w / 2, z, w, H - y + w, T),
        label(w.toFixed(1), 4, y + w / 2 + 0.6, T),
      ];
    });
    return box(0, 0, 0, W, H, T).subtract(M.union(cuts));
  };

  // 2 焊接窗口：平的一面贴模组，从阶梯那一面焊；宽度 × 深度
  const windows = () => {
    const [W, margin, row, wall] = [44, 7, 16, 4];
    const depths = COUPON.windowDepths;
    const steps = [box(0, 0, 0, W, margin + row, depths[0])];
    const cuts: Manifold[] = [];
    depths.forEach((d, k) => {
      const y = margin + row * k;
      steps.push(box(0, y, 0, W, row, d));
      cuts.push(label(d.toFixed(1), W - 6.5, y + row / 2 - LABEL / 2, d));
      let x = wall;
      for (const w of COUPON.windowWidths) {
        cuts.push(box(x, y + (row - COUPON.windowLength) / 2, -EPS, w, COUPON.windowLength, d + 2 * EPS));
        if (k === 0) cuts.push(label(String(w), x + w / 2 - LABEL * 0.275, 3, d));
        x += w + wall;
      }
    });
    return M.union(steps).subtract(M.union(cuts));
  };

  // 3 配合：20 mm 方槽、螺丝孔、定位孔、2.54 mm 间距并排槽
  const fits = () => {
    const [W, H, T] = [72, 45, 4];
    const cuts = [box(5, 20, T - 1.6, COUPON.pocket, COUPON.pocket, T)];
    [...COUPON.screwHoles, ...COUPON.postHoles].forEach((d, i) => {
      const x = 7 + 8.2 * i;
      cuts.push(hole(x, 7, d, T), label(d.toFixed(1), x - 2.2, 11, T));
    });
    for (let k = 0; k < 5; k++) {
      const y = 25 + COUPON.pinPitch * k;
      cuts.push(box(35, y - COUPON.combWidth / 2, T - 2, W, COUPON.combWidth, T));
    }
    return box(0, 0, 0, W, H, T).subtract(M.union(cuts));
  };

  // 4 定位柱：插进试片 3 的定位孔
  const post = () =>
    box(0, 0, 0, 12, 12, 3).add(M.cylinder(7, COUPON.post / 2, COUPON.post / 2, 64).translate([6, 6, 2]));

  const parts = [
    { name: "1-槽宽", solid: grooves(), at: [0, 0] },
    { name: "2-焊接窗口", solid: windows(), at: [0, 65] },
    { name: "3-配合", solid: fits(), at: [49, 65] },
    { name: "4-定位柱", solid: post(), at: [95, 0] },
  ];
  const all = M.union(parts.map((p) => p.solid.translate([p.at[0], p.at[1], 0])));
  return [{ name: "全部-一次打印", solid: all }, ...parts.map(({ name, solid }) => ({ name, solid }))];
}
