import { useRef } from "react";
import type { ModuleDef } from "../core/types.ts";
import { Icon, IconButton } from "./icons.tsx";

export const EXIT = "#外接线";

/** 模组窗口：拉文件进来，或点一下现有的 */
export function Modules({ list, onFiles, onAdd, onNew, onExit, onClose }: {
  list: ModuleDef[]; onFiles: (f: File[]) => void; onAdd: (name: string) => void; onNew: () => void; onExit: () => void; onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const drag = (name: string) => ({ draggable: true, onDragStart: (e: React.DragEvent) => e.dataTransfer.setData("text/plain", name) });
  return (
    <section className="drawer" aria-label="模组">
      <header><h2>模组</h2><IconButton name="close" label="关闭" onClick={onClose} /></header>
      <button type="button" className="drop" onClick={() => input.current!.click()}><Icon name="upload" />把模组文件拉到这里<small>STL，或以前填好的 .json</small></button>
      <input ref={input} type="file" hidden multiple accept=".stl,.json" onChange={(e) => { onFiles([...e.target.files!]); e.target.value = ""; }} />
      <div className="chips">
        {list.map((d) => <button type="button" key={d.name} title={d.about ?? d.name} {...drag(d.name)} onClick={() => onAdd(d.name)}>{d.name}</button>)}
        <button type="button" onClick={onNew}><Icon name="plus" />手动填</button>
      </div>
      <div className="chips"><button type="button" {...drag(EXIT)} onClick={onExit}><Icon name="plug" />外接线（电源、灯带…）</button></div>
    </section>
  );
}
