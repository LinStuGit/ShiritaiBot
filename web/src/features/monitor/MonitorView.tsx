import type { PageProps } from "../../pages/common";
import { WatchTabs } from "./WatchTabs";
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
        <WatchTabs client={props.client}>
          <EventTimeline {...props} />
        </WatchTabs>
      ) : page === "logs" ? (
        <LogViewer {...props} />
      ) : page === "subagents" ? (
        <SubagentRuns {...props} />
      ) : null}
    </div>
  );
}
