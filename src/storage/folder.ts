import { moduleProblem, safeName } from "../core/module-edit.ts";
import { isStale, type OutputFile } from "../core/output.ts";
import type { ModuleDef, Project } from "../core/types.ts";

// 一个文件夹就是一个项目：
//   项目.json   板子、接法和走线
//   模组/       填过的模组（.json）和对照用的 STL
//   其他        输出的 STL 和装配单

export type Dir = FileSystemDirectoryHandle;
type Data = Uint8Array<ArrayBuffer> | string | File;
const FILE = "项目.json";
const MODULES = "模组";
export const toText = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
const isMissing = (e: unknown) => (e as DOMException).name === "NotFoundError";

async function read(dir: Dir, name: string): Promise<File | undefined> {
  try {
    return await (await dir.getFileHandle(name)).getFile();
  } catch (e) {
    if (isMissing(e)) return undefined;
    throw e;
  }
}
async function write(dir: Dir, name: string, data: Data) {
  const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await out.write(data);
  await out.close();
}
const child = async (dir: Dir, name: string) => {
  try { return await dir.getDirectoryHandle(name); } catch (e) { if (isMissing(e) || (e as DOMException).name === "TypeMismatchError") return undefined; throw e; }
};

export function parseProject(text: string): Project {
  let p: Project;
  try {
    p = JSON.parse(text);
  } catch {
    throw new Error(`${FILE} 读不懂，可能写到一半`);
  }
  if (p?.schema !== 1 || !Array.isArray(p.place) || !Array.isArray(p.routes) || !Array.isArray(p.exits) || !p.modules) throw new Error(`${FILE} 不是走线板的项目`);
  return p;
}
export type Saved = { text: string; stamp: number };
export async function readProject(dir: Dir): Promise<Saved | undefined> {
  const file = await read(dir, FILE);
  return file && { text: await file.text(), stamp: file.lastModified };
}
export const stampOf = async (dir: Dir) => (await read(dir, FILE))?.lastModified;
export async function saveProject(dir: Dir, text: string): Promise<number> {
  await write(dir, FILE, text);
  return (await stampOf(dir))!;
}
/** 选到放很多项目的上一层时，不要在那里开新项目 */
export async function holdsProjects(dir: Dir): Promise<boolean> {
  if (await child(dir, "项目")) return true;
  for await (const e of dir.values()) if (e.kind === "directory" && e.name !== MODULES && (await read(e as Dir, FILE))) return true;
  return false;
}

/** 填过的模组；读不懂的跳过，名称放在 broken */
export async function readModules(dir: Dir): Promise<{ modules: ModuleDef[]; broken: string[] }> {
  const modules: ModuleDef[] = [];
  const broken: string[] = [];
  const base = await child(dir, MODULES);
  if (base) for await (const e of base.values()) {
    if (e.kind !== "file" || !/\.json$/i.test(e.name)) continue;
    try {
      const def = JSON.parse(await (await (e as FileSystemFileHandle).getFile()).text()) as ModuleDef;
      if (moduleProblem(def)) broken.push(e.name); else modules.push(def);
    } catch {
      broken.push(e.name);
    }
  }
  return { modules, broken };
}
export const saveModule = async (dir: Dir, def: ModuleDef) => write(await dir.getDirectoryHandle(MODULES, { create: true }), `${safeName(def.name)}.json`, toText(def));
export const saveModel = async (dir: Dir, name: string, file: File) => write(await dir.getDirectoryHandle(MODULES, { create: true }), name, file);
export const readModel = async (dir: Dir, name: string) => { const base = await child(dir, MODULES); return base && read(base, name); };

export async function saveOutput(dir: Dir, files: OutputFile[]) {
  for (const f of files) await write(dir, f.name, f.data);
  const old: string[] = [];
  for await (const e of dir.values()) if (e.kind === "file" && isStale(e.name, files)) old.push(e.name);
  for (const name of old) await dir.removeEntry(name);
}

// ---- 记住上次的文件夹 ----

function store<T>(mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((ok, fail) => {
    const open = indexedDB.open("wireboard", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const request = job(open.result.transaction("kv", mode).objectStore("kv"));
      request.onsuccess = () => ok(request.result);
      request.onerror = () => fail(request.error);
    };
  });
}
/** 记不住不影响使用，所以失败时忽略 */
export const remember = (dir: Dir) => store("readwrite", (s) => s.put(dir, "folder")).catch(() => undefined);
export const last = () => store<Dir | undefined>("readonly", (s) => s.get("folder")).catch(() => undefined);
