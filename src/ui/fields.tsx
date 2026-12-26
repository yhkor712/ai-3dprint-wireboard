import { useEffect, useState } from "react";

/** 离开输入框或按 Enter 才生效；不接受时还原 */
export function Text({ label, value, onChange, className = "" }: { label: string; value: string; onChange: (v: string) => boolean; className?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value && !onChange(draft)) setDraft(value); };
  return <input className={className} aria-label={label} title={label} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setDraft(value); e.stopPropagation(); } }} />;
}
export function Num({ label, value, empty, hint, onChange }: { label: string; value: number | undefined; empty?: boolean; hint?: string; onChange: (v: number | undefined) => boolean }) {
  const shown = value === undefined ? "" : String(Math.round(value * 100) / 100);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    if (draft === shown) return;
    const v = draft.trim() === "" ? undefined : Number(draft);
    if ((v === undefined && !empty) || (v !== undefined && !Number.isFinite(v)) || !onChange(v)) setDraft(shown);
  };
  return <input className="num" inputMode="decimal" aria-label={label} title={label} placeholder={hint} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}
