import { similarRecordsAction } from "@/server/claude-advice";
import { Section } from "./bar";
import { ClaudeCheck } from "./claude-advice";

/** GEN-09: the records that describe the same problem, for the owner and Quality while the record is open. */
export function SimilarRecords({ recordId }: { recordId: number }) {
  return (
    <Section title="Has It Happened Before?">
      <ClaudeCheck
        action={similarRecordsAction.bind(null, recordId)}
        label="Find records like this one"
        intro="Claude reads the deviations, complaints, non-conformance reports and CAPAs of the last two years that you can open, by their titles and descriptions (a complaint by its title and product only), never a person's name, and names those that describe the same problem in other words. Whether they are one problem is yours to decide."
        none="No record you can open describes the same problem."
      />
    </Section>
  );
}
