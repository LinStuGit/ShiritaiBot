import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, EyeOff, X } from "lucide-react";
import { isSecretRef } from "../lib/utils";
import { IconButton } from "./workspace";

export function SecretControl({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const saved = isSecretRef(value);
  return (
    <div className="settings-secret">
      <input
        className="min-w-0 flex-1"
        type={visible ? "text" : "password"}
        autoComplete="new-password"
        aria-label={label}
        value={saved ? "" : value}
        placeholder={
          saved ? t("secret.saved") : (placeholder ?? t("secret.empty"))
        }
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="secret-buttons">
        <IconButton
          label={t(visible ? "secret.hide" : "secret.show")}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff size={15} /> : <Eye size={15} />}
        </IconButton>
        {value && (
          <IconButton label={t("secret.clear")} onClick={() => onChange("")}>
            <X size={15} />
          </IconButton>
        )}
      </span>
    </div>
  );
}
