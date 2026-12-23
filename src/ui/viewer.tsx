"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { favouriteAction } from "../../app/(app)/navigator/actions";
import { sayIn, type Lang } from "@/lib/arabic";
import { readHref } from "@/lib/openings";
import { Icon } from "./icons";

/**
 * NV-03: the document read on its own page, the one page a document has (the ease-of-use audit of 19 December 2026:
 * the Navigator's preview became part of it). The PDF comes from the same address as every other opening, so it
 * carries the reader's name and the time, and the opening is recorded as read on its page (DC-11). A device that
 * cannot show a PDF inside a page (most phones) gets a button that opens it.
 */
export function Reader({ title, issueId, closeHref, lang = "en" }: { title: string; issueId: number; closeHref: string; lang?: Lang }) {
  const say = sayIn(lang);
  const router = useRouter();
  const [inside, setInside] = useState<boolean | null>(null);
  const file = `/files/${issueId}/file`;

  useEffect(() => {
    setInside(navigator.pdfViewerEnabled !== false);
  }, []);

  return (
    <div className="reader">
      <p className="acts">
        <Link className="btn ghost" href={closeHref}>
          {say("Close the document", "إغلاق الوثيقة")}
        </Link>
        <a className="btn ghost" href={`${file}?download=1`}>
          {say("Save a copy", "حفظ نسخة")}
        </a>
        <a className="btn ghost" href={file} target="_blank" rel="noopener">
          {say("Print, or open in its own window", "طباعة، أو فتح في نافذة وحدها")}
        </a>
      </p>
      {inside ? <iframe src={`${readHref(issueId)}#toolbar=0&navpanes=0&view=FitH`} title={title} onLoad={() => router.refresh()} /> : null}
      {inside === false ? (
        <a className="btn" href={file} target="_blank" rel="noopener">
          {say("Open the document", "فتح الوثيقة")}
        </a>
      ) : null}
    </div>
  );
}

/** NV-04: a document kept among the person's Favourites, found again in Search and in the Navigator. */
export function FavouriteButton({ code, favourite, lang = "en" }: { code: string; favourite: boolean; lang?: Lang }) {
  const say = sayIn(lang);
  const [refused, setRefused] = useState("");
  const [busy, start] = useTransition();
  return (
    <>
      <button
        type="button"
        className="btn ghost"
        disabled={busy}
        aria-pressed={favourite}
        onClick={() => start(async () => {
          const done = await favouriteAction(code, !favourite);
          setRefused(done && !done.ok ? done.message : "");
        })}
      >
        <Icon name="star" size={16} solid={favourite} />
        {favourite ? say("In your Favourites", "في المفضلة") : say("Add to Favourites", "إضافة إلى المفضلة")}
      </button>
      {refused ? (
        <span className="msg err" role="alert">
          {refused}
        </span>
      ) : null}
    </>
  );
}
