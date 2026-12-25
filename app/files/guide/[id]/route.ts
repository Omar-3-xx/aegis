import { readFileSync } from "node:fs";
import { join } from "node:path";
import { guideFile, guideOf } from "@/lib/guides";
import { isManagerOfAnyone } from "@/lib/training";
import { currentUser, db } from "@/server/context";
import { langOf } from "@/server/lang";
import { signInFirst } from "@/server/sign-in-first";

/** GEN-06: the guide of a role this person holds, as a PDF in the language they read AEGIS in. It is no record: nothing is written when it is opened. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return signInFirst(request);
  const guide = guideOf(user, isManagerOfAnyone(db(), user), (await params).id);
  if (!guide) return new Response("Not found.", { status: 404 });
  const file = guideFile(guide, await langOf(user));
  const kept = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Uint8Array(readFileSync(join(process.cwd(), "src", "guides", file))), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${kept ? "attachment" : "inline"}; filename="AEGIS - Workflow - ${guide.name}${file.endsWith(".ar.pdf") ? " - Arabic" : ""}.pdf"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
