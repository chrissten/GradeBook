import { useRef, useState } from "react";
import { api } from "../api/client";
import { Field, Spinner, errorMessage, useAsync, useToast } from "./common";

interface Resource {
  id: string;
  kind: "LINK" | "FILE";
  title: string;
  url: string | null;
  fileName: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  visibleToFamilies: boolean;
  sortOrder: number;
}

interface ResourceList {
  resources: Resource[];
  canEdit: boolean;
  dropboxPath: string | null;
  uploadsEnabled: boolean;
  allowedExtensions: string[];
}

type Note = { tone: "info" | "error"; text: string };

const size = (bytes: number | null) => {
  if (bytes === null) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

/// The links and documents on one class. The same card serves both sides: a
/// teacher of the class (or an administrator) can add, hide, reorder and remove;
/// a student or parent sees what has been shared with them and can open it.
export function ResourcesCard({ classId }: { classId: string }) {
  const toast = useToast();
  const { data, loading, error, refresh } = useAsync(
    () => api<ResourceList>(`/classes/${classId}/resources`),
    [classId],
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [linkTitle, setLinkTitle] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [fileTitle, setFileTitle] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  if (loading && !data) return <Spinner />;
  // A family without access to the class just doesn't get the card.
  if (error || !data) return null;

  const { canEdit, resources } = data;
  if (!canEdit && resources.length === 0 && !data.dropboxPath) return null;

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setNote(null);
    try {
      const message = await action();
      if (message) setNote({ tone: "info", text: message });
      refresh();
    } catch (caught) {
      setNote({ tone: "error", text: errorMessage(caught) });
      toast.show(errorMessage(caught), "bad");
    } finally {
      setBusy(false);
    }
  }

  async function open(resource: Resource, download = false) {
    // Opened first, filled in once the signed link arrives, so a pop-up blocker
    // sees it as the direct result of the click.
    const tab = window.open("", "_blank");
    try {
      const { url } = await api<{ url: string }>(
        `/classes/${classId}/resources/${resource.id}/open${download ? "?download=true" : ""}`,
      );
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (caught) {
      tab?.close();
      toast.show(errorMessage(caught), "bad");
    }
  }

  return (
    <div className="card">
      <h2>Resources</h2>
      <p className="small muted">
        {canEdit
          ? "Links and documents for this class. Students and parents see the ones marked as shared."
          : "Links and documents from your teacher."}
      </p>

      {note && (
        <div className={`notice ${note.tone}`} style={{ marginBottom: 12 }}>
          {note.text}
        </div>
      )}

      <div className="stack" style={{ gap: 10 }}>
        {data.dropboxPath && (
          <div className="row spread" style={{ flexWrap: "wrap", gap: 8 }}>
            <div>
              <strong>Hand in homework</strong>
              <div className="small muted">The homework dropbox for this class.</div>
            </div>
            <a className="small" href={data.dropboxPath} target="_blank" rel="noopener noreferrer">
              Open the dropbox →
            </a>
          </div>
        )}

        {resources.length === 0 && canEdit && (
          <div className="small muted">Nothing here yet. Add a link or upload a document below.</div>
        )}

        {resources.map((resource, index) => (
          <div key={resource.id} className="row spread" style={{ flexWrap: "wrap", gap: 8 }}>
            <div style={{ minWidth: 0 }}>
              {resource.kind === "LINK" ? (
                <a href={resource.url ?? "#"} target="_blank" rel="noopener noreferrer">
                  <strong>{resource.title}</strong>
                </a>
              ) : (
                <a
                  href="#"
                  onClick={(event) => {
                    event.preventDefault();
                    void open(resource);
                  }}
                >
                  <strong>{resource.title}</strong>
                </a>
              )}
              <div className="small muted" style={{ overflowWrap: "anywhere" }}>
                {resource.kind === "LINK"
                  ? resource.url
                  : `${resource.fileName ?? "File"}${resource.sizeBytes ? ` · ${size(resource.sizeBytes)}` : ""}`}
                {canEdit && !resource.visibleToFamilies ? " · Staff only" : ""}
              </div>
            </div>

            {canEdit ? (
              <div className="row" style={{ gap: 6 }}>
                <label className="row small" style={{ gap: 6 }}>
                  <input
                    type="checkbox"
                    style={{ width: "auto" }}
                    checked={resource.visibleToFamilies}
                    disabled={busy}
                    onChange={(e) =>
                      run(async () => {
                        await api(`/classes/${classId}/resources/${resource.id}`, {
                          method: "PATCH",
                          body: { visibleToFamilies: e.target.checked },
                        });
                      })
                    }
                  />
                  Shared
                </label>
                <button
                  className="ghost small"
                  aria-label="Move up"
                  disabled={busy || index === 0}
                  onClick={() =>
                    run(() =>
                      api(`/classes/${classId}/resources/${resource.id}/move`, {
                        method: "POST",
                        body: { direction: "up" },
                      }),
                    )
                  }
                >
                  ↑
                </button>
                <button
                  className="ghost small"
                  aria-label="Move down"
                  disabled={busy || index === resources.length - 1}
                  onClick={() =>
                    run(() =>
                      api(`/classes/${classId}/resources/${resource.id}/move`, {
                        method: "POST",
                        body: { direction: "down" },
                      }),
                    )
                  }
                >
                  ↓
                </button>
                <button
                  className="ghost small"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(`Remove “${resource.title}” from this class?`)) return;
                    void run(async () => {
                      await api(`/classes/${classId}/resources/${resource.id}`, { method: "DELETE" });
                      return `Removed “${resource.title}”.`;
                    });
                  }}
                >
                  Remove
                </button>
              </div>
            ) : (
              resource.kind === "FILE" && (
                <button className="secondary small" onClick={() => void open(resource, true)}>
                  Download
                </button>
              )
            )}
          </div>
        ))}
      </div>

      {canEdit && (
        <div className="stack" style={{ marginTop: 18, gap: 14 }}>
          <form
            className="fields"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await api(`/classes/${classId}/resources`, {
                  method: "POST",
                  body: { title: linkTitle, url: linkUrl },
                });
                setLinkTitle("");
                setLinkUrl("");
                return "Link added.";
              });
            }}
          >
            <Field label="Add a link">
              <input
                placeholder="Title, e.g. Course syllabus"
                required
                value={linkTitle}
                onChange={(e) => setLinkTitle(e.target.value)}
              />
            </Field>
            <Field label="Address">
              <input
                type="url"
                placeholder="https://…"
                required
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
              />
            </Field>
            <div style={{ alignSelf: "end" }}>
              <button type="submit" disabled={busy}>
                Add link
              </button>
            </div>
          </form>

          {data.uploadsEnabled ? (
            <form
              className="fields"
              onSubmit={(event) => {
                event.preventDefault();
                const file = fileInput.current?.files?.[0];
                if (!file) return;
                const form = new FormData();
                if (fileTitle.trim()) form.append("title", fileTitle.trim());
                form.append("file", file);
                void run(async () => {
                  await api(`/classes/${classId}/resources/upload`, { method: "POST", formData: form });
                  setFileTitle("");
                  if (fileInput.current) fileInput.current.value = "";
                  return "Document uploaded.";
                });
              }}
            >
              <Field label="Upload a document" hint="PDF, Word, Excel, PowerPoint, images, up to 25 MB.">
                <input
                  type="file"
                  ref={fileInput}
                  required
                  accept={data.allowedExtensions.join(",")}
                />
              </Field>
              <Field label="Title (optional)">
                <input
                  placeholder="Defaults to the file name"
                  value={fileTitle}
                  onChange={(e) => setFileTitle(e.target.value)}
                />
              </Field>
              <div style={{ alignSelf: "end" }}>
                <button type="submit" disabled={busy}>
                  Upload
                </button>
              </div>
            </form>
          ) : (
            <div className="small muted">Document uploads aren&rsquo;t set up on this server yet; links work.</div>
          )}
        </div>
      )}
    </div>
  );
}
