import { redirect } from "next/navigation";
import { opensNow } from "@/lib/closed";

/** NV-10, closed in 1.77.0: no message for everyone is set any more. One that was set is still shown on Home between its days. */
export default function Closed(): never {
  redirect(opensNow("/navigator/tools/broadcasts"));
}
