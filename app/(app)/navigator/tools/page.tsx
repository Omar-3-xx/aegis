import { redirect } from "next/navigation";
import { opensNow } from "@/lib/closed";

/** Closed in 1.77.0: the one tool that is left, the batch upload, opens in its place. It is in Administration too. */
export default function Closed(): never {
  redirect(opensNow("/navigator/tools"));
}
