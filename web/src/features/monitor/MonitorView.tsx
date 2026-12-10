import type { PageProps } from "../../pages/common";
import { ApprovalQueue } from "./ApprovalQueue";
import { EventTimeline, SubagentRuns } from "./ActivityViews";
import { LogViewer } from "./LogViewer";
import "./monitor.css";
import "./monitor-records.css";

export function MonitorView({ page, ...props }: PageProps & { page: string }) {
  return (
    <div className="monitor-view">
      {page === "approvals" ? (
        <ApprovalQueue {...props} />
      ) : page === "events" ? (
        <EventTimeline {...props} />
      ) : page === "logs" ? (
        <LogViewer {...props} />
      ) : page === "subagents" ? (
        <SubagentRuns {...props} />
      ) : null}
    </div>
  );
}
