import { layoutOf } from "./layout.ts";
import type { Placement, Project } from "./types.ts";

/**
 * 从接法推出没写明的事，存档不变：
 * - 经过模组的电压和电流：MOS 出来的电压等于进去的，进去的电流等于负载的总和
 * - 没有指定线种的，照整组的总电流挑最细的线
 */
export function derive(p: Project): Project {
  const nets = p.nets ?? [];
  let now: Project = { ...p, routes: [] };
  const lookup = () => {
    const { pins } = layoutOf(now);
    const group = (ref: string) => (nets.find((n) => n.pins.includes(ref))?.pins ?? []).filter((r) => r !== ref).map((r) => pins.get(r)).filter((q) => !!q);
    return { pins, group };
  };
  for (let round = 0; round < p.place.length + 1; round++) {
    const { pins, group } = lookup();
    const place = now.place.map((m, i) => {
      const f = p.modules[m.module].flow;
      if (!f) return m;
      const mine = p.place[i].pins ?? {};
      const next: NonNullable<Placement["pins"]> = structuredClone(m.pins ?? {});
      const put = (name: string, key: "volts" | "amps", v: number | undefined) => { if (v !== undefined && mine[name]?.[key] === undefined) next[name] = { ...next[name], [key]: v }; };
      const load = group(`${m.id}.${f.out[0]}`).filter((q) => !q.source && q.amps !== undefined);
      const amps = load.length ? load.reduce((sum, q) => sum + q.amps!, 0) : undefined;
      const supply = group(`${m.id}.${f.in[0]}`).find((q) => q.source)?.volts;
      if (f.volts === "same") put(f.out[0], "volts", supply);
      const out = pins.get(`${m.id}.${f.out[0]}`)?.volts;
      const drawn = f.volts === "same" ? amps : supply && out && amps !== undefined ? Math.ceil((amps * out * 100) / (supply * (f.efficiency ?? 0.8))) / 100 : undefined;
      for (const name of f.in) put(name, "amps", drawn);
      return Object.keys(next).length ? { ...m, pins: next } : m;
    });
    now = { ...now, place };
  }
  const { pins } = lookup();
  const sizes = Object.entries(p.wires).sort((a, b) => a[1].od - b[1].od);
  const picked = nets.map((n) => {
    if (n.fixed) return n;
    const amps = n.pins.map((r) => pins.get(r)).reduce((sum, q) => sum + (q && !q.source ? q.amps ?? 0 : 0), 0);
    return { ...n, wire: (sizes.find(([, w]) => w.maxAmps >= amps) ?? sizes.at(-1)!)[0] };
  });
  const wire = (path: Project["routes"][number]["path"]) => picked.find((n) => typeof path[0] === "string" && n.pins.includes(path[0]));
  return { ...now, nets: picked, routes: p.routes.map((r) => { const n = wire(r.path); return n ? { ...r, wire: n.wire, color: n.color } : r; }) };
}
