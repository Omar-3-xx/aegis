import { redirect } from "next/navigation";
import { currentUser } from "@/server/context";

/** PC-04: where the code printed on a copy leads. A person who is not signed in signs in first, then sees the copy. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,8}$/.test(id)) redirect("/");
  redirect((await currentUser()) ? `/documents/copies/${id}` : `/sign-in?copy=${id}`);
}
