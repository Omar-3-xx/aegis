import { redirect } from "next/navigation";
import { currentUser } from "@/server/context";
import { returnPath } from "@/server/sign-in-first";
import { OpenOnce } from "@/ui/client";
import { Gate } from "@/ui/gate";

export const metadata = { title: "Opening" };

/**
 * AC-06: after signing in again, the file, paper or download that was opened when the session had ended. The browser
 * opens it from here, once, so its opening is recorded once; a download leaves this page with a way on.
 */
export default async function Opening({ searchParams }: { searchParams: Promise<{ link?: string }> }) {
  const link = returnPath((await searchParams).link);
  if (!link) redirect("/");
  if (!(await currentUser())) redirect(`/sign-in?open=${encodeURIComponent(link)}`);
  return (
    <Gate>
      <p className="gate-word">AEGIS</p>
      <p className="gate-sub">Sato Quality Management System</p>
      <OpenOnce href={link} />
    </Gate>
  );
}
