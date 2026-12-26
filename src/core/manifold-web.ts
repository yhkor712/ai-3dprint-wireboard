import Module, { type ManifoldToplevel } from "manifold-3d";
import wasmUrl from "manifold-3d/manifold.wasm?url";

let ready: Promise<ManifoldToplevel> | undefined;
/** 网页版载入：wasm 直接内嵌，双击打开也能用。 */
export const loadManifold = () =>
  (ready ??= Module({ locateFile: () => wasmUrl }).then((m) => (m.setup(), m)));
