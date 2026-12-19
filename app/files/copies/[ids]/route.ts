import { copyNo } from "@/lib/copies";
import { printOpen } from "@/lib/copy-work";
import { codeWithVersion, pad } from "@/lib/documents";
import { publicMessage } from "@/lib/errors";
import { copyPaper } from "@/server/copy-paper";
import { currentUser, db } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/** PC-02: the stamped paper, for the person who recorded the print, for ten minutes. Every copy asked for is of one issue. */
export async function GET(request: Request, { params }: { params: Promise<{ ids: string }> }) {
  const user = await currentUser();
  if (!user) return signInFirst(request);
  const { ids } = await params;
  if (!/^\d{1,9}(-\d{1,9}){0,99}$/.test(ids)) return new Response("Not found.", { status: 404 });
  const store = db();
  const open = [...new Set(ids.split("-").map(Number))].map((id) => printOpen(store, user, id));
  const prints = open.filter((o) => o !== null);
  if (prints.length !== open.length || prints.some((p) => p.copy.issue_id !== prints[0].copy.issue_id)) {
    return new Response("This paper is closed. To print it again, record another print on the page of the copy.", { status: 404 });
  }
  try {
    const bytes = await copyPaper(store, prints.map(({ copy, print }) => ({ copy, print: copy.prints, by: user.name, at: print.at })));
    const c = prints[0].copy;
    const name = `${codeWithVersion(c, c.issue_no)} issue ${pad(c.issue_no, 2)} controlled copy ${prints.map((p) => copyNo(p.copy)).join(" ")}`.replace(/[^\w .-]/g, "_").slice(0, 150);
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}.pdf"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    return new Response(publicMessage(error), { status: 400 });
  }
}
