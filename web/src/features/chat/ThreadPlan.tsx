import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Check,
  Circle,
  CircleAlert,
  LoaderCircle,
  SkipForward,
} from "lucide-react";
import type { ApiClient } from "../../api/client";
const icons = {
  pending: Circle,
  in_progress: LoaderCircle,
  completed: Check,
  blocked: CircleAlert,
  skipped: SkipForward,
};
export function ThreadPlan({
  client,
  session,
}: {
  client: ApiClient;
  session: string;
}) {
  const { t } = useTranslation("chat");
  const { data: steps } = useQuery({
    queryKey: ["task-plan", session],
    queryFn: () => client.taskPlan(session),
    refetchInterval: 10000,
  });
  if (!steps?.length) return null;
  return (
    <section className="thread-plan" aria-label={t("plan.title")}>
      <header>
        <strong>{t("plan.title")}</strong>
        <progress
          max={steps.length}
          value={
            steps.filter(
              (step) =>
                step.status === "completed" || step.status === "skipped",
            ).length
          }
          aria-label={t("plan.progress")}
        />
      </header>
      <ul>
        {steps.map((step) => {
          const Icon = icons[step.status];
          return (
            <li key={step.id}>
              <Icon
                size={14}
                role="img"
                aria-label={t(`plan.${step.status}`)}
              />
              {step.status === "in_progress" ? step.active_form : step.title}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
