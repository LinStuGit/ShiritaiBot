import * as Dialog from "@radix-ui/react-dialog";
import { Folder, Globe, Terminal, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { PermissionPreset } from "../api/types";
import "./full-access.css";

export function useFullAccessConfirmation(
  scope: string,
  apply: (value: PermissionPreset) => void,
) {
  const { t } = useTranslation(["permissions", "common"]);
  const [pending, setPending] = useState<string | null>(null);
  function selectPreset(value: PermissionPreset) {
    if (value === "full_access") setPending(scope);
    else apply(value);
  }
  const warningDialog = (
    <Dialog.Root
      open={pending === scope}
      onOpenChange={(open) => {
        if (!open) setPending(null);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="work-overlay" />
        <Dialog.Content
          className="work-dialog full-access-dialog"
          role="alertdialog"
        >
          <Dialog.Title>
            <TriangleAlert size={20} />
            {t("fullAccessWarning.title")}
          </Dialog.Title>
          <Dialog.Description>
            {t("fullAccessWarning.description")}
          </Dialog.Description>
          <ul>
            {(
              [
                [Folder, "files"],
                [Terminal, "terminal"],
                [Globe, "network"],
              ] as const
            ).map(([Icon, key]) => (
              <li key={key}>
                <Icon size={20} />
                <div>
                  <strong>{t(`fullAccessWarning.${key}`)}</strong>
                  <small>{t(`fullAccessWarning.${key}Hint`)}</small>
                </div>
              </li>
            ))}
          </ul>
          <p>{t("fullAccessWarning.risk")}</p>
          <footer>
            <Dialog.Close asChild>
              <button type="button">{t("common:cancel")}</button>
            </Dialog.Close>
            <button
              type="button"
              onClick={() => {
                setPending(null);
                apply("full_access");
              }}
            >
              {t("fullAccessWarning.confirm")}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
  return { selectPreset, warningDialog };
}
