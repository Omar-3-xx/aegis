import { CAPA_PRIORITIES } from "@/lib/capa";
import type { ComplaintLine } from "@/lib/complaint";
import { capaWords } from "@/lib/complaint-path";
import { asText, makerLetter } from "@/lib/record-summary";
import type { Db } from "@/lib/store/db";
import type { User } from "@/lib/users";
import { Copy } from "./client";
import { Pick } from "./issue-forms";
import { Lines, options, people, Short } from "./quality-forms";
import { Alike, Answers } from "./small-path-parts";
import { Facts } from "./ui";

/** The parts of the short path of a complaint (CP-10). Server components: only the button that copies reaches the browser as a script. */

/** The letter to the manufacturer, filled from the complaint. AEGIS sends nothing outside the company. */
export function MakerLetter({ line }: { line: ComplaintLine }) {
  const said = makerLetter(line);
  return (
    <div className="filled">
      <p className="eyebrow">The letter to the manufacturer, filled from this complaint</p>
      <Facts items={said.map(([label, words]) => [label, <Lines key={label}>{words}</Lines>])} />
      <Copy text={asText(said)} label="Copy it" />
      <p className="small muted">Send it as you do today, with the photographs under Documents. Who complained and what was told of harm are left out; read the words that were reported before you send them. Then write when it was sent.</p>
    </div>
  );
}

/** The CAPA a justified complaint needs, asked for with the decision, so that nobody opens it from an empty form. */
export function CapaChoice({ store, user, r }: { store: Db; user: User; r: ComplaintLine }) {
  return (
    <div className={r.repeats.length ? undefined : "unless-no"}>
      <p className="note">{r.repeats.length ? <><b>It came back:</b> {r.repeats.join(", ")}. It needs a CAPA, whatever is decided here.</> : "A complaint that is justified needs a CAPA. One that is not justified, and did not come back, needs none: leave this empty."}</p>
      <Alike store={store} user={user} of={capaWords(r)} />
      <Answers
        name="capaHow" label="Its CAPA" optional
        list={[
          { value: "capa", name: "Open it now", means: "With the problem and the root cause of this complaint" },
          { value: "covered", name: "An open CAPA covers it", means: "Your reason above says why" },
          { value: "later", name: "Quality opens it afterwards" },
        ]}
      />
      <div className="if-capa row">
        <Pick name="capaOwner" label="Who owns the CAPA" value={null} options={people(store)} />
        <Pick name="capaPriority" label="Its priority" value={r.class?.class === "critical" ? "critical" : r.class?.class === "moderate" ? "major" : "minor"} options={options(CAPA_PRIORITIES)} />
      </div>
      <div className="if-covered"><Short name="capaNumber" label="The number of the open CAPA" hint="Such as CAPA-2027-001." max={20} /></div>
    </div>
  );
}
