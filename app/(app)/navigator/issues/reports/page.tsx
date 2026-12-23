import { redirect } from "next/navigation";
import { opensNow } from "@/lib/closed";

/** IM-11: the reports of the Issue Manager are in the Reports, with every other one. Its own list of them was closed in 1.77.0. */
export default function Closed(): never {
  redirect(opensNow("/navigator/issues/reports"));
}
