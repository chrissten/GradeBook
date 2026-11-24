import { useEffect, useState } from "react";

/// "Version 17faf5b · built 24 Nov 2026 · server 17faf5b": which commit the page in front
/// of you is, and which one the server answering it is. If they differ, or the page is
/// older than the last deploy, a refresh is due.
export function Version() {
  const [server, setServer] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/v1/health`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { version?: string } | null) => live && setServer(body?.version ?? null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const built = new Date(__APP_BUILT_AT__).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const mismatch = server !== null && server !== __APP_COMMIT__;
  return (
    <span className="version" title={`Built ${__APP_BUILT_AT__}`}>
      Version {__APP_COMMIT__} · built {built}
      {server !== null && ` · server ${server}`}
      {mismatch && " (refresh the page)"}
    </span>
  );
}
