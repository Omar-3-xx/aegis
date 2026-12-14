import type { ReactNode } from "react";
import { APP_VERSION } from "@/lib/version";
import { ShieldMark } from "./ui";

/** The dark ground of the identity's cover, for the screens before a person is signed in. */
export function Gate({ children }: { children: ReactNode }) {
  return (
    <div className="gate">
      <div className="bar-in">
        <span className="brand">
          <ShieldMark />
          <span>
            <span className="brand-name">AEGIS</span>
            <span className="brand-sub">Sato Quality Management System</span>
          </span>
        </span>
      </div>
      <main className="gate-card">{children}</main>
      <footer className="foot">
        <span>AEGIS {APP_VERSION}</span>
        <span>Independent. Traceable. Secure.</span>
      </footer>
    </div>
  );
}
