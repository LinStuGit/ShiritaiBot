import { tx } from "../i18n";
import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";
import { Activity, CalendarDays, Library, Moon, Sun } from "lucide-react";
import type { Edition } from "../hooks/useAppearance";
import { BrandWordmark } from "./BrandWordmark";

export function WorkspaceWelcome({
  choose,
}: {
  choose: (edition: Edition) => Promise<void>;
}) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const { t } = useTranslation("shell");
  async function finish(value: Edition) {
    setBusy(true);
    try {
      await choose(value);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Overlay className="work-overlay" />
        <Dialog.Content
          className="work-dialog workspace-welcome"
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          <div className={"tour-art tour-step-" + step} aria-hidden="true">
            <div className="tour-window">
              <div className="tour-sidebar">
                <img src="/icon.png" alt="" />
                <Library />
                <CalendarDays />
                <Activity />
              </div>
              <div className="tour-thread">
                {step === 2 ? (
                  <div className="tour-theme">
                    <Sun />
                    <Moon />
                  </div>
                ) : (
                  <BrandWordmark />
                )}
                <i />
                <i />
                <i />
              </div>
            </div>
          </div>
          <div className="tour-body">
            <small>{step + 1} / 4</small>
            <Dialog.Title aria-live="polite">
              {tx("shell:workspace.tour." + step)}
            </Dialog.Title>
            <Dialog.Description>
              {tx("shell:workspace.detail." + step)}
            </Dialog.Description>
            <div className="tour-actions">
              {step > 0 && (
                <button disabled={busy} onClick={() => setStep(step - 1)}>
                  {t("workspace.prev")}
                </button>
              )}
              {step === 3 ? (
                <>
                  <button disabled={busy} onClick={() => void finish("legacy")}>
                    {t("workspace.useLegacy")}
                  </button>
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() => void finish("modern")}
                  >
                    {t("workspace.explore")}
                  </button>
                </>
              ) : (
                <button className="primary" onClick={() => setStep(step + 1)}>
                  {t("workspace.next")}
                </button>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
