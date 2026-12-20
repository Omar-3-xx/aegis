import Link from "next/link";
import { notFound } from "next/navigation";
import { showDate, showTime } from "@/lib/time";
import { certificateState, getCertificate } from "@/lib/training-attempts";
import { subjectName } from "@/lib/training-tests";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { ActionForm, PrintButton } from "@/ui/client";
import { Scale, ShieldMark } from "@/ui/ui";
import arabicMark from "@/paper/sato-arabic-ink.png";
import satoLogo from "@/paper/sato-logo-on-light.svg";
import { recordListPrint } from "../../../documents/actions";
import { withdrawCertificateAction } from "../../tests/actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: `Certificate ${(await params).number}` };
}

/** TR-18: the certificate, in the AEGIS identity, on one A4 page across. It carries no signature line: the record behind it is signed. */
export default async function CertificatePage({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const store = db();
  const c = getCertificate(store, user, (await params).number);
  if (!c) notFound();
  const state = certificateState(c);
  const subject = c.code ? subjectName({ code: c.code, type: c.type, issue_no: c.issue_no }) : "";

  return (
    <div className="cert-page">
      <p className="acts noprint" style={{ marginBottom: 18 }}>
        <PrintButton record={recordListPrint.bind(null, `training certificate ${c.number}`)} label="Print or save as PDF" />
        <Link className="btn ghost" href="/training/certificates">
          All certificates
        </Link>
        <Link className="btn ghost" href={`/training/record/${encodeURIComponent(c.hr_id)}`}>
          Training record
        </Link>
      </p>

      <article className="cert" aria-label={`Training certificate ${c.number}`}>
        <header className="cert-head">
          <div className="cert-brand">
            <ShieldMark className="cert-shield" />
            <span>
              <span className="cert-name">AEGIS</span>
              <span className="micro">Sato Quality Management System</span>
            </span>
          </div>
          <p className="cert-no">
            <span className="micro">Training certificate</span>
            <b>{c.number}</b>
          </p>
        </header>
        <div className="cert-scale">
          <Scale />
        </div>

        <div className="cert-body">
          <img className="cert-water" src={arabicMark.src} alt="" />
          {state === "withdrawn" ? (
            <p className="cert-alert">
              <b>Withdrawn</b> on {showTime(c.withdrawn_at)} by {c.withdrawer}. {c.withdrawn_reason}
            </p>
          ) : state === "earlier" ? (
            <p className="cert-alert">
              <b>Earlier issue.</b> This document has a newer issue, which needs its own training.
            </p>
          ) : state === "expired" ? (
            <p className="cert-alert">
              <b>Expired</b> on {showDate(c.valid_until)}. Its annual refresher was due then, and passing it gives a new certificate.
            </p>
          ) : null}
          <p className="micro">This certifies that</p>
          <p className="cert-person">{c.name}</p>
          <p className="cert-job">{[c.job_title, c.department].filter(Boolean).join(" · ")}</p>
          <p className="micro cert-did">{c.code ? "has read and understood, and passed the test of" : "has completed, and passed the test of"}</p>
          <p className="cert-title">
            {subject ? <span className="cert-code">{subject}</span> : null}
            {c.title}
          </p>
        </div>

        <dl className="cert-facts">
          <div>
            <dt>Result</dt>
            <dd className="num">{c.score}%</dd>
            <dd>Pass mark {c.pass_mark}%</dd>
          </div>
          <div>
            <dt>Completed on</dt>
            <dd className="big">{showDate(c.completed_on)}</dd>
            {c.valid_until ? <dd>Valid until {showDate(c.valid_until)}</dd> : null}
          </div>
          <div>
            <dt>Test approved by</dt>
            <dd className="big">{c.test_approver}</dd>
            <dd>Quality Approver, test version {c.test_version}</dd>
          </div>
        </dl>

        <footer className="cert-foot">
          <img src={satoLogo.src} alt="Sato Pharma" />
          <p>
            Issued by AEGIS on {showTime(c.issued_at)}.
            <br />
            Paper period: the signed paper original is the official record.
          </p>
          <p className="cert-print">Printed by {user.name} on {showTime(new Date().toISOString())}</p>
        </footer>
      </article>

      {can(user, "approveQuality") && !c.withdrawn_at && c.user_id !== user.id ? (
        <details className="panel noprint" style={{ marginTop: 26 }}>
          <summary>Withdraw this certificate</summary>
          <ActionForm action={withdrawCertificateAction.bind(null, c.number)} confirm={`Withdraw certificate ${c.number}? This cannot be taken back.`}>
            <p className="small">It stays on record and shows that it was withdrawn, when and why. The training record does not change.</p>
            <label className="fld">
              <span>Reason</span>
              <input name="reason" required minLength={5} />
            </label>
            <button className="btn warn" type="submit">
              Withdraw it
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
