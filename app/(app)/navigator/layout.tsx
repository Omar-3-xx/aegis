import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { currentBroadcasts } from "@/lib/broadcasts";
import { canGiveFeedback } from "@/lib/feedback";
import { favourites, navigatorTree, quickLinks, recentlyViewed, visibleDocuments } from "@/lib/navigator";
import { screensFor } from "@/lib/screens";
import { todoFor, waitingCount } from "@/lib/todo";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { AUDITS, CAPA, CHANGES, COMPLAINTS, ISSUES, modulesFor, RECALLS, RELEASES } from "@/server/modules";
import { Icon } from "@/ui/icons";
import { Shell, Sidebar } from "@/ui/shell";
import "./navigator.css";

/**
 * NV-01: the Navigator tab: its strip, the sidebar, a part's own menu and the screen. The other tabs of AEGIS are as
 * they were. Each person sees what their role opens; every screen checks the role again (AC-07).
 */
export default async function NavigatorLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const store = db();
  const docs = visibleDocuments(store, user);
  const tree = navigatorTree(store, user, docs);
  const todo = todoFor(store, user);
  const screens = [{ href: ISSUES, label: "Issue Manager" }, { href: CAPA, label: "CAPA" }, { href: CHANGES, label: "Change Control" }, { href: COMPLAINTS, label: "Complaints" }, { href: RECALLS, label: "Recall" }, { href: AUDITS, label: "Internal Audit" }, { href: RELEASES, label: "Batch Release" }, ...screensFor(user).filter((s) => s.href !== "/navigator" && s.href !== "/")];
  return (
    <div className="nv">
      <Shell
        modules={modulesFor(store, user, todo)}
        screens={screens}
        waiting={waitingCount(todo)}
        sideOpen={(await cookies()).get("aegis_side")?.value !== "0"}
        top={
          <div className="nv-top">
            <div className="nv-top-in">
              <p className="nv-title">
                <Link href="/navigator">
                  Document <em>Navigator</em>
                </Link>
              </p>
              <form className="quick" role="search" action="/navigator/search">
                <input type="search" name="q" maxLength={200} placeholder="A code, or words inside a document" aria-label="Find a document" />
                <button type="submit" aria-label="Find" title="Find">
                  <Icon name="search" size={16} />
                </button>
              </form>
            </div>
          </div>
        }
        sidebar={
          <Sidebar
            tree={tree}
            quick={quickLinks(store, user, tree)}
            favourites={favourites(store, user, docs)}
            recent={recentlyViewed(store, user, docs)}
            screens={screens}
            rights={{ controller: can(user, "manageDocuments"), feedback: canGiveFeedback(user) }}
            broadcasts={currentBroadcasts(store).map((b) => ({ id: b.id, message: b.message }))}
          />
        }
      >
        {children}
      </Shell>
    </div>
  );
}
