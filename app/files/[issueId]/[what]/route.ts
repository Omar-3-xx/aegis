import { cookies } from "next/headers";
import fontkit from "@pdf-lib/fontkit";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { degrees, PDFDocument, rgb } from "pdf-lib";
import { canSeeIssue, codeWithVersion, getDocumentById, getIssue, isReviewerOf, pad, printStamp, recordPrint, STATUS_LABELS } from "@/lib/documents";
import { fileInfo, filesDir, readFile } from "@/lib/files";
import { noteViewed } from "@/lib/navigator";
import { openingOf } from "@/lib/openings";
import { dataDir } from "@/lib/store/db";
import { can, sessionUser } from "@/lib/users";
import { db, SESSION_COOKIE } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/**
 * DC-09, DC-11 and DC-17: a document's PDF, for the people allowed to see that issue. Every page carries the stamp:
 * "For Information" (or the issue's state, "not for use"), the person's name, the time in Cairo time and the issue.
 * A Draft, an Obsolete or a Cancelled issue also carries its state across the page. Every opening is recorded.
 * The scan of the signed original is for the roles that read every issue, as it was signed.
 * DC-19: once an SOP written in AEGIS is approved, "file" is its Effective copy (made again from the approved text,
 * so it says Effective); the approved draft, exactly as it was signed, stays open to the same roles as "approved".
 */
const winAnsi = (s: string) => s.replace(/[^\x20-\x7E -ÿ]/g, "?");

export async function GET(request: Request, { params }: { params: Promise<{ issueId: string; what: string }> }) {
  const { issueId, what } = await params;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const store = db();
  const user = token ? sessionUser(store, token) : null;
  if (!user) return signInFirst(request);
  const issue = getIssue(store, Number(issueId));
  const doc = issue ? getDocumentById(store, issue.document_id) : null;
  const notFound = () => new Response("Not found.", { status: 404 });
  if (!issue || !doc || (what !== "file" && what !== "scan" && what !== "approved")) return notFound();
  if (!canSeeIssue(user, issue, isReviewerOf(store, user.id, issue.id))) return notFound();
  if ((what === "scan" || what === "approved") && !can(user, "readAllIssues")) return notFound();
  const hash = what === "scan" ? issue.scan_sha256 : what === "approved" ? issue.file_sha256 : (issue.effective_sha256 ?? issue.file_sha256);
  if (!hash) return notFound();
  const info = fileInfo(store, hash);
  const bytes = readFile(filesDir(dataDir()), hash);
  const asked = new URL(request.url).searchParams;
  const way = asked.get("download") === "1" ? "attachment" : "inline";
  // Shown inside the document's own page, it is a read; a saved copy or one opened in its own window may be printed.
  recordPrint(store, user, doc, issue, openingOf(what, asked));
  noteViewed(store, user, doc.id); // NV-04: the person's own Recently Viewed list
  const name = `${codeWithVersion(doc, issue.issue_no)} issue ${pad(issue.issue_no, 2)}${what === "scan" ? " signed original" : what === "approved" ? " approved draft" : ""}`.replace(/[^\w .-]/g, "_");
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (what === "scan" || info?.mime !== "application/pdf") {
    return new Response(new Uint8Array(bytes), {
      headers: { ...headers, "Content-Type": info?.mime ?? "application/octet-stream", "Content-Disposition": `${way}; filename="${name}${info?.mime === "application/pdf" ? ".pdf" : ""}"` },
    });
  }

  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
  // Barlow Semi Condensed (SIL OFL, src/fonts): the AEGIS label face, the same on every server.
  pdf.registerFontkit(fontkit);
  const face = (weight: number) => readFileSync(join(process.cwd(), "src", "fonts", `barlow-semi-condensed-latin-${weight}-normal.woff`));
  const font = await pdf.embedFont(face(400), { subset: true });
  const bold = await pdf.embedFont(face(600), { subset: true });
  const stamp = winAnsi(printStamp(user, doc, issue));
  const red = rgb(0.76, 0.23, 0.12);
  const across = issue.status === "effective" ? null : `${STATUS_LABELS[issue.status].toUpperCase()} · NOT FOR USE`;
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    const size = Math.min(7.5, (width - 40) / font.widthOfTextAtSize(stamp, 1));
    page.drawText(stamp, { x: 20, y: height - 14, size, font, color: red });
    page.drawText(stamp, { x: 20, y: 8, size, font, color: red });
    if (across) {
      const big = Math.min(54, (Math.hypot(width, height) * 0.7) / bold.widthOfTextAtSize(across, 1));
      const w = bold.widthOfTextAtSize(across, big);
      const angle = Math.atan2(height, width);
      page.drawText(across, {
        x: width / 2 - (Math.cos(angle) * w) / 2,
        y: height / 2 - (Math.sin(angle) * w) / 2,
        size: big,
        font: bold,
        color: red,
        opacity: 0.16,
        rotate: degrees((angle * 180) / Math.PI),
      });
    }
  }
  pdf.setTitle(`${codeWithVersion(doc, issue.issue_no)} ${doc.title}`);
  const out = await pdf.save();
  return new Response(new Uint8Array(out), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `${way}; filename="${name}.pdf"` } });
}
