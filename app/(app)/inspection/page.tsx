import { redirect } from "next/navigation";
import { readsFiles } from "@/lib/dossier";
import { db, requireUser } from "@/server/context";
import { InspectionPage, type Asked } from "@/ui/inspection-page";

export const metadata = { title: "For an inspection" };

export default async function Inspection({ searchParams }: { searchParams: Promise<Asked> }) {
  const user = await requireUser();
  if (!readsFiles(user)) redirect("/");
  return <InspectionPage store={db()} user={user} asked={await searchParams} />;
}
