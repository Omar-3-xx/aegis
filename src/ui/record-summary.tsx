import type { ReactNode } from "react";
import { asText, authorityNotice } from "@/lib/record-summary";
import { Copy } from "./client";
import { Lines } from "./quality-forms";
import { Facts } from "./ui";

const rows = (said: [string, string][]): [string, ReactNode][] => said.map(([label, words]) => [label, <Lines key={label}>{words}</Lines>]);

/** The notice to the Authority, ready from its first day. Regulatory Affairs reads it, sends it their own way and writes the reference here. */
export function FilledNotice({ line }: { line: Parameters<typeof authorityNotice>[0] }) {
  const said = authorityNotice(line);
  return (
    <div className="filled">
      <p className="eyebrow">The notice, filled from this record</p>
      <Facts items={rows(said)} />
      <Copy text={asText(said)} label="Copy it" />
      <p className="small muted">Read it, complete it and send it to the Authority as you do today. AEGIS sends nothing outside the company. Then write its reference below.</p>
    </div>
  );
}

/** What a Quality Approver reads before closing: put together from the record, never written for the occasion. */
export const Summary = ({ said }: { said: [string, string][] }) => (
  <div className="filled">
    <p className="eyebrow">In short</p>
    <Facts items={rows(said)} />
  </div>
);
