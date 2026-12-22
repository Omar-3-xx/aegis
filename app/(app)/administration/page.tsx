import Link from "next/link";
import { notFound } from "next/navigation";
import { administrationOf, hasAdministration } from "@/lib/screens";
import { requireUser } from "@/server/context";
import { PageHead, Section } from "@/ui/ui";

export const metadata = { title: "Administration" };

/** GEN-16: where the system is run. What waits to be done is on Home; this is where to look or to change something. */
export default async function Administration() {
  const user = await requireUser();
  if (!hasAdministration(user)) notFound();
  return (
    <>
      <PageHead
        eyebrow="Administration"
        title={
          <>
            Run the <em>system.</em>
          </>
        }
        lead="What needs you is already on your Home."
      />
      {administrationOf(user).map((g) => (
        <Section key={g.title} title={g.title}>
          <nav className="starts" aria-label={g.title} style={{ marginTop: 0 }}>
            {g.doors.map((d) => (
              <Link key={d.href} href={d.href}>
                <b>{d.label}</b>
                <span>{d.about}</span>
              </Link>
            ))}
          </nav>
        </Section>
      ))}
    </>
  );
}
