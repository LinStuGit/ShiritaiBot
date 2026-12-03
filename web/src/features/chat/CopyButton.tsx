import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "../../ui/workspace";
import { useNotice } from "../../hooks/useNotice";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation("chat");
  const { fail } = useNotice();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(text);
      else {
        const active = document.activeElement;
        const field = document.createElement("textarea");
        field.value = text;
        field.style.position = "fixed";
        document.body.append(field);
        try {
          field.select();
          if (!document.execCommand("copy")) throw new Error();
        } finally {
          field.remove();
          if (active instanceof HTMLElement)
            active.focus({ preventScroll: true });
        }
      }
      setCopied(true);
    } catch {
      fail(t("shell.copyFailed"));
    }
  }
  return (
    <IconButton
      label={copied ? t("shell.copied") : label}
      onClick={() => void copy()}
      onBlur={() => setCopied(false)}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </IconButton>
  );
}
