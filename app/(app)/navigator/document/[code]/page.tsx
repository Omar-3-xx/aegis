import { redirect } from "next/navigation";

/**
 * NV-03: a document has one page, under Documents (the ease-of-use audit of 19 December 2026). This address, which
 * held a second record of it, leads there, so an old link or bookmark still opens the document.
 */
export default async function RecordPage({ params }: { params: Promise<{ code: string }> }) {
  redirect(`/documents/${encodeURIComponent(decodeURIComponent((await params).code).trim().toUpperCase())}`);
}
