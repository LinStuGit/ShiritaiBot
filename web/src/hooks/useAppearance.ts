import { useEffect, useLayoutEffect, useState } from "react";
import {
  desktop,
  type DesktopPreferences,
} from "../components/DesktopTitleBar";

export type Edition = "modern" | "legacy";
export type Theme = DesktopPreferences["theme"];
type Appearance = Pick<DesktopPreferences, "webUi" | "theme">;

function browserAppearance(): Appearance {
  const edition = localStorage.getItem("shiritaibot-web-ui");
  const theme = localStorage.getItem("shiritaibot-theme");
  return {
    webUi: edition === "legacy" || edition === "modern" ? edition : "welcome",
    theme: theme === "dark" || theme === "light" ? theme : "system",
  };
}

export function useAppearance(
  onError: (message: string) => void,
  authenticated: boolean,
) {
  const [prefs, setPrefs] = useState<Appearance | null>(() =>
    desktop ? null : browserAppearance(),
  );
  useEffect(() => {
    if (!desktop || !authenticated) return;
    let active = true;
    desktop
      .preferences()
      .then((value) => {
        if (!value) throw new Error("Desktop preferences are unavailable");
        if (active) setPrefs(value);
      })
      .catch((error) => {
        if (active) {
          onError(String(error));
          setPrefs(browserAppearance());
        }
      });
    return () => {
      active = false;
    };
  }, [authenticated, onError]);

  useLayoutEffect(() => {
    if (!authenticated || !prefs || prefs.webUi === "legacy") return;
    const root = document.documentElement;
    const system = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      // Settle theme colors in the same paint, including controls mid-hover.
      root.dataset.themeChanging = "";
      root.dataset.workspaceTheme =
        prefs.theme === "system"
          ? system.matches
            ? "dark"
            : "light"
          : prefs.theme;
      void root.offsetWidth;
      delete root.dataset.themeChanging;
    };
    apply();
    system.addEventListener("change", apply);
    return () => {
      delete root.dataset.workspaceTheme;
      system.removeEventListener("change", apply);
    };
  }, [prefs, authenticated]);

  async function change<K extends keyof Appearance>(
    key: K,
    value: DesktopPreferences[K],
  ) {
    try {
      if (desktop) {
        const saved = await desktop.savePreference(key, value);
        if (!saved || saved[key] !== value)
          throw new Error("Desktop preference could not be saved");
      } else
        localStorage.setItem(
          key === "webUi" ? "shiritaibot-web-ui" : "shiritaibot-theme",
          value,
        );
      setPrefs((prev) => prev && { ...prev, [key]: value });
      return true;
    } catch (error) {
      onError(String(error));
      return false;
    }
  }
  return { prefs, change };
}
