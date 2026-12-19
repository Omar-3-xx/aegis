import Link from "next/link";
import { PageHead } from "@/ui/ui";

export type PaperChoice = { href: string; label: string; note?: string };

/**
 * GEN-06: a paper's address cut short (no year, no form) asks which paper is meant, with every paper that can be printed,
 * instead of the page that says the record is not here.
 */
export function ChoosePaper({ what, of, choices, back }: { what: string; of: string; choices: PaperChoice[]; back: { href: string; label: string } }) {
  return (
    <PageHead eyebrow={of} title={<>Which {what} <em>do you want to print?</em></>} lead={choices.length ? "The address did not say which one. Choose it here." : `There is no ${what} to print yet.`}>
      {choices.length ? (
        <ul className="choose-paper">
          {choices.map((c) => (
            <li key={c.href}>
              <Link href={c.href}>{c.label}</Link>
              {c.note ? <span className="small"> · {c.note}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="acts" style={{ marginTop: 14 }}>
        <Link className="btn ghost" href={back.href}>
          {back.label}
        </Link>
      </p>
    </PageHead>
  );
}
