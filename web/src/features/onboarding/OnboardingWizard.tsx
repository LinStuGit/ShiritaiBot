import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Brain,
  CalendarDays,
  ChevronDown,
  MessagesSquare,
  Puzzle,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ConfigSnapshot } from "../../api/types";
import { currentLocale, LOCALE_NAMES, setUiLocale } from "../../i18n";
import { useWorkspaceAppearance } from "../../providers/ThemeProvider";
import { WelcomeAvatar } from "../chat/avatar/WelcomeAvatar";
import {
  steps,
  useOnboardingController,
  type Wizard,
} from "./useOnboardingController";
import { ProviderStep } from "./steps/ProviderStep";
import { ModelsStep } from "./steps/ModelsStep";
import { FirstChatStep } from "./steps/FirstChatStep";
import { QQ_CREATE_URL } from "../settings/channels/QQOfficialSetup";
import "./onboarding.css";

type Status = "completed" | "dismissed";
function Identity({ wizard: w }: { wizard: Wizard }) {
  const { t } = useTranslation("onboarding");
  const { config } = w;
  return (
    <section className="ob-single">
      <h2>{t("title.identity")}</h2>
      {(["assistant_name", "owner_name"] as const).map((field, i) => (
        <div className="ob-field" key={field}>
          <label>
            {t(i ? "owner" : "bot")}
            <input
              maxLength={100}
              value={config[field] ?? ""}
              onChange={(e) =>
                w.setConfig({ ...config, [field]: e.target.value })
              }
            />
          </label>
          <div className="ob-chips">
            {t(i ? "ownerNames" : "botNames")
              .split(" / ")
              .map((name) => (
                <button
                  key={name}
                  onClick={() => w.setConfig({ ...config, [field]: name })}
                >
                  {name}
                </button>
              ))}
          </div>
        </div>
      ))}
      <div className="ob-preview">
        <small>{t("preview")}</small>
        <p>
          {t("greeting", {
            owner: config.owner_name?.trim() || t("there"),
            bot: config.assistant_name.trim() || "Shiritai",
          })}
        </p>
      </div>
      <button className="ob-primary" onClick={() => w.go(2)}>
        {t("next")}
        <ArrowRight size={16} />
      </button>
    </section>
  );
}
function Explore({ finish }: { finish: (path?: string) => void }) {
  const { t } = useTranslation(["onboarding", "adapters"]);
  const [open, setOpen] = useState(-1);
  const items = [
    [MessagesSquare, "qq", "qqText", "channelsLink", "settings/channels"],
    [Brain, "memory", "memoryText", "modelsLink", "settings/models"],
    [Puzzle, "extras", "extrasText", "settingsLink", "settings/general"],
  ] as const;
  return (
    <section className="ob-single">
      <div className="ob-explore-heading">
        <h2>{t("title.explore")}</h2>
        <span className="pixel-avatar" data-clip="hop" aria-hidden="true" />
      </div>
      <p>{t("more")}</p>
      <div className="ob-accordion">
        {items.map(([Icon, label, body, link, path], i) => (
          <div key={label}>
            <button
              aria-expanded={open === i}
              aria-controls={"ob-more-" + i}
              onClick={() => setOpen(i === open ? -1 : i)}
            >
              <Icon size={18} />
              {t(label)}
              <ChevronDown size={16} />
            </button>
            <div
              className="ob-accordion-body"
              id={"ob-more-" + i}
              data-open={open === i}
              inert={open !== i}
            >
              <div>
                <p>{t(body)}</p>
                {label === "qq" && (
                  <a
                    className="ob-link"
                    href={QQ_CREATE_URL}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("adapters:qqSetup.create")}
                    <ArrowUpRight size={15} />
                  </a>
                )}
                <button className="ob-link" onClick={() => finish(path)}>
                  {t(link)}
                  <ArrowUpRight size={15} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
      <button className="ob-primary" onClick={() => finish()}>
        {t("finish")}
        <ArrowRight size={16} />
      </button>
    </section>
  );
}
export default function WizardDialog({
  initial,
  close,
}: {
  initial: ConfigSnapshot;
  close: (status: Status) => void;
}) {
  const { t } = useTranslation("onboarding");
  const { prefs } = useWorkspaceAppearance();
  const w = useOnboardingController(initial);
  const key = steps[w.step];
  const title = useRef<HTMLDivElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, [w.step]);
  function finish(path?: string) {
    close("completed");
    if (path && prefs?.webUi === "legacy") {
      window.dispatchEvent(
        new CustomEvent("onboarding:navigate", { detail: path }),
      );
    } else if (path) location.hash = "/" + path;
  }
  return (
    <Tooltip.Provider>
      <Dialog.Root
        open
        onOpenChange={(open) => {
          if (!open && !w.busy) close("dismissed");
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="ob-overlay" />
          <Dialog.Content
            className="ob-dialog"
            data-step={key}
            data-layout={
              w.step < 2 ? "compact" : w.step < 5 ? "wide" : "medium"
            }
            aria-describedby={undefined}
            onPointerDownOutside={(e) => e.preventDefault()}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              title.current?.focus();
            }}
          >
            <Dialog.Title className="sr-only">
              {t("name")} · {t(`stage.${key}`)}
            </Dialog.Title>
            <header className="ob-top">
              <div className="ob-progress" aria-hidden="true">
                {steps.map((s, i) => (
                  <i
                    key={s}
                    data-state={
                      i === w.step ? "active" : i < w.step ? "done" : "future"
                    }
                  />
                ))}
              </div>
              <button
                className="ob-icon"
                aria-label={t("later")}
                disabled={w.busy}
                onClick={() => close("dismissed")}
              >
                <X size={18} />
              </button>
            </header>
            {w.step > 0 && (
              <div className="ob-nav">
                <button
                  className="ob-link"
                  disabled={w.busy}
                  onClick={() => w.go(w.step - 1)}
                >
                  <ArrowLeft size={15} />
                  {t("back")}
                </button>
              </div>
            )}
            <div
              className="ob-stage"
              key={key}
              ref={title}
              tabIndex={-1}
              data-transition={w.direction}
            >
              {w.step === 0 && (
                <section className="ob-single ob-welcome">
                  <div className="ob-avatar">
                    <WelcomeAvatar />
                  </div>
                  <h2>{t("title.welcome")}</h2>
                  <p>{t("intro")}</p>
                  <div className="ob-tags">
                    <span>
                      <MessagesSquare />
                      {t("chatTag")}
                    </span>
                    <span>
                      <CalendarDays />
                      {t("toolTag")}
                    </span>
                    <span>
                      <Brain />
                      {t("memoryTag")}
                    </span>
                  </div>
                  <small>{t("estimate")}</small>
                  <button className="ob-primary" onClick={() => w.go(1)}>
                    {t("start")}
                    <ArrowRight size={16} />
                  </button>
                </section>
              )}
              {w.step === 1 && <Identity wizard={w} />}
              {w.step === 2 && (
                <ProviderStep key={w.providerIndex} wizard={w} />
              )}
              {w.step === 3 && <ModelsStep wizard={w} />}
              {w.step === 4 && <FirstChatStep wizard={w} />}
              {w.step === 5 && <Explore finish={finish} />}
            </div>
            <footer className="ob-footer">
              <span>{t(`stage.${key}`)}</span>
              <button
                className="ob-link"
                onClick={() =>
                  setUiLocale(currentLocale() === "en" ? "zh-CN" : "en")
                }
              >
                {LOCALE_NAMES[currentLocale() === "en" ? "zh-CN" : "en"]}
              </button>
              <span>{t("count", { step: w.step + 1 })}</span>
              <button
                className="ob-link"
                disabled={w.busy}
                onClick={() => close("dismissed")}
              >
                {t("later")}
              </button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </Tooltip.Provider>
  );
}
