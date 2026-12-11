const icons = {
  pen: "M12 19 19 12 22 15 15 22 12 19Z M18 13 16.5 5.5 2 2l3.5 14.5L13 18l5-5Z M2 2l7.59 7.59",
  highlighter:
    "m9 11-6 6v3h9l3-3 M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4",
  eraser:
    "m7 21-4.3-4.3a2 2 0 0 1 0-2.8l9.6-9.6a2 2 0 0 1 2.8 0l5.6 5.6a2 2 0 0 1 0 2.8L13 21H7Z M22 21H7 m0-11 7 7",
  shapes: "M3 3h8v8H3z M16 8l4-5 3 5z M20 14a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
  keyboard: "M3 6h18v13H3z M6 10h1 m3 0h1 m3 0h1 m3 0h1 M7 15h10",
  undo: "M9 4 4 9l5 5 M5 9h9a6 6 0 0 1 0 12",
  redo: "m15 4 5 5-5 5 M19 9h-9a6 6 0 0 0 0 12",
  back: "m14 5-7 7 7 7",
  chevronUp: "m6 15 6-6 6 6",
  rotate: "M18 7a8 8 0 1 0 2 8 M19 2v6h-6",
  export: "M4 14v6h16v-6 M12 15V3 m-4 4 4-4 4 4",
  pulse: "M2 12h5l3-8 4 16 3-8h5",
  pages: "M3 4h18v16H3z M9 4v16",
  inspector: "M3 4h18v16H3z M15 4v16",
  plus: "M12 5v14 M5 12h14",
  trash: "M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3",
  hand: "M8 13V5a1.5 1.5 0 0 1 3 0v7-9a1.5 1.5 0 0 1 3 0v9-7a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a8 8 0 0 1-13 6l-5-6a1.5 1.5 0 0 1 2-2l4 3",
} as const;

export function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
