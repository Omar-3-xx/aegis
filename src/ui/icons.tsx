/** Line icons drawn for AEGIS on a 16-unit grid: square ends, one weight, the colour of the text beside them. */
const PATHS = {
  folder: "M1.5 4.5V13h13V5.5H7.2L5.8 3.5H1.5z",
  page: "M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3",
  more: "M4 6l4 4 4-4",
  star: "M8 1.8l1.9 4 4.3.6-3.1 3 .8 4.4L8 11.7l-3.9 2.1.8-4.4-3.1-3 4.3-.6z",
  plus: "M8 2.5v11M2.5 8h11",
  refresh: "M13.5 8A5.5 5.5 0 1 1 11.6 3.8M11.6 1v3.2H8.4",
  cross: "M3 3l10 10M13 3L3 13",
  bin: "M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.7 9.5h6.6l.7-9.5",
  print: "M4.5 6V2h7v4M4.5 11.5h-3V6h13v5.5h-3M4.5 9.5h7V14h-7z",
  save: "M8 2v8M4.5 7L8 10.5 11.5 7M2.5 13.5h11",
  speech: "M1.5 2.5h13v8.5H7l-3.5 3V11h-2z",
  details: "M2.5 3.5h11M2.5 8h11M2.5 12.5h7",
  panel: "M1.5 2.5h13v11h-13zM6 2.5v11",
  search: "M7 2a5 5 0 1 0 0 10A5 5 0 0 0 7 2zM10.8 10.8l3.7 3.7",
  lock: "M3.5 7.5h9v6.5h-9zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5",
  link: "M6 10l4-4M4.5 7.5L3 9a2.8 2.8 0 0 0 4 4l1.5-1.5M11.5 8.5L13 7a2.8 2.8 0 0 0-4-4L7.5 4.5",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, solid = false }: { name: IconName; size?: number; solid?: boolean }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[name]} fill={solid ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="miter" />
    </svg>
  );
}
