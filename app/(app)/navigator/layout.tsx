import type { ReactNode } from "react";
import { todoFor } from "@/lib/todo";
import { db, requireUser } from "@/server/context";
import { langOf } from "@/server/lang";
import { modulesFor } from "@/server/modules";
import { Shell } from "@/ui/shell";
import "./navigator.css";

/** NV-01, GEN-06: a part of AEGIS and its own short menu, under the one bar. Every screen checks the role again (AC-07). */
export default async function NavigatorLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const store = db();
  return (
    <div className="nv">
      <Shell modules={modulesFor(store, user, todoFor(store, user), await langOf(user))}>{children}</Shell>
    </div>
  );
}
