import {
  createContext,
  useContext,
  useCallback,
  useState,
  useMemo,
  useEffect,
  useLayoutEffect,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createClient, type ApiClient } from "../api/client";
import { LoginView } from "../components/LoginView";
import { useNotice } from "../hooks/useNotice";
const TOKEN_KEY = "shiritaibot-token";
const Auth = createContext<{
  client: ApiClient;
  token: string;
  logout: () => void;
} | null>(null);
export function useAuth() {
  const auth = useContext(Auth);
  if (!auth) throw new Error("Missing AuthProvider");
  return auth;
}
export function AuthProvider({ children }: { children: ReactNode }) {
  const { dismiss, fail } = useNotice();
  const cache = useQueryClient();
  const [linkToken, setLinkToken] = useState(() =>
    location.pathname === "/token"
      ? new URLSearchParams(location.hash.slice(1)).get("token")
      : null,
  );
  const [token, setToken] = useState<string | null>(() =>
    linkToken ? null : sessionStorage.getItem(TOKEN_KEY),
  );
  const authenticate = useCallback(
    (next: string) => {
      dismiss();
      sessionStorage.setItem(TOKEN_KEY, next);
      setToken(next);
    },
    [dismiss],
  );

  useLayoutEffect(() => {
    if (location.pathname === "/token") {
      history.replaceState(history.state, "", "/");
      if (linkToken) sessionStorage.removeItem(TOKEN_KEY);
    }
  }, [linkToken]);

  useEffect(() => {
    if (!linkToken) return;
    let active = true;
    void createClient(() => linkToken)
      .health()
      .then(() => {
        if (active) authenticate(linkToken);
      })
      .catch((error: unknown) => {
        if (active)
          fail(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (active) setLinkToken(null);
      });
    return () => {
      active = false;
    };
  }, [linkToken, authenticate, fail]);

  const client: ApiClient | null = useMemo(
    () => (token ? createClient(() => token) : null),
    [token],
  );

  const logout = useCallback(() => {
    dismiss();
    sessionStorage.removeItem(TOKEN_KEY);
    setToken(null);
    cache.clear();
  }, [cache, dismiss]);
  if (!client || !token)
    return (
      <LoginView
        authenticating={Boolean(linkToken)}
        onAuthenticated={authenticate}
        onError={fail}
      />
    );
  return (
    <Auth.Provider value={{ client, token, logout }}>{children}</Auth.Provider>
  );
}
