import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { currentBroadcasts } from "@/lib/broadcasts";
import { canGiveFeedback } from "@/lib/feedback";
import { favourites, navigatorTree, quickLinks, recentlyViewed, visibleDocuments } from "@/lib/navigator";
import { todoFor, waitingCount } from "@/lib/todo";
import { can, ROLE_LABELS } from "@/lib/users";
import { APP_VERSION } from "@/lib/version";
import { signOutAction } from "@/server/auth-actions";
import { db, requireUser } from "@/server/context";
import { modulesFor } from "@/server/modules";
import { Shell, Sidebar } from "@/ui/shell";
import { Scale, ShieldMark } from "@/ui/ui";

/**
 * NV-01: the Document Navigator is the frame of every screen: the masthead, the strip, the sidebar, the module's own
 * menu and the screen. Each person sees what their role opens; every screen checks the role again (AC-07).
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const store = db();
  const docs = visibleDocuments(store, user);
  const tree = navigatorTree(store, user, docs);
  const todo = todoFor(store, user);
  const modules = modulesFor(store, user, todo);
  const roles = user.roles.filter((r) => r !== "employee").map((r) => ROLE_LABELS[r]);
  const sideOpen = (await cookies()).get("aegis_side")?.value !== "0";
  return (
    <>
      <header className="mast">
        <Link href="/navigator" className="mast-title">
          Document Navigator
        </Link>
        <Link href="/" className="mast-mark" aria-label="AEGIS, Sato Quality Management System">
          <ShieldMark />
          <span>AEGIS</span>
        </Link>
        <p className="mast-who">
          <b>{user.name}</b>
          <span>{roles.length ? roles.join(" · ") : user.job_title}</span>
        </p>
        <Scale />
      </header>
      <Shell
        modules={modules}
        waiting={waitingCount(todo)}
        sideOpen={sideOpen}
        signOut={signOutAction}
        sidebar={
          <Sidebar
            tree={tree}
            quick={quickLinks(store, user, tree)}
            favourites={favourites(store, user, docs)}
            recent={recentlyViewed(store, user, docs)}
            modules={modules.filter((m) => m.listed).map((m) => ({ href: m.href, label: m.name }))}
            rights={{ controller: can(user, "manageDocuments"), feedback: canGiveFeedback(user) }}
            broadcasts={currentBroadcasts(store).map((b) => ({ id: b.id, message: b.message }))}
          />
        }
      >
        {children}
      </Shell>
      <footer className="foot">
        <span>AEGIS {APP_VERSION}</span>
        <span>Times shown in Cairo time</span>
        <span>Paper period: the signed paper original is the official record</span>
      </footer>
    </>
  );
}
