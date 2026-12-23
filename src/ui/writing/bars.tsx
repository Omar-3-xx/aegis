"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { RichKind } from "@/lib/rich";
import type { Act, Editor, Seen } from "./editor";

/** DC-36: the tools of the writing page, as buttons with their words. Each bar is one stop of the Tab key; the arrows go from button to button inside it. */
const I = ({ d, children }: { d: string; children?: ReactNode }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
    <path d={d} />
    {children}
  </svg>
);
const ICON = {
  undo: <I d="M3 6h7a3.5 3.5 0 0 1 0 7H6M3 6l3-3M3 6l3 3" />,
  redo: <I d="M13 6H6a3.5 3.5 0 0 0 0 7h4M13 6l-3-3M13 6l-3 3" />,
  numbers: <I d="M7 4h7M7 8h7M7 12h7M2.2 3.2l1-.7v3M2 7.4h1.8L2 9.4h2M2 11h2v2.6H2M2.6 12.3H4" />,
  bullets: (
    <I d="M7 4h7M7 8h7M7 12h7">
      <path d="M2 3h2v2H2zM2 7h2v2H2zM2 11h2v2H2z" fill="currentColor" stroke="none" />
    </I>
  ),
  in: <I d="M2 3h12M7 6.5h7M7 9.5h7M2 13h12M2 6l2.5 2L2 10" />,
  out: <I d="M2 3h12M7 6.5h7M7 9.5h7M2 13h12M4.5 6L2 8l2.5 2" />,
  up: <I d="M8 13.5v-11M4 6.5l4-4 4 4" />,
  down: <I d="M8 2.5v11M4 9.5l4 4 4-4" />,
  left: <I d="M2 3h12M2 6.4h8M2 9.7h12M2 13h8" />,
  center: <I d="M2 3h12M4 6.4h8M2 9.7h12M4 13h8" />,
  right: <I d="M2 3h12M6 6.4h8M2 9.7h12M6 13h8" />,
  table: <I d="M2 3h12v10H2zM2 6.3h12M2 9.6h12M6 3v10M10 3v10" />,
  picture: (
    <I d="M2 3h12v10H2zM2 11l3.5-3.5 2.5 2.5 2-2 4 4">
      <circle cx="10.6" cy="5.8" r="1" />
    </I>
  ),
  note: <I d="M3 3v10M6 5h8M6 8h8M6 11h5" />,
  page: <I d="M4 1.5v4.5h8V1.5M4 14.5V10h8v4.5M1 8h2M5 8h2M9 8h2M13 8h2" />,
  box: <I d="M3 3h10v10H3z" />,
  space: <I d="M1.5 12.5h13M3 9.5l1.8-5.5h.9L7.5 9.5M3.6 7.8h3.3" />,
  lines: <I d="M2 4h12M2 8h12M2 12h12" />,
  rule: (
    <I d="M4 3.5h8M4 12.5h8">
      <path d="M1.5 8h13" strokeWidth="2.2" />
    </I>
  ),
  side: <I d="M1.5 4h13v8.5h-13zM4 7h8M4 9.5h5" />,
};

type ButtonProps = { title: string; on?: boolean; off?: boolean; act: () => void; children: ReactNode; opens?: boolean };
/** A button that leaves the cursor in the text: pressing it never takes the text's own selection away. */
const B = ({ title, on, off, act, children, opens }: ButtonProps) => (
  <button type="button" className="wp-b" title={title} aria-label={title.split(".")[0]} aria-pressed={opens ? undefined : on} aria-expanded={opens ? on : undefined} disabled={off} onMouseDown={(e) => e.preventDefault()} onClick={act}>
    {children}
  </button>
);

function Bar({ label, children, off, className = "" }: { label: string; children: ReactNode; off: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null), stop = useRef<HTMLButtonElement | null>(null);
  const all = () => Array.from(box.current?.querySelectorAll<HTMLButtonElement>(".wp-b") ?? []);
  const one = (to?: HTMLButtonElement) => {
    const open = all().filter((b) => !b.disabled), here = to ?? (stop.current && open.includes(stop.current) ? stop.current : open[0]);
    stop.current = here ?? null;
    for (const b of all()) b.tabIndex = b === here ? 0 : -1;
  };
  useEffect(() => {
    one();
  });
  const keys = (e: KeyboardEvent) => {
    const open = all().filter((b) => !b.disabled), i = open.indexOf(e.target as HTMLButtonElement);
    const to = ({ ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: open.length - 1 } as Record<string, number>)[e.key];
    if (to === undefined || i < 0) return;
    e.preventDefault();
    open[(to + open.length) % open.length].focus();
  };
  return (
    <div ref={box} className={`wp-bar ${className}`} role="toolbar" aria-label={label} inert={off} onKeyDown={keys} onFocus={(e) => (e.target as HTMLElement).classList.contains("wp-b") && one(e.target as HTMLElement as HTMLButtonElement)}>
      {children}
    </div>
  );
}

/** What opens under a button: it closes when anything else is pressed, and with Escape. */
function Pop({ close, children, label }: { close: () => void; children: ReactNode; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const press = (e: Event) => {
      if (!box.current?.parentElement?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", press);
    return () => document.removeEventListener("pointerdown", press);
  });
  return (
    <div ref={box} className="wp-pop" role="dialog" aria-label={label}>
      {children}
    </div>
  );
}

const COLS = 8;
function TableSize({ rows, choose }: { rows: number; choose: (rows: number, cols: number) => void }) {
  const [size, setSize] = useState([1, 1]), grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    grid.current?.querySelector("button")?.focus();
  }, []);
  const keys = (e: KeyboardEvent) => {
    const kids = Array.from(grid.current!.children) as HTMLElement[], by = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS } as Record<string, number>)[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    kids[kids.indexOf(e.target as HTMLElement) + by]?.focus();
  };
  const said = (r: number, c: number) => `${r} ${r === 1 ? "row" : "rows"}, ${c} ${c === 1 ? "column" : "columns"}`;
  return (
    <>
      <div className={rows > 9 ? "wp-cells many" : "wp-cells"} ref={grid} onKeyDown={keys}>
        {Array.from({ length: rows * COLS }, (_, i) => {
          const r = Math.floor(i / COLS) + 1, c = (i % COLS) + 1;
          return <button key={i} type="button" tabIndex={i ? -1 : 0} aria-label={said(r, c)} className={r <= size[0] && c <= size[1] ? "on" : undefined} onMouseEnter={() => setSize([r, c])} onFocus={() => setSize([r, c])} onClick={() => choose(r, c)} />;
        })}
      </div>
      <p>{said(size[0], size[1])}</p>
    </>
  );
}

/** DC-37: the number of a step is chosen from the steps there are, so it is always the number that step has. */
function StepList({ steps, choose }: { steps: { pos: number; label: string; text: string }[]; choose: (pos: number) => void }) {
  const [find, setFind] = useState("");
  const found = steps.filter((s) => `${s.label} ${s.text}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      <label>
        <span>Which step does this line name?</span>
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} autoFocus placeholder="A number or a word" onKeyDown={(e) => {
          if (e.key !== "Enter" || !found.length) return;
          e.preventDefault();
          choose(found[0].pos);
        }} />
      </label>
      {found.length ? (
        <ul>
          {found.slice(0, 200).map((s) => (
            <li key={s.pos}>
              <button type="button" onClick={() => choose(s.pos)}>
                <b>{s.label}</b> {s.text || "(no words yet)"}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{steps.length ? "No step has these words." : "There is no numbered step yet. “Heading” and “Numbers” make them."}</p>
      )}
    </>
  );
}

/** `kind` says how the headings are numbered, and gives a form the tools of what is left for the pen (DC-43). */
export function Bars({ kind, seen, editor, off, pickPicture }: { kind: RichKind; seen: Seen | null; editor: () => Editor | null; off: boolean; pickPicture: () => void }) {
  const [open, setOpen] = useState<"table" | "step" | null>(null);
  const s = seen, form = kind === "Form", act = (a: Act) => () => editor()?.do[a]();
  const shut = () => setOpen(null);
  const escape = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    shut();
    editor()?.focus();
  };
  return (
    <div onKeyDown={escape}>
      <Bar label="Writing tools" off={off} className="wp-main">
        <div className="wp-grp">
          <B title="Undo (Ctrl+Z)" off={!s?.undo} act={act("undo")}>{ICON.undo}</B>
          <B title="Redo (Ctrl+Y)" off={!s?.redo} act={act("redo")}>{ICON.redo}</B>
        </div>
        <div className="wp-grp">
          <B title="Heading. Makes this line a numbered heading (Ctrl+Alt+1)" on={!!s?.step} act={act("step")}>
            <b className="wp-n">{kind === "SOP" ? "7.1" : "01"}</b>
            <span>Heading</span>
          </B>
        </div>
        <div className="wp-grp">
          <B title="Bold (Ctrl+B)" on={!!s?.strong} act={act("bold")}><b>B</b></B>
          <B title="Italic (Ctrl+I)" on={!!s?.em} act={act("italic")}><i>I</i></B>
          <B title="Underline (Ctrl+U)" on={!!s?.underline} act={act("underline")}><u>U</u></B>
          <B title="Raised, as in m²" on={!!s?.sup} act={act("sup")}><em>x<sup>2</sup></em></B>
          <B title="Lowered, as in H₂O" on={!!s?.sub} act={act("sub")}><em>x<sub>2</sub></em></B>
        </div>
        <div className="wp-grp">
          <B title={kind === "SOP" ? "Numbers. AEGIS writes 7.1.1, 7.1.2 and keeps them right" : `Numbers. AEGIS writes ${form ? "1, 2, 3" : "1.1, 1.2"} and keeps them right`} on={!!s?.ol} act={act("numbers")}>{ICON.numbers}<span>Numbers</span></B>
          <B title="Bullets" on={!!s?.ul} act={act("bullets")}>{ICON.bullets}<span>Bullets</span></B>
          <B title="One level in (Tab)" off={!s?.inList} act={act("in")}>{ICON.in}</B>
          <B title="One level out (Shift+Tab)" off={!s?.inList} act={act("out")}>{ICON.out}</B>
        </div>
        <div className="wp-grp">
          <B title="Move up. A heading goes with everything under it (Alt+Shift+Up)" act={act("up")}>{ICON.up}</B>
          <B title="Move down. A heading goes with everything under it (Alt+Shift+Down)" act={act("down")}>{ICON.down}</B>
        </div>
        <div className="wp-grp">
          <B title="Align to the left" on={s?.align === "left"} act={act("left")}>{ICON.left}</B>
          <B title="Align to the centre" on={s?.align === "center"} act={act("center")}>{ICON.center}</B>
          <B title="Align to the right" on={s?.align === "right"} act={act("right")}>{ICON.right}</B>
        </div>
        {form ? (
          <div className="wp-grp wp-named">
            <B title="Box to tick" act={act("box")}>{ICON.box}<span>Box</span></B>
            <B title="Space to write in. It goes to the end of its line; words written after it make it short" act={act("space")}>{ICON.space}<span>Space</span></B>
            <B title="Lines to write on" act={act("lines")}>{ICON.lines}<span>Lines</span></B>
            <B title="Rule. A line across the page, between two parts" act={act("rule")}>{ICON.rule}</B>
            <B title="Sideways. The paper lies on its side, for a table with many columns" on={!!s?.wide} act={act("turn")}>{ICON.side}<span>Sideways</span></B>
          </div>
        ) : null}
        <div className="wp-grp">
          <span className={form ? "wp-under wp-named" : "wp-under"}>
            <B title="Table. Choose its rows and columns" opens on={open === "table"} act={() => setOpen(open === "table" ? null : "table")}>{ICON.table}<span>Table</span></B>
            {open === "table" ? (
              <Pop close={shut} label="The size of the table">
                <TableSize rows={form ? 18 : 7} choose={(r, c) => (shut(), editor()?.table(r, c))} />
              </Pop>
            ) : null}
          </span>
          <B title="Picture. You can also paste it, or drop it on the page" act={pickPicture}>{ICON.picture}<span>Picture</span></B>
          <B title="Note. It stands out, with a red line beside it" on={!!s?.note} act={act("note")}>{ICON.note}<span>Note</span></B>
          <span className="wp-under" hidden={form}>
            <B title="Step number. Names another step, and AEGIS keeps the number right" opens on={open === "step"} act={() => setOpen(open === "step" ? null : "step")}><b className="wp-n">see 7.2</b><span>Step number</span></B>
            {open === "step" ? (
              <Pop close={shut} label="The step to name">
                <StepList steps={editor()?.steps() ?? []} choose={(pos) => (shut(), editor()?.nameStep(pos))} />
              </Pop>
            ) : null}
          </span>
          <B title="New page (Ctrl+Enter)" act={act("page")}>{ICON.page}<span>New page</span></B>
        </div>
      </Bar>
      {s?.inTable && !off ? (
        <Bar label="Table tools" off={off} className="wp-second">
          <b className="wp-of">Table</b>
          <div className="wp-grp">
            <B title="Row above" act={act("rowAbove")}>Row above</B>
            <B title="Row below" act={act("rowBelow")}>Row below</B>
            <B title="Remove row" act={act("rowLess")}>Remove row</B>
          </div>
          <div className="wp-grp">
            <B title="Column left" act={act("columnLeft")}>Column left</B>
            <B title="Column right" act={act("columnRight")}>Column right</B>
            <B title="Remove column" act={act("columnLess")}>Remove column</B>
          </div>
          <div className="wp-grp">
            <B title="Merge cells. Press in one cell, drag to another, then merge them" off={!s.merge} act={act("merge")}>Merge cells</B>
            <B title="Split cell" off={!s.split} act={act("split")}>Split cell</B>
          </div>
          <div className="wp-grp">
            <B title="Heading row. The first row is the heading of the table; for more, choose them first" on={s.heading} act={act("heading")}>Heading row</B>
            <B title="Even widths" act={act("even")}>Even widths</B>
            <B title="Remove table" act={act("tableLess")}>Remove table</B>
          </div>
          {form ? (
            <div className="wp-grp">
              <B title="Taller rows, with more room to write" act={act("taller")}>Taller rows</B>
              <B title="Shorter rows" act={act("shorter")}>Shorter rows</B>
              <B title="Hide the lines. They are not printed, and stay dashed here" on={s.bare} act={act("bare")}>Hide the lines</B>
            </div>
          ) : null}
        </Bar>
      ) : s?.space && !off ? (
        <Bar label="Tools of the space to write in" off={off} className="wp-second">
          <b className="wp-of">Space to write in</b>
          <div className="wp-grp">
            <B title="Longer" act={act("spaceLonger")}>Longer</B>
            <B title="Shorter" act={act("spaceShorter")}>Shorter</B>
            <B title="To the end of the line" act={act("spaceToEnd")}>To the end of the line</B>
            <B title="Remove it" act={act("less")}>Remove it</B>
          </div>
        </Bar>
      ) : s?.lines && !off ? (
        <Bar label="Tools of the lines to write on" off={off} className="wp-second">
          <b className="wp-of">{s.lines === 1 ? "1 line" : `${s.lines} lines`} to write on</b>
          <div className="wp-grp">
            <B title="One more line" act={act("moreLines")}>One more</B>
            <B title="One line fewer" off={s.lines === 1} act={act("fewerLines")}>One fewer</B>
            <B title="Remove them" act={act("less")}>Remove them</B>
          </div>
        </Bar>
      ) : s?.picture && !off ? (
        <Bar label="Picture tools" off={off} className="wp-second">
          <b className="wp-of">Picture</b>
          <div className="wp-grp">
            <B title="Larger" act={act("larger")}>Larger</B>
            <B title="Smaller" act={act("smaller")}>Smaller</B>
            <B title="Remove picture" act={act("less")}>Remove picture</B>
          </div>
          <span className="wp-hint">Drag its corner to size it, or drag the picture to another line.</span>
        </Bar>
      ) : (
        <p className="wp-bar wp-second wp-hint">
          <span><kbd>Tab</kbd> one level in</span>
          <span><kbd>Shift+Tab</kbd> one level out</span>
          <span><kbd>Enter</kbd> twice ends a list</span>
          <span><kbd>Ctrl+Enter</kbd> new page</span>
          <span><kbd>Ctrl+S</kbd> save</span>
          <span><kbd>Alt+F10</kbd> the tools</span>
        </p>
      )}
    </div>
  );
}
