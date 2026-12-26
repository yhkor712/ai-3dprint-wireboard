import type { Layout, Pin } from "./layout.ts";
import { dist } from "./plane.ts";
import type { Net, Project } from "./types.ts";

/** 填资料时画的接法：使用者怎么接就怎么画；没有记录的用最短的补上 */
export function drawnLinks(p: Project, l: Layout, net: Net): [Pin, Pin][] {
  const links = (net.links ?? []).filter((q) => q.every((r) => net.pins.includes(r) && l.pins.has(r)));
  const routes = links.map((path, i) => ({ id: String(i), wire: net.wire, color: net.color, layer: 1, path }));
  return [...links.map(([a, b]): [Pin, Pin] => [l.pins.get(a)!, l.pins.get(b)!]), ...missingLinks({ ...p, routes }, l, net)];
}

/** 一组连线里还没画的部分：用最短的几段把已经画好的几块接起来。 */
export function missingLinks(p: Project, l: Layout, net: Net): [Pin, Pin][] {
  const pins = net.pins.map((r) => l.pins.get(r)).filter((q): q is Pin => !!q);
  const root = new Map(pins.map((q) => [q.ref, q.ref]));
  const find = (r: string): string => (root.get(r) === r ? r : find(root.get(r)!));
  const join = (a: string, b: string) => {
    const [x, y] = [find(a), find(b)];
    if (x !== y) root.set(x, y);
    return x !== y;
  };
  for (const r of p.routes) {
    const refs = r.path.filter((q): q is string => typeof q === "string" && root.has(q));
    refs.slice(1).forEach((q) => join(refs[0], q));
  }
  // 出口已经接了线，就从别的针脚分出去，板边不接两根线
  const used = new Set(p.routes.flatMap((r) => r.path));
  const far = ([a, b]: [Pin, Pin]) => dist(a.at, b.at) + [a, b].filter((q) => q.kind === "exit" && used.has(q.ref)).length * 1000;
  return pins
    .flatMap((a, i) => pins.slice(i + 1).map((b): [Pin, Pin] => [a, b]))
    .sort((s, t) => far(s) - far(t))
    .filter(([a, b]) => join(a.ref, b.ref));
}
