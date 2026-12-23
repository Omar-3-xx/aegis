/**
 * DC-38: what the paper wears only on the writing page: the desk it lies on, the hints of an empty section, the handles of a
 * picture. Everything else is the paper's own rules (paper.ts and rich-paper.ts), read here as they are printed.
 */
export const look = (paper: string) => `${paper}
  [hidden] { display: none !important; }
  .room { min-width: 100%; width: max-content; padding: 14px; background: none; text-wrap: wrap; text-align: left; line-height: normal; }
  .sizer { position: relative; margin: 0 auto; }
  .scale { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
  .front > .page { margin: 0 0 8mm; background: #fff; cursor: default; }
  .front > .cover { background: #121518; }
  .paper { position: relative; }
  .sheets { position: absolute; inset: 0; }
  .sheets > .page { position: absolute; left: 0; margin: 0; background: #fff; }
  .text { position: absolute; left: 34mm; top: 33mm; }

  .wr { position: relative; min-height: 60mm; outline: none; font-feature-settings: "liga" 0; }
  .wr .s { user-select: none; cursor: default; scroll-margin-top: 26px; }
  .wr .auto { cursor: default; }
  .wr .ph::before { content: attr(data-ph); position: absolute; left: 0; font-style: italic; color: #787E84; pointer-events: none; }
  .wr .st.ph::before { content: attr(data-n); position: static; font-style: normal; color: #C23A1E; }
  .wr .st.ph::after { content: attr(data-ph); left: 10mm; top: 0; width: auto; height: auto; background: none; font-weight: 400; font-style: italic; color: #787E84; pointer-events: none; }
  .wr [data-key="appendices"] .st.ph::after { left: 24mm; }
  .room:not(.reading) :is(.wls, .bx, .bk) { cursor: pointer; }
  .wr :is(.wls, .bx).ProseMirror-selectednode { outline: 1.5px solid #C23A1E; outline-offset: 1.5px; }
  .wr .bk.ProseMirror-selectednode { background: #F7E4DF; border-bottom-color: #C23A1E; }
  .wr .ru.ProseMirror-selectednode { border-top-color: #C23A1E; }
  .room:not(.reading) .wr.form .wt.bare :is(td, th) { border: .5pt dashed #C3C8CD; }
  .wr .in > .pb::after { content: "New page"; position: absolute; right: 0; margin-top: -9px; padding: 0 0 0 6px; background: #fff; font: 400 11px/18px "Barlow Semi Condensed", "Arial Narrow", sans-serif; color: #61676D; }
  .wr .gap { user-select: none; pointer-events: none; }
  .wr div.gap, .wr span.gap { display: block; }
  .wr tr.gap > td { padding: 0; border: 0; }
  .wr tr.gap:not(.rep) + tr.rep > th { border-top: .7pt solid #15181B; }
  .room .wr.form .wt tr.gap:not(.rep) > td { padding: 0; border: 0; }
  .room .wr.form .wt tr.gap:not(.rep) + tr.rep > th { border-top: .5pt solid #61676D; }
  .room .wr.form .wt.bare tr.rep > th { border-top-color: transparent; }
  .wr .least col { width: auto !important; }
  .wr .least td, .wr .least th, .wr .least .pp { overflow-wrap: normal !important; }
  .wr .selectedCell { background: #F7E4DF; }
  .wr.colr, .wr.colr * { cursor: col-resize !important; }
  .wr .ref { color: #15181B; border-bottom: 1px dotted #61676D; }
  .wr .ref.gone { padding: 0 .6mm; background: #F7E4DF; border-bottom: 1px solid #C23A1E; color: #C23A1E; }
  .wr .ref.ProseMirror-selectednode { outline: 1px solid #C23A1E; }
  .wr .ProseMirror-selectednode .imb { outline: 2px solid #C23A1E; outline-offset: 1px; }
  .wr .pb.ProseMirror-selectednode { border-top: 2px solid #C23A1E; }
  .wr .nopic .imb { border: 1px dashed #C23A1E; }
  .wr .imh { position: absolute; right: -6px; bottom: -6px; width: 12px; height: 12px; background: #C23A1E; border: 2px solid #fff; cursor: nwse-resize; opacity: 0; touch-action: none; }
  .wr .im:hover .imh, .wr .ProseMirror-selectednode .imh { opacity: 1; }
  .wr .sec { position: relative; }
  .wr .addt { position: absolute; right: 0; top: .8mm; height: 6mm; padding: 0 8px; border: 1px solid #15181B; background: #fff; color: #15181B; font: 400 12px "Barlow Semi Condensed", "Arial Narrow", sans-serif; cursor: pointer; }
  .wr .addt:hover { background: #15181B; color: #fff; }
  .wr .addt:focus-visible { outline: 2px solid #C23A1E; outline-offset: 1px; }
  .reading .addt, .reading .imh { display: none; }

  .wr .cmt { background: rgba(194, 58, 30, .13); box-shadow: inset 0 -1.5px 0 #C23A1E; cursor: pointer; }
  .wr .cmt.on { background: rgba(194, 58, 30, .24); }
  .wr .cmt.all { background: none; box-shadow: none; outline: 1.5px solid #C23A1E; outline-offset: 2px; }
  .wr .near { outline: 1px dashed #15181B; outline-offset: 2px; }
  .wr.rv :is(p, .st, .im, .wls) { cursor: pointer; }
  .wr.rv :is(p, .st, .im, .wls):hover { background: rgba(21, 24, 27, .045); }
  .wr.rv .auto :is(p, .st, .im) { background: none; cursor: default; }

  .ProseMirror-hideselection *::selection { background: transparent; }
  .ProseMirror-hideselection { caret-color: transparent; }
  .ProseMirror-gapcursor { display: none; position: relative; pointer-events: none; }
  .ProseMirror-gapcursor::after { content: ""; position: absolute; display: block; top: -2px; width: 20px; border-top: 1px solid #15181B; }
  .ProseMirror-focused .ProseMirror-gapcursor { display: block; }
  img.ProseMirror-separator { display: inline !important; width: 0 !important; height: 0 !important; margin: 0; border: 0; }
`;
