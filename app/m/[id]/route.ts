import { redirect } from "next/navigation";
import { openMessage } from "@/lib/messages";
import { currentUser, db } from "@/server/context";

/**
 * MS-01: where a message read in Phoenix leads: to the one thing it is about, or to Home. Opening it is written once.
 *
 * The cookie of a session is never sent with a click from another site (AC-06), so the first answer is a page of AEGIS
 * itself, which asks again. A person who is already signed in then goes on without signing in a second time.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,8}$/.test(id)) redirect("/");
  const user = await currentUser();
  if (user) redirect(openMessage(db(), user, Number(id)) ?? "/");
  if (new URL(request.url).searchParams.has("here")) redirect(`/sign-in?open=${encodeURIComponent(`/m/${id}`)}`);
  const again = `/m/${id}?here=1`;
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="0;url=${again}"><title>AEGIS</title></head><body><p><a href="${again}">AEGIS</a></p></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}
