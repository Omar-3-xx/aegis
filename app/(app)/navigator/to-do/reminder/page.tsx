import { redirect } from "next/navigation";
import { opensNow } from "@/lib/closed";

/** NV-05, closed in 1.77.0: no reminder is written any more. One that was written stays in the list until its owner removes it. */
export default function Closed(): never {
  redirect(opensNow("/navigator/to-do/reminder"));
}
