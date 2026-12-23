import { redirect } from "next/navigation";
import { opensNow } from "@/lib/closed";

/** NV-04, closed in 1.77.0: no quick link is set for everyone any more. Each person keeps their own in the tree. */
export default function Closed(): never {
  redirect(opensNow("/navigator/tools/presets"));
}
