import { useEffect, useState } from "react";
/** Hash routing keeps deep links working behind FastAPI's static file handler. */
export function useHashRoute(): string {
  const [hash, setHash] = useState(location.hash);

  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);

  return hash;
}
