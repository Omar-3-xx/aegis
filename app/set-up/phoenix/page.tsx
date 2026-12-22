import Link from "next/link";
import { fromPhoenixAction } from "@/server/auth-actions";
import { FromPhoenix } from "@/ui/from-phoenix";
import { Gate } from "@/ui/gate";

export const metadata = { title: "From Phoenix", referrer: "no-referrer" as const };

/** AC-17: where Phoenix sends a person who confirmed who they are there and chooses their AEGIS password. */
export default function ComesFromPhoenix() {
  return (
    <Gate>
      <p className="gate-word">AEGIS</p>
      <p className="gate-sub">Sato Quality Management System</p>
      <FromPhoenix enter={fromPhoenixAction} />
      <p className="small">
        <Link href="/sign-in">Sign in</Link>
      </p>
    </Gate>
  );
}
