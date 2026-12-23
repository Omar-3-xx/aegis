import { redirect } from "next/navigation";
import { opensNow } from "@/lib/closed";

/** NV-02, closed in 1.77.0: no folder is added or changed any more. The tree by department and kind is the one way to a document. */
export default function Closed(): never {
  redirect(opensNow("/navigator/folder"));
}
