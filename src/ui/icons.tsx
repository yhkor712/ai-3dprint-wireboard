const PATHS = {
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  rotate: "M20 11a8 8 0 1 0-2.3 6.7M20 5v6h-6",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  upload: "M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3M12 4v12M7 9l5-5 5 5",
  pencil: "M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13 7l4 4",
  cube: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5",
  check: "M5 12l5 5L20 7",
  across: "M8 7l-4 5 4 5M16 7l4 5-4 5M4 12h16",
  flip: "M12 3v18M8 7L3 17h5zM16 7l5 10h-5z",
  uneven: "M4 5v14M9 5v14M17 5v14M20 5v14",
  swap: "M7 4v16M7 4L4 7M7 4l3 3M17 20V4M17 20l3-3M17 20l-3-3",
  left: "M19 12H5M11 6l-6 6 6 6",
  right: "M5 12h14M13 6l6 6-6 6",
  top: "M12 19V5M6 11l6-6 6 6",
  bottom: "M12 5v14M6 13l6 6 6-6",
  plug: "M9 3v5M15 3v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v3",
  info: "M12 8h.01M11 12h1v5h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
};
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
export const IconButton = ({ name, label, onClick, on, disabled }: { name: IconName; label: string; onClick: () => void; on?: boolean; disabled?: boolean }) => (
  <button type="button" className={`plain ${on ? "on" : ""}`} aria-label={label} title={label} aria-pressed={on} disabled={disabled} onClick={onClick}><Icon name={name} /></button>
);
