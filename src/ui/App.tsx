import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { derive } from "../core/derive.ts";
import * as edit from "../core/edit.ts";
import { loadManifold } from "../core/manifold-web.ts";
import { moduleProblem, newModule, safeName } from "../core/module-edit.ts";
import { painted } from "../core/drawing.ts";
import { buildOutput } from "../core/output.ts";
import { follow, ignore, type Outcome, solve } from "../core/solve.ts";
import type { ModuleDef, Project, Vec } from "../core/types.ts";
import * as disk from "../storage/folder.ts";
import { Board, dash } from "./Board.tsx";
import { Card, type Picked } from "./Cards.tsx";
import { useHistory } from "./history.ts";
import { Icon, IconButton } from "./icons.tsx";
import { type Picture, readStl } from "./model.ts";
import { EXIT, Modules } from "./Modules.tsx";
import { Preview3D } from "./Preview3D.tsx";

/** 随工具附带、已经填好脚位的模组 */
const BUILTIN = Object.values(import.meta.glob<ModuleDef>("../../模组/*/模组.json", { eager: true, import: "default" }));
type Opened = { dir: disk.Dir; project: Project; saved?: disk.Saved; modules: ModuleDef[]; say?: string };

async function open(dir: disk.Dir): Promise<Opened> {
  const saved = await disk.readProject(dir);
  if (!saved && (await disk.holdsProjects(dir))) throw new Error(`「${dir.name}」里面放了别的项目，请选其中一个，或新建一个文件夹`);
  const { modules, broken } = await disk.readModules(dir);
  const project = saved ? { ...disk.parseProject(saved.text), name: dir.name } : edit.newProject(dir.name);
  await disk.remember(dir);
  return { dir, project, saved, modules, ...(broken.length && { say: `读不懂 模组/${broken.join("、")}，先跳过` }) };
}

export function App() {
  const [opened, setOpened] = useState<Opened>();
  const [last, setLast] = useState<disk.Dir>();
  const [error, setError] = useState("");
  useEffect(() => { void disk.last().then(setLast); }, []);
  useEffect(() => { document.title = opened ? `${opened.dir.name} — 走线板` : "走线板"; }, [opened]);

  const start = async (get: () => Promise<disk.Dir>) => {
    setError("");
    try {
      const dir = await get();
      const ask = { mode: "readwrite" } as const;
      if ((await dir.requestPermission?.(ask)) === "denied") throw new Error("没有允许读写这个文件夹");
      setOpened(await open(dir));
    } catch (e) {
      if ((e as DOMException).name === "NotFoundError") setError("找不到这个文件夹，可能移走了，请重新选");
      else if ((e as DOMException).name !== "AbortError") setError((e as Error).message);
    }
  };
  if (opened) return <Editor key={opened.dir.name} opened={opened} onClose={() => { setLast(opened.dir); setOpened(undefined); }} />;
  return (
    <main className="start">
      <Icon name="folder" />
      {"showDirectoryPicker" in window ? <>
        <button type="button" className="main" onClick={() => start(() => window.showDirectoryPicker!({ mode: "readwrite" }))}>选择文件夹</button>
        {last && <button type="button" className="quiet" onClick={() => start(async () => last)}>上次：{last.name}</button>}
      </> : <p>请用 Chrome 或 Edge 打开</p>}
      <p className="wrong" role="alert">{error}</p>
    </main>
  );
}


function Editor({ opened, onClose }: { opened: Opened; onClose: () => void }) {
  const { dir } = opened;
  const history = useHistory(opened.project);
  const p = history.project;
  const [mode, setMode] = useState<"edit" | "result">("edit");
  const [picked, pick] = useState<Picked>();
  const [drawer, setDrawer] = useState(!opened.project.place.length);
  const [library, setLibrary] = useState(opened.modules);
  const [pictures, setPictures] = useState<Record<string, Picture>>({});
  const [result, setResult] = useState<Outcome>();
  const [progress, setProgress] = useState<number>();
  const [layer, setLayer] = useState<number | "3d">(0);
  const [notes, setNotes] = useState(false);
  const [sheet, setSheet] = useState<string>();
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | undefined>(opened.say ? { text: opened.say, bad: true } : undefined);
  const job = useRef(0);
  const disked = useRef<disk.Saved>(opened.saved ?? { text: "", stamp: 0 });
  const saving = useRef(Promise.resolve());

  const say = useCallback((text: string, bad = false) => setToast({ text, bad }), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(undefined), toast.bad ? 7000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // ---- 修改 ----
  const change = (f: (p: Project) => Project): boolean => {
    try {
      history.apply(f(history.current()));
      return true;
    } catch (e) {
      if (!(e instanceof edit.EditError)) console.error(e);
      say((e as Error).message, true);
      return false;
    }
  };
  const connect = (a: string, b: string) => {
    if (edit.netOf(history.current(), a)?.pins.includes(b)) return say(`${a.replace(".", " ")} 和 ${b.replace(".", " ")} 已经接通了`);
    const short = edit.shortCircuit(history.current(), a, b);
    if (short) return say(`没有接：${short[0]} 是电源，${short[1]} 是地。写错的话，点模组，按脚位旁的圆点改`, true);
    change((q) => edit.connect(q, a, b));
  };

  // ---- 走线 ----
  const run = async (input = history.current()) => {
    const id = ++job.current;
    setMode("result"); setLayer(0); setNotes(false); pick(undefined); setDrawer(false); setResult(undefined); setSheet(undefined); setProgress(0);
    try {
      const work = solve(input);
      for (;;) {
        const until = performance.now() + 30;
        let step = work.next();
        while (!step.done && performance.now() < until) step = work.next();
        if (step.done) {
          if (id !== job.current) return;
          history.apply(JSON.stringify(step.value.project) === JSON.stringify(input) ? input : step.value.project);
          setResult(step.value);
          for (const def of Object.values(input.modules)) if (JSON.stringify(library.find((q) => q.name === def.name)) !== JSON.stringify(def)) await disk.saveModule(dir, def);
          setLibrary((old) => [...old.filter((q) => !input.modules[q.name]), ...Object.values(input.modules)]);
          return;
        }
        setProgress(step.value);
        await new Promise((ok) => setTimeout(ok));
        if (id !== job.current) return;
      }
    } catch (e) {
      console.error(e);
      if (id === job.current) { setMode("edit"); say(`走线时出错：${(e as Error).message}`, true); }
    } finally {
      if (id === job.current) setProgress(undefined);
    }
  };
  const back = () => { job.current++; setProgress(undefined); setMode("edit"); setNotes(false); };
  /** 对话里的 AI 改了文件，或刚打开已经走好线的项目 */
  const show = (q: Project) => { if (q.routes.length || q.advice) void run(q); else back(); };
  useEffect(() => { show(opened.project); }, []);

  // ---- 自动存档；别处改了就换成新的，旧的还能复原 ----
  const takeOutside = async () => {
    const now = await disk.readProject(dir);
    if (!now || now.stamp === disked.current.stamp) return false;
    const same = now.text === disked.current.text;
    if (same) { disked.current = now; return false; }
    const next = { ...disk.parseProject(now.text), name: dir.name };
    disked.current = now;
    history.apply(next);
    say("对话里改过，已经更新");
    show(next);
    return true;
  };
  const save = () => {
    saving.current = saving.current.then(async () => {
      const now = history.current();
      const text = disk.toText(now);
      if (history.dragging() || text === disked.current.text || (!disked.current.stamp && now === opened.project)) return;
      if (disked.current.stamp && (await takeOutside())) return;
      disked.current = { text, stamp: await disk.saveProject(dir, text) };
    }).catch((e: Error) => say(`没有存到：${e.message}`, true));
    return saving.current;
  };
  useEffect(() => { const t = setTimeout(save, 300); return () => clearTimeout(t); }, [p]);
  useEffect(() => {
    const t = setInterval(() => {
      if (history.dragging() || !disked.current.stamp) return;
      // 写到一半读不懂时，下一次再读
      saving.current = saving.current.then(async () => { if (disk.toText(history.current()) === disked.current.text) await takeOutside(); }).catch(() => undefined);
    }, 1500);
    return () => clearInterval(t);
  }, []);

  // ---- 模组 ----
  const add = (def: ModuleDef, at?: Vec) => {
    let id = "";
    if (change((q) => { const [next, made] = edit.addModule(q, def, at); id = made; return next; })) pick({ kind: "module", id });
  };
  const addExit = (at?: Vec) => { let id = ""; if (change((q) => { const [next, made] = edit.addExit(q, at); id = made; return next; })) pick({ kind: "exit", id }); };
  const list = useMemo(() => {
    const all = new Map([...BUILTIN, ...library, ...Object.values(p.modules)].map((d) => [d.name, d]));
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name, "zh"));
  }, [library, p.modules]);
  const fresh = (name: string) => edit.unique(name.trim().replace(/[.#:\s]+/g, "-") || "模组", list.map((d) => d.name));

  const take = async (files: File[], at?: Vec) => {
    for (const f of files) try {
      if (/\.stl$/i.test(f.name)) {
        const { size, picture } = await readStl(f);
        const name = fresh(f.name.replace(/\.stl$/i, ""));
        const file = `${safeName(name)}.stl`;
        await disk.saveModel(dir, file, f);
        setPictures((o) => ({ ...o, [name]: picture }));
        add({ ...newModule(name), size, stl: { file } }, at);
        say(`${name} 的长宽是从 STL 读的，请加上脚位`);
      } else if (/\.json$/i.test(f.name)) {
        const v = JSON.parse(await f.text()) as ModuleDef | Project;
        const defs = "modules" in v && v.modules ? Object.values(v.modules) : [v as ModuleDef];
        const wrong = defs.map(moduleProblem).find(Boolean);
        if (wrong) throw new Error(wrong);
        // 板上正在用的同名模组以板上的为准，不盖掉
        for (const d of defs) if (!history.current().modules[d.name]) await disk.saveModule(dir, d);
        setLibrary((old) => [...old.filter((q) => !defs.some((d) => d.name === q.name)), ...defs]);
        if (defs.length === 1) add(defs[0], at); else say(`加了 ${defs.length} 个模组`);
      } else throw new Error("只能放 STL 或填好的 .json");
    } catch (e) {
      say(`${f.name}：${e instanceof SyntaxError ? "读不懂" : (e as Error).message}`, true);
    }
  };
  const loadPicture = async (def: ModuleDef) => {
    const file = def.stl && (await disk.readModel(dir, def.stl.file));
    if (!file) return;
    const { picture } = await readStl(file, def.stl!.flip);
    setPictures((o) => ({ ...o, [def.name]: picture }));
  };
  const wanted = Object.values(p.modules).filter((d) => d.stl).map((d) => `${d.name}|${d.stl!.file}|${d.stl!.flip ?? ""}`).join("\n");
  useEffect(() => { for (const d of Object.values(history.current().modules)) if (d.stl) loadPicture(d).catch(() => undefined); }, [wanted]);

  // ---- 出图 ----
  const output = async () => {
    if (result?.problems.length) return say("先处理圈出来的地方，才能出 STL", true);
    setProgress(1);
    try {
      const { files } = buildOutput(await loadManifold(), history.current());
      await save();
      await disk.saveOutput(dir, files);
      setSheet(URL.createObjectURL(new Blob([files.find((f) => f.name.endsWith(".html"))!.data], { type: "text/html" })));
      say(`已经存进「${dir.name}」：${files.map((f) => f.name).join("、")}`);
    } catch (e) {
      console.error(e);
      say(`没有出图：${(e as Error).message}`, true);
    } finally {
      setProgress(undefined);
    }
  };

  // ---- 键盘 ----
  const undo = () => { if (mode === "result") back(); history.undo(); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as Element).matches?.("input, select, textarea")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) history.redo(); else undo(); }
      if ((e.key === "Delete" || e.key === "Backspace") && picked && mode === "edit") {
        const q = picked;
        if (q.kind === "board") return;
        if (change((o) => (q.kind === "net" ? edit.removeNet(o, q.id) : q.kind === "screw" || q.kind === "locator" ? edit.removeHole(o, q.kind, +q.id) : edit.remove(o, q.id)))) pick(undefined);
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  const shown = useMemo(() => painted(derive(p)), [p]);
  const done = mode === "result" && result && !progress;
  const problem = result?.problems[0];
  const accept = (next: Project) => { history.apply(next); void run(next); };
  const tip = !done ? undefined : p.advice ? {
    at: undefined, content: <><b>建议</b><p>{p.advice.text}</p><div><button type="button" className="main" onClick={() => accept(follow(p))}>接受</button><button type="button" onClick={() => accept(ignore(p))}>不用</button></div></>,
  } : problem && {
    at: problem.at, content: <><b>{problem.text}</b>{problem.fix && <p>建议：{problem.fix.text}</p>}
      <div>{problem.fix && <button type="button" className="main" onClick={() => accept(problem.fix!.project)}>接受</button>}<button type="button" onClick={back}>自己改</button></div>
      {result!.problems.length > 1 && <small>还有 {result!.problems.length - 1} 个地方</small>}</>,
  };

  return (
    <div className="app" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (mode === "edit" && e.dataTransfer.files.length) void take([...e.dataTransfer.files]); }}>
      <header className="bar">
        <button type="button" className="plain title" title="换一个文件夹" onClick={async () => { await save(); onClose(); }}><Icon name="folder" />{dir.name}</button>
        {mode === "edit" ? <>
          <button type="button" onClick={() => pick({ kind: "board" })}>{p.size[0]} × {p.size[1]} mm</button>
          <span className="gap" />
          <IconButton name="undo" label="复原" disabled={!history.canUndo} onClick={undo} />
          <IconButton name="redo" label="重做" disabled={!history.canRedo} onClick={history.redo} />
          <button type="button" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><Icon name="plus" />模组</button>
          <button type="button" className="main" onClick={() => run()}>填好了</button>
        </> : <>
          {done && !result.problems.length && <span className="good"><Icon name="check" />走线完成</span>}
          {progress !== undefined && <span role="status">{result ? "正在出 STL…" : "正在走线…"}</span>}
          <span className="gap" />
          <button type="button" onClick={back}><Icon name="pencil" />修改</button>
          <button type="button" className="main" disabled={!done} onClick={output}>出 STL</button>
        </>}
      </header>
      <div className="stage">
        {mode === "result" && layer === "3d" ? <Preview3D project={shown} /> : (
          <Board
            project={shown} editing={mode === "edit"} layer={mode === "edit" || layer === "3d" ? 0 : layer} picked={picked} pictures={pictures} problems={done ? result.problems : []} tip={tip}
            onPick={pick} onConnect={connect}
            onDrag={(t, to) => {
              const base = history.dragBase();
              try {
                history.preview(t.kind === "module" ? edit.moveModule(base, t.id, to) : t.kind === "exit" ? edit.moveExit(base, t.id, to) : edit.moveHole(base, t.kind, +t.id, to));
              } catch (e) { say((e as Error).message, true); }
            }}
            onDragEnd={history.commit}
            onDrop={(name, files, at) => { if (mode !== "edit") return; if (files.length) void take(files, at); else if (name === EXIT) addExit(at); else { const d = list.find((q) => q.name === name); if (d) add(d, at); } }}
          />
        )}
        {mode === "edit" && picked && <Card project={p} picked={picked} change={change} pick={pick} onFlip={(d) => change((q) => edit.changeDef(q, d.name, { ...d, stl: { ...d.stl!, flip: !d.stl!.flip } }))} />}
        {mode === "edit" && drawer && <Modules list={list} onFiles={(f) => void take(f)} onAdd={(n) => add(list.find((q) => q.name === n)!)} onNew={() => add(newModule(fresh("模组")))} onExit={() => addExit()} onClose={() => setDrawer(false)} />}
        {notes && done && <section className="drawer" aria-label="装配前注意"><header><h2>装配前注意</h2><IconButton name="close" label="关闭" onClick={() => setNotes(false)} /></header><ul>{[...(p.todo ?? []), ...result.notes].map((t) => <li key={t}>{t}</li>)}</ul></section>}
      </div>
      {mode === "result" && <footer className="bar">
        <div className="tabs" role="group" aria-label="看哪一层">
          {[0, ...Array.from({ length: p.layers }, (_, i) => i + 1)].map((n) => <button type="button" key={n} aria-pressed={layer === n} onClick={() => setLayer(n)}>{n > 0 && p.layers > 1 && <svg className="swatch" viewBox="0 0 24 10" aria-hidden="true"><line x1="4" y1="5" x2="20" y2="5" />{dash(n) && <line x1="4" y1="5" x2="20" y2="5" strokeDasharray={dash(n)!.split(" ").map((v) => +v * 2.6).join(" ")} strokeLinecap="round" />}</svg>}{n ? `第 ${n} 层` : "全部"}</button>)}
          <button type="button" aria-pressed={layer === "3d"} onClick={() => setLayer("3d")}><Icon name="cube" />3D</button>
        </div>
        {sheet && <a href={sheet} target="_blank" rel="noreferrer">打开装配单</a>}
        {done && !!((p.todo?.length ?? 0) + result.notes.length) && <button type="button" className="plain" onClick={() => setNotes(!notes)}><Icon name="info" />注意 {(p.todo?.length ?? 0) + result.notes.length}</button>}
      </footer>}
      <div className={`toast ${toast ? "show" : ""} ${toast?.bad ? "bad" : ""}`} role="status">{toast?.text}</div>
    </div>
  );
}
