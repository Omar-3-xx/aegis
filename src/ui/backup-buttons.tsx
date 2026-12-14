"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * BR-06: the three backup buttons. Each saves the copy the server hands this person into a folder they chose
 * once: their Google Drive folder, a folder on this computer, or a folder on an external disk. The browser
 * remembers each folder (in this browser only) and asks again only for permission. A browser that cannot write to
 * a folder (a phone, Firefox, Safari) downloads the file instead.
 */
type Where = "drive" | "device" | "external";

type DirHandle = {
  name: string;
  queryPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
  getFileHandle(name: string, o: { create: boolean }): Promise<{ createWritable(): Promise<{ write(d: Blob): Promise<void>; close(): Promise<void> }> }>;
};
type Picker = (o: { id: string; mode: "readwrite"; startIn?: string }) => Promise<DirHandle>;

const DB = "aegis-backup";
const STORE = "folders";

function idb<T>(work: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  return new Promise((resolve) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => resolve(undefined);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, "readwrite");
      const req = work(tx.objectStore(STORE));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => resolve(undefined);
    };
  });
}

const remembered = (where: Where) => idb<DirHandle>((s) => s.get(where));
const remember = (where: Where, handle: DirHandle) => idb((s) => s.put(handle, where));

const BUTTONS: { where: Where; label: string; hint: string; pick: string }[] = [
  {
    where: "drive",
    label: "Back up to Google Drive",
    hint: "Saves into your Google Drive folder on this computer, which Google Drive then uploads.",
    pick: "Choose the folder in Google Drive to keep AEGIS backups in, for example My Drive\\AEGIS Backups. Make the folder there first if it is not there yet.",
  },
  {
    where: "device",
    label: "Back up to this computer",
    hint: "Saves into a folder on this computer.",
    pick: "Choose the folder on this computer to keep AEGIS backups in, for example AEGIS Backups.",
  },
  {
    where: "external",
    label: "Back up to an external disk",
    hint: "Plug in the disk first. Saves into a folder on it.",
    pick: "Plug in the disk, then choose (or make) the folder AEGIS Backups on it.",
  },
];

function sizeOf(bytes: number): string {
  return bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function BackupButtons({ scopeLabel }: { scopeLabel: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<Where | "download" | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [folders, setFolders] = useState<Partial<Record<Where, string>>>({});
  const [canPick, setCanPick] = useState(true);

  useEffect(() => {
    const picker = (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
    setCanPick(typeof picker === "function");
    if (typeof indexedDB === "undefined") return;
    Promise.all(BUTTONS.map(async (b) => [b.where, (await remembered(b.where))?.name] as const)).then((pairs) =>
      setFolders(Object.fromEntries(pairs.filter(([, n]) => n))),
    );
  }, []);

  async function fetchCopy(to: Where | "download"): Promise<{ blob: Blob; name: string }> {
    const res = await fetch(`/backup/copy?to=${to}`, { method: "POST", credentials: "same-origin" });
    if (!res.ok) throw new Error((await res.text()) || "The copy could not be made.");
    const name = decodeURIComponent(res.headers.get("X-Aegis-File-Name") ?? "AEGIS backup.zip");
    return { blob: await res.blob(), name };
  }

  async function folderFor(where: Where, change: boolean): Promise<DirHandle | null> {
    const picker = (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker!;
    let handle = change ? undefined : await remembered(where);
    if (handle && (await handle.queryPermission({ mode: "readwrite" })) !== "granted" && (await handle.requestPermission({ mode: "readwrite" })) !== "granted") handle = undefined;
    if (!handle) {
      const b = BUTTONS.find((x) => x.where === where)!;
      setMessage({ ok: true, text: b.pick });
      try {
        handle = await picker({ id: `aegis-${where}`, mode: "readwrite", startIn: "documents" });
      } catch {
        setMessage(null);
        return null; // the person closed the picker: nothing happens
      }
      await remember(where, handle);
      setFolders((f) => ({ ...f, [where]: handle!.name }));
    }
    return handle;
  }

  async function run(where: Where, change = false) {
    setMessage(null);
    if (!canPick) return save("download");
    const handle = await folderFor(where, change);
    if (!handle) return;
    setBusy(where);
    try {
      const { blob, name } = await fetchCopy(where);
      const file = await handle.getFileHandle(name, { create: true });
      const out = await file.createWritable();
      await out.write(blob);
      await out.close();
      setMessage({ ok: true, text: `Saved ${name} (${sizeOf(blob.size)}) in the folder ${handle.name}.` });
      router.refresh();
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error && error.message ? error.message : "The copy could not be saved. Check that the folder or disk is still there, and try again." });
    } finally {
      setBusy(null);
    }
  }

  async function save(to: "download") {
    setBusy(to);
    try {
      const { blob, name } = await fetchCopy(to);
      download(blob, name);
      setMessage({ ok: true, text: `Downloaded ${name} (${sizeOf(blob.size)}). Move it to Google Drive, a folder or an external disk.` });
      router.refresh();
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error && error.message ? error.message : "The copy could not be made." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="bk">
      <p className="small">Each button saves {scopeLabel} as one ZIP file.</p>
      <div className="bk-row">
        {BUTTONS.map((b) => (
          <div className="bk-item" key={b.where}>
            <button type="button" className="btn" disabled={busy !== null} onClick={() => run(b.where)}>
              {busy === b.where ? "Saving the copy…" : b.label}
            </button>
            <p className="small">{b.hint}</p>
            {canPick && folders[b.where] ? (
              <p className="small">
                Folder: <b>{folders[b.where]}</b>{" "}
                <button type="button" className="link" disabled={busy !== null} onClick={() => run(b.where, true)}>
                  Change
                </button>
              </p>
            ) : null}
          </div>
        ))}
      </div>
      {!canPick ? <p className="small">This browser cannot save into a chosen folder, so each button downloads the file instead. Chrome or Edge on a computer can.</p> : null}
      <p className="small">
        <button type="button" className="link" disabled={busy !== null} onClick={() => save("download")}>
          {busy === "download" ? "Downloading…" : "Or download the file"}
        </button>
      </p>
      {message ? (
        <p className={message.ok ? "msg" : "msg err"} role={message.ok ? "status" : "alert"}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
