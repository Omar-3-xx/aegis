import Link from "next/link";
import { giveFileAction, makeFileAction } from "../../app/(app)/inspection/actions";
import { dossierOf, fileChoices, makesFiles, type About, type Dossier, type FilePart } from "@/lib/dossier";
import { filesFor, inspectors, type InspectionFile } from "@/lib/inspection";
import type { Db } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import type { User } from "@/lib/users";
import { countOf, inWords, namesOf, withStop } from "@/lib/words";
import { ActionForm } from "./client";
import { PageHead, Section, Table, Tag } from "./ui";

export type Asked = { doc?: string; person?: string; file?: string };
const id = (v: string | undefined) => (v && /^[1-9]\d{0,8}$/.test(v) ? Number(v) : null);

/** IN-01 to IN-04: choose a document or a person, and everything that proves it is on one page. It is the Home of the Inspector, who makes nothing and is given what Quality chooses. */
export function InspectionPage({ store, user, asked, onHome }: { store: Db; user: User; asked: Asked; onHome?: boolean }) {
  const makes = makesFiles(user);
  const choices = fileChoices(store, user);
  const doc = id(asked.doc), person = doc ? null : id(asked.person);
  const about: About | null = doc ? { document: doc } : person ? { person } : null;
  const d = about ? dossierOf(store, user, about) : null;
  const files = filesFor(store, user);
  const now = files.find((f) => f.number === asked.file);
  return (
    <div className="col">
      {onHome ? null : <PageHead eyebrow="For an inspection" title={<>Show me <em>that it was done.</em></>} lead={`Choose a document or a person. Everything that proves it is on one page${makes ? ", and prints as one file" : ""}.`} />}
      {now ? (
        <p className="note" role="status">
          <b>{now.number} is made.</b> {countOf(now.pages, "page")}, on {now.title}. <a href={`/files/inspection/${now.number}`} target="_blank" rel="noopener">Open it</a>
        </p>
      ) : null}
      {/* The chooser is a plain form: what is chosen is in the address, and the page is counted again each time. */}
      <form action="/inspection" className="f">
        <div className="row">
          <label className="fld">
            <span>A document</span>
            <select name="doc" defaultValue={doc ?? ""}>
              <option value="">Choose</option>
              {choices.documents.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </label>
          <label className="fld">
            <span>Or a person</span>
            <select name="person" defaultValue={person ?? ""}>
              <option value="">Choose</option>
              {choices.people.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </label>
        </div>
        <button className="btn" type="submit">Show it</button>
      </form>
      {about && !d ? <p className="empty">There is nothing of that name to show.</p> : null}
      {d ? <Shown d={d} about={about!} makes={makes} /> : null}
      <Files files={files} makes={makes} inspectors={inspectors(store)} />
    </div>
  );
}

function Shown({ d, about, makes }: { d: Dossier; about: About; makes: boolean }) {
  return (
    <Section title={d.title} id="shown">
      <p>{withStop(d.under)}</p>
      <div className="note">
        <b>{d.missing.length ? `${inWords(d.missing.length, "thing is", "things are")} missing.` : "Nothing is missing."}</b>
        {d.missing.length ? (
          <ul className="lines">
            {d.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        ) : null}
      </div>
      <Table
        rows={d.parts}
        keyOf={(p) => p.key}
        empty=""
        columns={[
          { label: "What", width: "30%", cell: (p: FilePart) => <b>{p.title}</b> },
          { label: "What the records show", cell: (p: FilePart) => (<>{p.says || null}{p.missing.length ? <div><Tag kind="overdue">{p.says ? "Not complete" : "Missing"}</Tag></div> : null}</>) },
          { label: "", width: "5rem", cell: (p: FilePart) => (p.href ? p.href.startsWith("/files/") ? <a href={p.href} target="_blank" rel="noopener">Open</a> : <Link href={p.href}>Open</Link> : null) },
        ]}
      />
      {makes ? (
        <ActionForm action={makeFileAction.bind(null, about)}>
          <button className="btn" type="submit">Print it as one file</button>
          <p className="small">One PDF, with a contents page and the signed papers behind it. It says what is missing, and it is kept as it was made. Nobody is given it before you say so.</p>
        </ActionForm>
      ) : null}
    </Section>
  );
}

function Files({ files, makes, inspectors }: { files: InspectionFile[]; makes: boolean; inspectors: User[] }) {
  if (!files.length) return makes ? null : <p className="empty">Quality has not given you a file yet.</p>;
  return (
    <Section title={makes ? "The files that were made" : "The files Quality gave you"} count={files.length} id="files">
      <ul className="lines">
        {files.map((f) => {
          // It was given to the people who were Inspectors that day. Whoever was given the role since has not got it.
          const has = inspectors.some((u) => f.given?.to.includes(u.id)), waits = inspectors.filter((u) => !f.given?.to.includes(u.id));
          return (
            <li key={f.id}>
              <a href={`/files/inspection/${f.number}`} target="_blank" rel="noopener">{f.title}</a> {makes ? <Tag kind={has ? "done" : "draft"}>{has ? "The Inspector has it" : "Not given"}</Tag> : null}
              <span className="t">
                {f.number}, {countOf(f.pages, "page")}, made by {f.maker} on {showTime(f.made_at)}. {f.missing ? `${inWords(f.missing, "thing is", "things are")} missing, and it says so.` : "Nothing is missing."}
                {has && makes ? ` Given by ${f.given!.by} on ${showTime(f.given!.at)}.` : ""}
              </span>
              {makes && (waits.length || !inspectors.length) ? (
                <details className="more">
                  <summary>Give it to the Inspector</summary>
                  {waits.length ? (
                    <ActionForm action={giveFileAction.bind(null, f.number, true)} className="f">
                      <p className="small">{namesOf(waits.map((u) => u.name))} will read it on their Home.</p>
                      <button className="btn ghost small" type="submit">Give it</button>
                    </ActionForm>
                  ) : (
                    <p className="small">Nobody holds the Inspector role now. Whoever visits is given the role first, then the file.</p>
                  )}
                </details>
              ) : null}
              {makes && has ? (
                <details className="more">
                  <summary>Take it back</summary>
                  <ActionForm action={giveFileAction.bind(null, f.number, false)} className="f">
                    <label className="fld">
                      <span>Why</span>
                      <input name="reason" required minLength={5} maxLength={500} />
                    </label>
                    <button className="btn ghost small" type="submit">Take it back</button>
                  </ActionForm>
                </details>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
