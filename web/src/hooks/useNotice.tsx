import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { Toast } from "../components/Toast";
import type { NoticeTone } from "../components/Toast";
import { AnimatedItems } from "../ui/AnimatedItems";

export interface Notice {
  id: number;
  text: string;
  tone: NoticeTone;
}

const SUCCESS_TIMEOUT = 5000;

const NoticeContext = createContext<{
  succeed: (text: string) => void;
  fail: (text: string) => void;
  warn: (text: string) => void;
  dismiss: () => void;
} | null>(null);

export function NoticeProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const nextId = useRef(0);

  useEffect(() => {
    if (!notice || notice.tone !== "success") return;
    const timer = setTimeout(() => setNotice(null), SUCCESS_TIMEOUT);
    return () => clearTimeout(timer);
  }, [notice]);

  const succeed = useCallback((text: string) => {
    setNotice({ id: ++nextId.current, text, tone: "success" });
  }, []);

  const fail = useCallback((text: string) => {
    setNotice({ id: ++nextId.current, text, tone: "error" });
  }, []);

  const warn = useCallback((text: string) => {
    setNotice({ id: ++nextId.current, text, tone: "warning" });
  }, []);

  const dismiss = useCallback(() => setNotice(null), []);

  return (
    <NoticeContext.Provider value={{ succeed, fail, warn, dismiss }}>
      {children}
      <AnimatedItems items={notice ? [notice] : []}>
        {(item, leaving, ref) => (
          <Toast
            rootRef={ref}
            leaving={leaving}
            message={item.text}
            tone={item.tone}
            onDismiss={dismiss}
          />
        )}
      </AnimatedItems>
    </NoticeContext.Provider>
  );
}

export function useNotice() {
  const context = useContext(NoticeContext);
  if (!context) throw new Error("useNotice requires NoticeProvider");
  return context;
}
