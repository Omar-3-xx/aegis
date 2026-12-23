import { redirect } from "next/navigation";
import { opensNow } from "@/lib/closed";

/** NV-02, closed in 1.77.0: no document is linked into a folder any more. */
export default function Closed(): never {
  redirect(opensNow("/navigator/link"));
}
