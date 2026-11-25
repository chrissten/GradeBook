import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { Notification } from "../api/types";
import { useAsync } from "./common";

/// What a family has not read yet about their classes' lesson plans: "Geometry: lesson plan
/// updated", with the days that changed. It is how a change reaches someone who is not reading
/// email; the same notice is emailed unless they have turned that off in Settings.
export function PlanNotices() {
  const { data, refresh } = useAsync(
    () => api<{ notifications: Notification[]; unread: number }>("/notifications?unreadOnly=true"),
    [],
  );
  const notices = (data?.notifications ?? []).filter((n) => n.type === "PLAN_CHANGED");
  if (notices.length === 0) return null;

  async function read(ids: string[]) {
    await Promise.all(ids.map((id) => api(`/notifications/${id}/read`, { method: "POST" }).catch(() => null)));
    refresh();
  }

  return (
    <div className="card plan-notices">
      <div className="row spread">
        <h2 style={{ margin: 0 }}>What changed</h2>
        <button className="secondary" onClick={() => read(notices.map((n) => n.id))}>
          Mark all read
        </button>
      </div>
      <ul className="plan-lines">
        {notices.map((n) => (
          <li key={n.id}>
            <div>
              <strong>{n.title}</strong>
            </div>
            <div className="small muted">{n.body}</div>
            <div className="row" style={{ gap: 12, marginTop: 4 }}>
              {n.link && (
                <Link to={n.link} onClick={() => read([n.id])}>
                  Open
                </Link>
              )}
              <button className="linklike small" onClick={() => read([n.id])}>
                Dismiss
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
