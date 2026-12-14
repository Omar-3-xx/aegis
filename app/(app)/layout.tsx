import Link from "next/link";
import type { ReactNode } from "react";
import { APP_VERSION } from "@/lib/version";
import { can, ROLE_LABELS, type User } from "@/lib/users";
import { signOutAction } from "@/server/auth-actions";
import { requireUser } from "@/server/context";
import { NavLinks } from "@/ui/client";
import { ShieldMark, Scale } from "@/ui/ui";

/** Each person sees the screens their role opens. Every screen checks the role again on the server (AC-07). */
function linksFor(user: User) {
  const links = [
    { href: "/", label: "Home" },
    { href: "/documents", label: "Documents" },
    { href: "/training", label: "Training" },
  ];
  if (can(user, "manageUsers") || can(user, "readAudit")) links.push({ href: "/people", label: "People" });
  if (can(user, "readAudit")) links.push({ href: "/audit", label: "Audit trail" });
  if (can(user, "runOperations")) links.push({ href: "/staff-link", label: "Staff link" });
  if (can(user, "readCompliance")) links.push({ href: "/compliance", label: "Compliance" });
  if (can(user, "readCompliance") || can(user, "manageSettings")) links.push({ href: "/system", label: "System" });
  links.push({ href: "/backup", label: "Backup" }); // BR-06: everyone backs up; the server decides what the copy holds
  return links;
}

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
            <NavLinks links={linksFor(user)} />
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
