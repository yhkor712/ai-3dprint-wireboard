import type { Issue } from "./check.ts";
import type { Layout, Pin } from "./layout.ts";
import { missingLinks } from "./nets.ts";
import type { Project } from "./types.ts";

const list = (pins: Pin[]) => pins.map((q) => q.ref).join("、");

/** 只看接线表，不看走线，所以还没摆放、还没画线就能查。done：接线已经写完，漏接就是错误；在网页里接到一半时只提醒。 */
export function checkCircuit(p: Project, l: Layout, done = false): Issue[] {
  const issues: Issue[] = [];
  const open: Issue["level"] = done ? "错误" : "警告";
  const add = (level: Issue["level"], message: string, ...targets: string[]) => issues.push({ level, message, targets });
  const lack = (message: string, ...targets: string[]) => issues.push({ level: "警告", message, targets, lack: true });
  const nets = (p.nets ?? []).map((n) => ({ net: n, on: `net:${n.id}`, pins: n.pins.map((r) => l.pins.get(r)).filter((q): q is Pin => !!q) }));

  // 电路上接通的针脚：接线表，加上模组里面本来就通的
  const root = new Map([...l.pins.keys()].map((r) => [r, r]));
  const find = (r: string): string => (root.get(r) === r ? r : find(root.get(r)!));
  const join = (refs: string[]) => refs.slice(1).forEach((r) => root.set(find(r), find(refs[0])));
  for (const { pins } of nets) if (pins.length) join(pins.map((q) => q.ref));
  for (const m of l.modules) for (const set of m.def.common ?? []) join(set.map((n) => `${m.id}.${n}`).filter((r) => l.pins.has(r)));
  const wired = new Set(nets.flatMap((n) => n.pins));

  for (const { net, on, pins } of nets) {
    const gone = net.pins.filter((r) => !l.pins.has(r));
    if (gone.length) add("错误", `连线「${net.id}」里没有这些针脚：${gone.join("、")}`, on);
    const power = pins.filter((q) => q.type === "power");
    const ground = pins.filter((q) => q.type === "ground");
    const sources = pins.filter((q) => q.source);
    // 画完的线由走线检查报短路，这里只补还没画的
    if (missingLinks(p, l, net).length) {
      if (power.length && ground.length) add("错误", `电源和地接在一起：${list(pins)}`, on);
      const volts = [...new Set(pins.filter((q) => q.volts !== undefined).map((q) => q.volts))];
      if (volts.length > 1) add("错误", `不同电压接在一起（${volts.join(" V、")} V）：${list(pins)}`, on);
    }
    const feeds = power.filter((q) => q.source);
    // 同一个接口常有两脚都是同一个电源，不算并联
    if (new Set(feeds.map((q) => q.ref.split(".")[0])).size > 1) add("错误", `两个供电端接在一起：${list(feeds)}`, on);
    const amps = pins.filter((q) => !q.source).reduce((sum, q) => sum + (q.amps ?? 0), 0);
    if (!sources.length && (power.length || ground.length)) lack(`连线「${net.id}」没有供电端，算不出电流：${list(pins)}`, on);
    for (const q of sources) if (q.maxAmps !== undefined && amps > q.maxAmps + 1e-6) add("错误", `${q.ref} 最多给 ${q.maxAmps} A，但接在上面的共要 ${amps.toFixed(1)} A`, on);

    const max = p.wires[net.wire]?.maxAmps ?? Infinity;
    if (amps > max + 1e-6 && missingLinks(p, l, net).length) add("警告", `连线「${net.id}」共 ${amps.toFixed(1)} A，超过 ${net.wire} 的 ${max} A`, on);

    const supply = feeds[0];
    if (done && supply?.kind === "exit" && supply.maxAmps !== undefined && supply.maxAmps > max) add("警告", `${supply.ref} 能给 ${supply.maxAmps} A，但线只能走 ${max} A：短路时线会先烧，要在电源那端加 ${max} A 以内的保险丝`, on);
    for (const q of power) {
      if (q.source || !q.range || !supply) continue;
      if (supply.volts === undefined) lack(`${supply.ref} 没有写电压，不能确认 ${q.ref} 受得了（要 ${q.range.join(" 到 ")} V）`, on);
      else if (supply.volts < q.range[0] || supply.volts > q.range[1]) add("错误", `${q.ref} 要 ${q.range.join(" 到 ")} V，但 ${supply.ref} 给 ${supply.volts} V`, on);
      else if (done && q.range[1] > q.range[0] && supply.volts > q.range[1] * 0.85) add("警告", `${q.ref} 最高 ${q.range[1]} V，现在 ${supply.volts} V 很接近；电源如果是电池，充满时可能超过`, on);
    }
    const signals = pins.filter((q) => q.type === "signal");
    for (const from of signals) for (const to of signals) {
      if (from === to || from.drives === undefined || !to.range) continue;
      if (from.drives < to.range[0] || from.drives > to.range[1]) add("错误", `${from.ref} 的信号是 ${from.drives} V，${to.ref} 要 ${to.range.join(" 到 ")} V`, on);
      else if (done && to.range[0] > 0 && from.drives < to.range[0] * 1.05) add("警告", `${from.ref} 的信号 ${from.drives} V 刚好在 ${to.ref} 的下限，没有余量`, on);
    }
    const coils = pins.filter((q) => q.coil && q.type === "power");
    if (coils.length) add("警告", `${list(coils)} 是有线圈的负载：要在它的正负两端并一个续流二极管，否则断电时会打坏模组`, on);
    for (const q of pins) if (q.avoid) add("警告", `用到了 ${q.ref}：${q.avoid}`, on);

    // 信号要有共同的地才有意义
    const owners = [...new Set(signals.map((q) => q.ref.split(".")[0]))].filter((id) => l.modules.some((m) => m.id === id));
    const grounds = (id: string) => new Set([...l.pins.values()].filter((q) => q.type === "ground" && q.ref.startsWith(`${id}.`) && !q.apart).map((q) => find(q.ref)));
    for (const id of owners.slice(1)) {
      const [a, b] = [grounds(owners[0]), grounds(id)];
      if (a.size && b.size && ![...a].some((r) => b.has(r))) add(open, `信号「${net.id}」的两端 ${owners[0]} 和 ${id} 没有共地`, on);
    }
  }

  for (const m of l.modules) {
    const pins = [...l.pins.values()].filter((q) => q.kind !== "exit" && q.ref.startsWith(`${m.id}.`));
    const loose = pins.filter((q) => q.must && !wired.has(q));
    if (loose.length && nets.length) add(open, `这些脚一定要接：${list(loose)}`, `module:${m.id}`);
    for (const q of pins) for (const other of q.apart ?? []) {
      const ref = `${m.id}.${other}`;
      if (l.pins.has(ref) && find(ref) === find(q.ref)) add("错误", `${q.ref} 和 ${ref} 不能接通，现在接通了`, `module:${m.id}`);
    }
  }
  return issues;
}
