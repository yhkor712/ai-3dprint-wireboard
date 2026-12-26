import type { Manifold, ManifoldToplevel } from "manifold-3d";

// 七段数字：a 上、b 右上、c 右下、d 下、e 左下、f 左上、g 中
const SEGMENTS: Record<string, string> = {
  "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc",
  "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg",
};

/** 生成数字实体（左下角在原点，沿 X 排列），用来刻在表面。只支持 0-9 和小数点。 */
export function digits(m: ManifoldToplevel, text: string, height: number, depth: number, stroke = 0.5): Manifold {
  const w = height * 0.55;
  const mid = (height - stroke) / 2;
  const half = height / 2;
  const bar = (x: number, y: number, dx: number, dy: number) =>
    m.Manifold.cube([dx, dy, depth]).translate([x, y, 0]);
  const parts: Manifold[] = [];
  let x = 0;
  for (const ch of text) {
    if (ch === ".") {
      parts.push(bar(x, 0, stroke, stroke));
      x += stroke * 2;
      continue;
    }
    const shape: Record<string, () => Manifold> = {
      a: () => bar(x, height - stroke, w, stroke),
      b: () => bar(x + w - stroke, half, stroke, half),
      c: () => bar(x + w - stroke, 0, stroke, half),
      d: () => bar(x, 0, w, stroke),
      e: () => bar(x, 0, stroke, half),
      f: () => bar(x, half, stroke, half),
      g: () => bar(x, mid, w, stroke),
    };
    if (!SEGMENTS[ch]) throw new Error(`不支持的字符：${ch}`);
    for (const s of SEGMENTS[ch]) parts.push(shape[s]());
    x += w + stroke;
  }
  return m.Manifold.union(parts);
}
