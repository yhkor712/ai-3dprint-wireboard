import { useState } from "react";
import * as edit from "../core/edit.ts";
import { layoutOf } from "../core/layout.ts";
import * as me from "../core/module-edit.ts";
import type { Exit, ModuleDef, PinInfo, PinRow, Placement, Project, Vec } from "../core/types.ts";
import { Num, Text } from "./fields.tsx";
import { Icon, IconButton } from "./icons.tsx";

export type Picked = { kind: "module" | "exit" | "net" | edit.Hole; id: string } | { kind: "board" };
type Props = {
  project: Project;
  picked: Picked;
  /** 做一个修改；不行就说明原因并返回 false */
  change: (f: (p: Project) => Project) => boolean;
  pick: (q?: Picked) => void;
  onFlip: (def: ModuleDef) => void;
};
const NEXT = { power: "ground", ground: "signal", signal: "power" } as const;
const KIND = { power: "电源", ground: "地", signal: "信号" } as const;

const Dot = ({ type, open, onClick }: { type: PinInfo["type"]; open?: boolean; onClick: () => void }) => (
  <button type="button" className={`dot ${type} ${open ? "open" : ""}`} aria-label={`${KIND[type]}，按一下换`} title={`${KIND[type]}，按一下换`} aria-expanded={open} onClick={onClick} />
);

/** 点脚位旁的圆点打开：挑一个常用的，再填供电和电流 */
function Common({ pin, amps, onPick, onFacts }: { pin: PinInfo; amps?: boolean; onPick: (name: string) => void; onFacts: (patch: Pick<PinInfo, "amps" | "source">) => boolean }) {
  return (
    <div className="common" role="group" aria-label={`${pin.name} 是什么`}>
      {(["power", "ground", "signal"] as const).map((type) => (
        <div key={type} className="line"><i className={`tint ${type}`} />
          <div>{me.COMMON[type].map((name) => <button key={name} type="button" className={pin.type === type && pin.name.startsWith(name) ? "on" : ""} onClick={() => onPick(name)}>{name}</button>)}</div>
        </div>
      ))}
      {pin.type !== "signal" && <div className="line facts">
        {pin.type === "power" && <label className="check"><input type="checkbox" checked={!!pin.source} onChange={(e) => onFacts({ source: e.target.checked, amps: e.target.checked ? undefined : pin.amps })} />从这里供电</label>}
        {amps && !pin.source && <><Num label="会用到几安" hint="电流" empty value={pin.amps} onChange={(v) => onFacts({ amps: v })} />A</>}
      </div>}
    </div>
  );
}

export function Card(props: Props) {
  const { picked, project: p, pick } = props;
  const body = () => {
    switch (picked.kind) {
      case "board": return <BoardCard {...props} />;
      case "module": return p.place.some((m) => m.id === picked.id) && <ModuleCard {...props} id={picked.id} />;
      case "exit": return p.exits.some((e) => e.id === picked.id) && <ExitCard {...props} id={picked.id} />;
      case "net": return p.nets?.some((n) => n.id === picked.id) && <NetCard {...props} id={picked.id} />;
      default: return p[picked.kind === "screw" ? "screws" : "locators"][+picked.id] && <HoleCard {...props} kind={picked.kind} index={+picked.id} />;
    }
  };
  const inner = body();
  return inner ? <section className="card" aria-label="详细资料"><div className="close"><IconButton name="close" label="收起" onClick={() => pick(undefined)} /></div>{inner}</section> : null;
}

function BoardCard({ project: p, change }: Props) {
  const size = (k: 0 | 1) => (v?: number) => change((q) => edit.changeBoard(q, { size: q.size.map((o, i) => (i === k ? v! : o)) as Vec }));
  return <>
    <h2>底板</h2>
    <div className="line"><span>尺寸</span><Num label="宽 mm" value={p.size[0]} onChange={size(0)} />×<Num label="高 mm" value={p.size[1]} onChange={size(1)} />mm</div>
    <div className="line"><span>走线层</span><Num label="层数" value={p.layers} onChange={(v) => change((q) => edit.changeBoard(q, { layers: v! }))} />层</div>
    <button type="button" onClick={() => change((q) => { const next = edit.addHole(q, "screw"); if (!next) throw new edit.EditError("没有空位放螺丝孔"); return next; })}><Icon name="plus" />螺丝孔</button>
  </>;
}

function HoleCard({ project: p, kind, index, change, pick }: Props & { kind: edit.Hole; index: number }) {
  const at = p[kind === "screw" ? "screws" : "locators"][index];
  const set = (k: 0 | 1) => (v?: number) => change((q) => edit.moveHole(q, kind, index, at.map((o, i) => (i === k ? v! : o)) as Vec));
  return <>
    <h2>{kind === "screw" ? "螺丝孔" : "定位孔"}</h2>
    <div className="line"><span>离左</span><Num label="离左边 mm" value={at[0]} onChange={set(0)} /><span className="short">离下</span><Num label="离下边 mm" value={at[1]} onChange={set(1)} /></div>
    <button type="button" onClick={() => { if (change((q) => edit.removeHole(q, kind, index))) pick(undefined); }}><Icon name="trash" />删除</button>
  </>;
}

function NetCard({ project: p, id, change, pick }: Props & { id: string }) {
  const net = p.nets!.find((n) => n.id === id)!;
  return <>
    <h2>接在一起</h2>
    <ul className="refs">{net.pins.map((r) => <li key={r}>{r.replace(".", "  ")}<IconButton name="close" label={`拆开 ${r}`} onClick={() => change((q) => edit.disconnect(q, r))} /></li>)}</ul>
    <div className="line"><span>线</span>
      <select aria-label="线的粗细" value={net.fixed ? net.wire : ""} onChange={(e) => change((q) => edit.setWire(q, id, e.target.value || undefined))}>
        <option value="">自动</option>
        {Object.entries(p.wires).map(([k, w]) => <option key={k} value={k}>{k}（{w.maxAmps} A 以内）</option>)}
      </select>
    </div>
    <button type="button" onClick={() => { if (change((q) => edit.removeNet(q, id))) pick(undefined); }}><Icon name="trash" />{net.pins.length > 2 ? "全部拆掉" : "拆掉"}</button>
  </>;
}

function ExitCard({ project: p, id, change, pick }: Props & { id: string }) {
  const e = p.exits.find((q) => q.id === id)!;
  const [open, setOpen] = useState<number>();
  const now = open === undefined ? undefined : e.pins[open];
  const sides: [Exit["side"], string][] = [["left", "左边"], ["right", "右边"], ["top", "上边"], ["bottom", "下边"]];
  const middle = (side: Exit["side"]): Vec => ({ left: [0, p.size[1] / 2], right: [p.size[0], p.size[1] / 2], top: [p.size[0] / 2, p.size[1]], bottom: [p.size[0] / 2, 0] } as Record<Exit["side"], Vec>)[side];
  return <>
    <h2><Text label="名称" value={id} onChange={(v) => { const ok = change((q) => edit.rename(q, id, v)); if (ok) pick({ kind: "exit", id: v.trim() }); return ok; }} /></h2>
    <div className="line"><span>从哪边出</span>{sides.map(([s, label]) => <IconButton key={s} name={s} label={label} on={e.side === s} onClick={() => change((q) => edit.moveExit(q, id, middle(s)))} />)}</div>
    <div className="pins one">
      {e.pins.map((q, i) => (
        <div key={i} className="pin-line">
          <Dot type={q.type} open={open === i} onClick={() => setOpen(open === i ? undefined : i)} />
          <Text label="线的名称" value={q.name} onChange={(v) => change((o) => edit.changeExitPin(o, id, i, { name: v }))} />
          <Num label="最多几安" hint="电流" empty value={q.amps} onChange={(v) => change((o) => edit.changeExitPin(o, id, i, { amps: v }))} />A
          <IconButton name="close" label={`拿掉 ${q.name}`} onClick={() => change((o) => edit.removeExitPin(o, id, i))} />
        </div>
      ))}
    </div>
    {now && <Common pin={now} onPick={(name) => change((o) => edit.changeExitPin(o, id, open!, me.asCommon(now.name, name, e.pins.filter((q) => q !== now).map((q) => q.name))))} onFacts={(patch) => change((o) => edit.changeExitPin(o, id, open!, patch))} />}
    <div className="line"><button type="button" onClick={() => change((q) => edit.addExitPin(q, id))}><Icon name="plus" />加一根</button>
      <button type="button" onClick={() => { if (change((q) => edit.remove(q, id))) pick(undefined); }}><Icon name="trash" />删除</button></div>
  </>;
}

function ModuleCard({ project: p, id, change, pick, onFlip }: Props & { id: string }) {
  const m = p.place.find((q) => q.id === id)!;
  const d = p.modules[m.module];
  const box = layoutOf({ ...p, routes: [] }).modules.find((q) => q.id === id)!.outline;
  const def = (f: (d: ModuleDef) => ModuleDef, names?: Record<string, string>) => change((q) => { const old = q.modules[m.module]; return edit.changeDef(q, m.module, f(old), names); });
  const wrong = me.checkModule(d).issues.find((i) => i.level === "错误");
  const alone = p.place.filter((q) => q.module === m.module).length === 1;
  const rename = (v: string) => {
    const name = v.trim();
    // 自己填的模组，名称跟着一起改，下次拉进来才认得
    const ok = change((q) => {
      const next = edit.rename(q, id, name);
      const old = next.modules[m.module];
      return alone && old.name === id ? edit.changeDef(next, m.module, { ...old, name }) : next;
    });
    if (ok) pick({ kind: "module", id: name });
    return ok;
  };
  const size = (k: 0 | 1) => (v?: number) => def((q) => me.resize(q, q.size.map((o, i) => (i === k ? v! : o)) as Vec));
  const move = (k: 0 | 1) => (v?: number) => change((q) => edit.moveModule(q, id, m.at.map((o, i) => (i === k ? o + v! - box.min[k] : o)) as Vec));
  return <>
    <h2><Text label="名称" value={id} onChange={rename} /></h2>
    <div className="line tools">
      <IconButton name="rotate" label="转 90 度" onClick={() => change((q) => edit.rotateModule(q, id))} />
      {d.stl && <IconButton name="flip" label="STL 翻面" onClick={() => onFlip(d)} />}
      <IconButton name="trash" label="拿掉模组" onClick={() => { if (change((q) => edit.remove(q, id))) pick(undefined); }} />
    </div>
    <div className="line"><span>尺寸</span><Num label="宽 mm" value={d.size[0]} onChange={size(0)} />×<Num label="高 mm" value={d.size[1]} onChange={size(1)} />mm</div>
    <div className="line"><span>离左</span><Num label="离板子左边 mm" value={box.min[0]} onChange={move(0)} /><span className="short">离下</span><Num label="离板子下边 mm" value={box.min[1]} onChange={move(1)} /></div>
    {d.rows.map((r, i) => <Row key={i} d={d} r={r} index={i} turned={m.rot !== 0} def={def} facts={m.pins} setFacts={(name, patch) => change((q) => edit.setFacts(q, id, name, patch))} />)}
    <button type="button" onClick={() => def((q) => me.addRow(q, d.rows.at(-1)?.kind ?? "pad"))}><Icon name="plus" />{d.rows.length ? "再一排脚位" : "脚位"}</button>
    {wrong && <p className="wrong">{wrong.message}</p>}
    <label className="check"><input type="checkbox" checked={d.measured} onChange={(e) => def((q) => ({ ...q, measured: e.target.checked }))} />已用卡尺量过</label>
  </>;
}

function Row({ d, r, index, turned, def, facts, setFacts }: { d: ModuleDef; r: PinRow; index: number; turned: boolean; facts?: Placement["pins"]; setFacts: (name: string, patch: Pick<PinInfo, "amps" | "source">) => boolean; def: (f: (d: ModuleDef) => ModuleDef, names?: Record<string, string>) => boolean }) {
  const edge = me.fromEdge(d, r.at);
  const move = (k: 0 | 1) => (v?: number) => def((q) => me.changeRow(q, index, { at: me.toCenter(q, edge.map((o, i) => (i === k ? v! : o)) as Vec) }));
  const across = r.dir === "x";
  const [open, setOpen] = useState<number>();
  const now = open === undefined ? undefined : r.pins[open];
  return (
    <fieldset>
      <legend>第 {index + 1} 排{turned ? "（照没转的方向）" : ""}</legend>
      <div className="line count">
        <Num label="几针" value={r.pins.length} onChange={(v) => def((q) => me.setCount(q, index, v!))} />针
        {!r.offsets && <><span className="short">间距</span><Num label="针距 mm" value={r.pitch} onChange={(v) => def((q) => me.changeRow(q, index, { pitch: v! }))} /></>}
        {r.pins.length > 1 && <IconButton name="uneven" label={r.offsets ? "改回间距一样" : "间距不一样，每针分开填"} on={!!r.offsets} onClick={() => def((q) => me.apart(q, index, !r.offsets))} />}
        <IconButton name={across ? "right" : "top"} label={across ? "横排，按一下改直排" : "直排，按一下改横排"} onClick={() => def((q) => me.changeRow(q, index, { dir: across ? "y" : "x" }))} />
      </div>
      {r.offsets
        ? <div className="line"><span>整排{across ? "离下" : "离左"}</span><Num label={`整排离模组${across ? "下" : "左"}边 mm`} value={edge[across ? 1 : 0]} onChange={move(across ? 1 : 0)} /></div>
        : <div className="line"><span>第一针离左</span><Num label="第一针离模组左边 mm" value={edge[0]} onChange={move(0)} /><span className="short">离下</span><Num label="第一针离模组下边 mm" value={edge[1]} onChange={move(1)} /></div>}
      <div className={`pins ${r.offsets ? "one" : ""}`}>
        {r.pins.map((q, k) => (
          <div key={k} className="pin-line">
            {/* 附带的模组已经写好每一脚的用途，不套常用脚位 */}
            <Dot type={q.type} open={open === k} onClick={() => (q.use ? def((o) => me.changePin(o, index, k, { type: NEXT[q.type] })) : setOpen(open === k ? undefined : k))} />
            <Text label={`第 ${k + 1} 针的名称；一次贴上整排也可以`} value={q.name} onChange={(v) => {
              const list = v.split(/[\s,，、;；]+/).filter(Boolean);
              if (list.length > 1) {
                const next = me.namePins(d, index, v).rows[index].pins;
                return def((o) => me.namePins(o, index, v), Object.fromEntries(r.pins.flatMap((p, n) => (next[n] ? [[p.name, next[n].name]] : []))));
              }
              // 名称看得出是电源或地时，顺便改类型
              return def((o) => me.changePin(o, index, k, { name: v, type: q.type === "signal" ? me.guessPin(v.trim()).type : q.type }), { [q.name]: v.trim() });
            }} />
            {r.offsets && <><span className="short">{across ? "离左" : "离下"}</span><Num label={`${q.name} 离模组${across ? "左" : "下"}边 mm`} value={me.fromEdge(d, me.pinAt(r, k))[across ? 0 : 1]} onChange={(v) => def((o) => me.movePin(o, index, k, v!))} /></>}
          </div>
        ))}
      </div>
      {now && !now.use && <Common amps pin={{ ...now, ...facts?.[now.name] }} onPick={(name) => {
        const next = me.asCommon(now.name, name, me.pinNames(d).filter((n) => n !== now.name));
        def((o) => me.changePin(o, index, open!, next), { [now.name]: next.name });
      }} onFacts={(patch) => setFacts(now.name, patch)} />}
      <div className="line tools">
        <select aria-label="有没有焊排针" value={r.kind} onChange={(e) => def((q) => me.changeRow(q, index, { kind: e.target.value as PinRow["kind"] }))}><option value="pad">只有孔</option><option value="header">已焊排针</option></select>
        <IconButton name="swap" label="名称顺序对调" onClick={() => def((q) => me.reversePins(q, index))} />
        <IconButton name="across" label="对边也放一排" onClick={() => def((q) => me.copyAcross(q, index))} />
        <IconButton name="trash" label="拿掉这一排" onClick={() => def((q) => me.removePart(q, { kind: "row", index }))} />
      </div>
    </fieldset>
  );
}
