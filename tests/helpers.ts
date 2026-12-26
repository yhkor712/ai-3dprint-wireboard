import { expect } from "vitest";
import type { Manifold } from "manifold-3d";
import { toStl } from "../src/core/stl.ts";

/** 重新读 STL：每条边都要有反向的另一半，体积要和实体一致。 */
export function expectWatertight(name: string, solid: Manifold) {
  const stl = toStl(solid);
  const d = new DataView(stl.buffer);
  const n = d.getUint32(80, true);
  expect(stl.length).toBe(84 + n * 50);
  const edges = new Map<string, number>();
  let volume = 0;
  for (let t = 0; t < n; t++) {
    const f = Array.from({ length: 9 }, (_, i) => d.getFloat32(84 + t * 50 + 12 + i * 4, true));
    const [a, b, c] = [f.slice(0, 3), f.slice(3, 6), f.slice(6, 9)];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p}|${q}`, (edges.get(`${p}|${q}`) ?? 0) + 1);
  }
  let open = 0;
  for (const [key, count] of edges) {
    const [a, b] = key.split("|");
    if (edges.get(`${b}|${a}`) !== count) open++;
  }
  expect(open, `${name} 没封闭的边`).toBe(0);
  expect(Math.abs(volume - solid.volume())).toBeLessThan(0.5);
}
