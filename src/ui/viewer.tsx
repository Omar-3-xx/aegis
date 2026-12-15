"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { favouriteAction } from "../../app/(app)/navigator/actions";
import { Icon } from "./icons";

/**
 * NV-03: the document beside the tree. The PDF comes from the same address as every other opening, so it carries the
 * reader's name and the time, and the opening is recorded (DC-11). A device that cannot show a PDF inside a page
 * (most phones) gets a button that opens it.
 */
export function DocumentViewer({ code, title, issueId, hasFile, favourite, feedback, children }: {
  code: string; title: string; issueId: number; hasFile: boolean; favourite: boolean; feedback: boolean; children: ReactNode;
}) {
  const router = useRouter();
  const [inside, setInside] = useState<boolean | null>(null);
  const [refused, setRefused] = useState("");
  const [busy, start] = useTransition();
  const file = `/files/${issueId}/file`;

  useEffect(() => setInside(navigator.pdfViewerEnabled !== false), []);

  return (
    <div className="viewer">
      <div className="sh">
        <h1 className="ttl">{title}</h1>
        <span className="tools">
          <button
            type="button"
            disabled={busy}
            aria-pressed={favourite}
            onClick={() => start(async () => {
              const done = await favouriteAction(code, !favourite);
              setRefused(done && !done.ok ? done.message : "");
            })}
            title={favourite ? "Remove from Favourites" : "Add to Favourites"}
            aria-label={favourite ? "Remove from Favourites" : "Add to Favourites"}
          >
            <Icon name="star" size={18} solid={favourite} />
          </button>
          <Link href={`/navigator/document/${code}`} title="Details" aria-label="Details">
            <Icon name="details" size={18} />
          </Link>
          {hasFile ? (
            <>
              <a href={`${file}?download=1`} title="Save a copy" aria-label="Save a copy">
                <Icon name="save" size={18} />
              </a>
              <a href={file} target="_blank" rel="noopener" title="Print, or open in its own window" aria-label="Print, or open in its own window">
                <Icon name="print" size={18} />
              </a>
            </>
          ) : null}
          {feedback ? (
            <Link href={`/navigator/feedback?doc=${code}`} title="Give feedback" aria-label="Give feedback">
              <Icon name="speech" size={18} />
            </Link>
          ) : null}
        </span>
      </div>
      {children}
      {refused ? (
        <p className="msg err" role="alert">
          {refused}
        </p>
      ) : null}
      {!hasFile ? <p className="empty">No file is attached yet.</p> : null}
      {hasFile && inside ? <iframe src={`${file}#toolbar=0&navpanes=0&view=FitH`} title={title} onLoad={() => router.refresh()} /> : null}
      {hasFile && inside === false ? (
        <a className="btn" href={file} target="_blank" rel="noopener">
          Open the document
        </a>
      ) : null}
    </div>
  );
}
