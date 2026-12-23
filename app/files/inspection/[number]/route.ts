import { filesDir, readFile } from "@/lib/files";
import { openFile } from "@/lib/inspection";
import { dataDir } from "@/lib/store/db";
import { currentUser, db } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/** IN-03, IN-04: an inspection file as it was made, for Quality, and for the Inspector once it was given to them. Every opening is recorded. */
export async function GET(request: Request, { params }: { params: Promise<{ number: string }> }) {
  const user = await currentUser();
  if (!user) return signInFirst(request);
  const store = db();
  const file = openFile(store, user, (await params).number);
  if (!file) return new Response("Not found.", { status: 404 });
  return new Response(new Uint8Array(readFile(filesDir(dataDir()), file.sha256)), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${file.name.replace(/[^\w .-]/g, "_").slice(0, 150)}.pdf"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
