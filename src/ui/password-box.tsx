"use client";

import { useState, type InputHTMLAttributes } from "react";
import type { Lang } from "@/lib/arabic";

/**
 * GEN-06: a password box with a Show button, so a person can see what they typed before sending it (the ease-of-use audit
 * of 19 December 2026). It shows only on the person's own screen and is hidden again with Hide.
 */
export function PasswordBox({ lang = "en", ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "lang"> & { lang?: Lang }) {
  const [shown, setShown] = useState(false);
  const ar = lang === "ar";
  return (
    <span className="pw">
      <input {...props} type={shown ? "text" : "password"} />
      <button type="button" className="pw-show" aria-pressed={shown} aria-label={shown ? (ar ? "إخفاء كلمة المرور" : "Hide the password") : ar ? "إظهار كلمة المرور" : "Show the password"} onClick={() => setShown(!shown)}>
        {shown ? (ar ? "إخفاء" : "Hide") : ar ? "إظهار" : "Show"}
      </button>
    </span>
  );
}
