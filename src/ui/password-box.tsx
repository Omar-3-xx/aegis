"use client";

import { useState, type InputHTMLAttributes } from "react";

/**
 * GEN-06: a password box with a Show button, so a person can see what they typed before sending it (the ease-of-use audit
 * of 19 December 2026). It shows only on the person's own screen and is hidden again with Hide.
 */
export function PasswordBox(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <span className="pw">
      <input {...props} type={shown ? "text" : "password"} />
      <button type="button" className="pw-show" aria-pressed={shown} aria-label={shown ? "Hide the password" : "Show the password"} onClick={() => setShown(!shown)}>
        {shown ? "Hide" : "Show"}
      </button>
    </span>
  );
}
