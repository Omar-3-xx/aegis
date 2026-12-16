import Link from "next/link";
import { PageHead } from "@/ui/ui";

/** The same words whether a record does not exist or is not this person's to see. */
export default function NotFound() {
  return (
    <PageHead
      eyebrow="Not found"
      title={
        <>
          This is not here, <em>or not yours to see.</em>
        </>
      }
      lead="Check the address. If somebody sent it to you, ask them to involve you in the record."
    >
      <p className="acts" style={{ marginTop: 14 }}>
        <Link className="btn ghost" href="/">
          Back to Home
        </Link>
      </p>
    </PageHead>
  );
}
