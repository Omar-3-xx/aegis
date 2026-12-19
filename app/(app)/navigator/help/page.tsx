import { redirect } from "next/navigation";

/** GEN-06: AEGIS has one help, How to. The Navigator's own help is part of it now (the ease-of-use audit of 19 December 2026). */
export default function Help(): never {
  redirect("/how-to?open=navigator#navigator");
}
