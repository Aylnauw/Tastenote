const PATHS = {
  select: "M5 3.5l13.5 6.8-6 1.7-1.8 6z",
  hand: "M8 13V6.5a1.5 1.5 0 013 0V11M11 11V4.8a1.5 1.5 0 013 0V11M14 11V6.3a1.5 1.5 0 013 0V14c0 3.9-2.6 6.5-6 6.5-2.4 0-3.9-1.1-5.3-3.3l-2-3.3a1.4 1.4 0 012.3-1.6L8 14",
  text: "M5 5h14M12 5v14M9 19h6",
  frame: "M8 3v18M16 3v18M3 8h18M3 16h18",
  memo: "M4 4h16v10l-6 6H4zM14 20v-6h6",
  pen: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  connector: "M3 18h6a3 3 0 003-3V9a3 3 0 013-3h5M17.5 3.5L20 6l-2.5 2.5",
  shape: "M4.5 4.5h15v15h-15z",
  emoji: "M12 3a9 9 0 100 18 9 9 0 000-18zM8.3 14.3c1 1.4 2.3 2.1 3.7 2.1s2.7-.7 3.7-2.1M9 9.3v1.2M15 9.3v1.2",
  close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  send: "M12 19V6M6.5 11.5L12 6l5.5 5.5",
  clock: "M12 3.5a8.5 8.5 0 110 17 8.5 8.5 0 010-17zM12 7.5V12l3 2",
  comment: "M4 5h16v11h-9.5L5 20v-4H4z",
  sidebar: "M3.5 5h17v14h-17zM9 5v14",
  sidebarR: "M3.5 5h17v14h-17zM15 5v14",
  back: "M14.5 5.5L8 12l6.5 6.5",
  fwd: "M9.5 5.5L16 12l-6.5 6.5",
  share: "M12 3.5v11M8 7.5l4-4 4 4M5 11v8.5h14V11",
  mcp: "M9 3.5v4M15 3.5v4M6.5 7.5h11v4a5.5 5.5 0 01-11 0zM12 17v3.5",
  plus: "M12 5v14M5 12h14",
  search: "M10.5 4a6.5 6.5 0 110 13 6.5 6.5 0 010-13zM15.5 15.5L20 20",
  check: "M5 12.5l4.5 4.5L19 7.5",
  chev: "M6.5 9.5L12 15l5.5-5.5",
  down: "M12 4v11M7 11l5 5 5-5M5 20h14",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  crop: "M7 3v14h14M3 7h14v14",
  graph: "M6 8.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM18 11.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM9 20.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM8.300 7l7.400 1.800M6.700 8.400l1.800 7.200M11 16.500l5-5.500",
  similar: "M4 4h10v10H4zM10 10h10v10H10z",
  full: "M13.500 4.500h6v6M19.500 4.500l-6.500 6.500M10.500 19.500h-6v-6M4.500 19.500l6.500-6.500",
  beside: "M3.5 5h17v14h-17zM12 5v14M15 9h2.500M15 12h2.500",
  idea: "M9.500 17.500h5M10.500 20.500h3M12 3.500a6 6 0 00-3.500 10.900c.6.5 1 1.200 1 2v1.100h5v-1.100c0-.8.4-1.500 1-2A6 6 0 0012 3.500z",
  lines: "M5 6h14M5 10h14M5 14h10M5 18h12",
  copy: "M9 9h10v11H9zM5 15V4h10",
  grab: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8.5 9h7v6h-7z",
  link: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1",
  inbox: "M3.5 13.5l2.5-8h12l2.5 8v5h-17zM3.5 13.5h5l1 2h5l1-2h5",
  pin: "M9 4h6l-1 6 3.5 3.5h-11L10 10 9 4zM12 13.5V20",
  trash: "M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7",
  claude: "M12 3.5v17M4.6 7.75l14.8 8.5M19.4 7.75L4.6 16.25",
  caretR: "M9.5 6.5L15 12l-5.5 5.5",
  video: "M3.5 5.5h17v13h-17zM10 9v6l5-3z",
  audio: "M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4",
  image: "M3.5 5.5h17v13h-17zM3.5 15.5l5-4.5 4 3.5 3-2.5 4.5 3.5M15.5 9.2h.01",
  file: "M6 3.5h8l4 4v13H6zM14 3.5v4h4",
  folder: "M3.5 6.5h6l2 2h9v10h-17z",
  lock: "M7 11h10v9H7zM9 11V8a3 3 0 016 0v3",
  reload: "M19 12a7 7 0 11-2.1-5M17 3.5v4h-4",
  out: "M13 5h6v6M19 5l-8 8M17 14v5H5V7h5",
  camera: "M4 8h4l1.5-2.5h5L16 8h4v11H4zM12 10.3a3.2 3.2 0 110 6.4 3.2 3.2 0 010-6.4z",
  screen: "M4 4.5h16v11.500H4zM9.500 19.500h5M12 16v3.500",
  board: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg className={`ic ${className}`.trim()} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
