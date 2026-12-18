import Link from "next/link";
import type { ReactNode } from "react";
import { menuFor } from "@/lib/screens";
import { APP_VERSION } from "@/lib/version";
import { ROLE_LABELS } from "@/lib/users";
import { signOutAction } from "@/server/auth-actions";
import { requireUser } from "@/server/context";
import { NavLinks } from "@/ui/client";
import { ShieldMark, Scale } from "@/ui/ui";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const roles = user.roles.filter((r) => r !== "employee").map((r) => ROLE_LABELS[r]);
  return (
    <>
      <header className="bar">
        <div className="bar-in">
          <Link href="/" className="brand">
            <ShieldMark />
            <span>
              <span className="brand-name">AEGIS</span>
              <span className="brand-sub">Sato Quality Management System</span>
            </span>
          </Link>
          <div className="who">
            <span>
              <b>{user.name}</b>
              <br />
              <span className="roles">{roles.length ? roles.join(" · ") : user.job_title}</span>
            </span>
            <Link href="/account">Your password</Link>
            <form action={signOutAction}>
              <button className="link" type="submit">
                Sign out
              </button>
            </form>
          </div>
        </div>
        <div className="scale-wrap">
          <Scale />
        </div>
        <nav className="nav" aria-label="Main">
          <div className="nav-in">
            <NavLinks {...menuFor(user)} />
          </div>
        </nav>
      </header>
      <main className="main">{children}</main>
      <footer className="foot">
        <span>AEGIS {APP_VERSION}</span>
        <span>Times shown in Cairo time</span>
        <span>Paper period: the signed paper original is the official record</span>
      </footer>
    </>
  );
}
