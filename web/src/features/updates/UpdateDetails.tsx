import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  CircleCheck,
  CircleX,
  ExternalLink,
  GitCommitHorizontal,
  Tag,
} from "lucide-react";
import type { CommitPreview, ReleaseInfo, UpdatePhase } from "../../api/types";
import { shortSha } from "../../lib/version";
import { Markdown } from "../../components/Markdown";
import { LoadingBar } from "../../components/LoadingBar";
const STEPS = ["downloading", "building", "deploying", "restarting"] as const;
export function UpdateNotes({
  commit,
  release,
  gitMode,
}: {
  commit?: CommitPreview | null;
  release?: ReleaseInfo;
  gitMode: boolean;
}) {
  const { t } = useTranslation("update");
  return (
    <section className="update-notes" aria-label={t("notes")}>
      {commit ? (
        <>
          <div className="update-summary">
            <GitCommitHorizontal size={16} aria-hidden="true" />
            <strong>
              {gitMode ? t("latestCommit") : t("devBuild")}{" "}
              {shortSha(commit.sha)}
            </strong>
            {!gitMode && <span className="tag beta">{t("unreleased")}</span>}
            {commit.url && (
              <a
                href={commit.url}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={t("viewCommit")}
              >
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            )}
          </div>
          {gitMode && (
            <p className="muted">{t("gitHint", { branch: commit.branch })}</p>
          )}
          <p className="muted">
            {commit.base
              ? t("ahead", {
                  base: commit.base,
                  count: commit.ahead_by,
                })
              : t("recent", { count: commit.commits.length })}
            {commit.ahead_by > commit.commits.length &&
              t("showingRecent", { count: commit.commits.length })}
          </p>
          <ul className="commit-list">
            {commit.commits.map((row) => (
              <li key={row.sha}>
                <code>{shortSha(row.sha)}</code>
                <span>{row.message}</span>
                <small className="muted">{row.author}</small>
              </li>
            ))}
          </ul>
        </>
      ) : release ? (
        <>
          <div className="update-summary">
            <Tag size={16} aria-hidden="true" />
            <strong>{release.name}</strong>
            {release.prerelease && (
              <span className="tag beta">{t("beta")}</span>
            )}
            {release.url && (
              <a
                href={release.url}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={t("viewRelease")}
              >
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            )}
          </div>
          {release.body.trim() ? (
            <Markdown text={release.body} />
          ) : (
            <p className="muted">{t("noNotes")}</p>
          )}
        </>
      ) : null}
    </section>
  );
}
export function Progress({
  phase,
  message,
  output,
  current,
  onBack,
}: {
  phase: UpdatePhase | "done";
  message: string;
  output: string[];
  current: string;
  onBack: () => void;
}) {
  const { t } = useTranslation("update");
  const log = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [output.length]);
  const index = STEPS.findIndex((step) => step === phase);
  const done = phase === "done";
  const failed = phase === "failed";
  return (
    <section className="update-progress" aria-live="polite">
      {done ? (
        <div className="update-result ok">
          <CircleCheck size={36} aria-hidden="true" />
          <strong>{t("done")}</strong>
          <span className="muted">{t("currentIs", { current })}</span>
        </div>
      ) : failed ? (
        <div className="update-result failed">
          <CircleX size={36} aria-hidden="true" />
          <strong>{t("failed")}</strong>
          <span role="alert">{message}</span>
          <span className="muted">{t("failedHint")}</span>
        </div>
      ) : (
        <ol className="update-steps">
          {STEPS.map((step, i) => (
            <li
              key={step}
              className={i < index ? "done" : i === index ? "active" : ""}
            >
              <span className="update-step-dot" aria-hidden="true" />
              {t(`steps.${step}`)}
            </li>
          ))}
        </ol>
      )}
      {!done && !failed && <LoadingBar label={message || t("updating")} />}
      {output.length > 0 && !done && (
        <pre ref={log} className="update-log">
          {output.join("\n")}
        </pre>
      )}
      {(done || failed) && (
        <div className="actions">
          <button type="button" onClick={onBack}>
            {t("back")}
          </button>
        </div>
      )}
    </section>
  );
}
