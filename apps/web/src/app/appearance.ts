import { useEffect, useLayoutEffect, useState } from "react";

const preferenceKey = "notebook.appearance";

function preferenceFrom(value: string | null) {
  return value === "light" || value === "dark" ? value : "system";
}

function readPreference() {
  try {
    return preferenceFrom(localStorage.getItem(preferenceKey));
  } catch {
    return "system";
  }
}

export function useAppearance() {
  const [preference, setPreference] = useState(readPreference);

  useLayoutEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const root = document.documentElement;
    const apply = () => {
      const system = media.matches ? "dark" : "light";
      root.dataset.theme = preference === "system" ? system : preference;
      const background = getComputedStyle(root).getPropertyValue("--bg").trim();
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", background);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [preference]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (
        event.storageArea === localStorage &&
        (event.key === preferenceKey || event.key === null)
      ) {
        setPreference(readPreference());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function choose(value: string) {
    const next = preferenceFrom(value);
    setPreference(next);
    try {
      localStorage.setItem(preferenceKey, next);
    } catch {
      // The selected appearance still applies for the current session.
    }
  }

  return { preference, choose };
}
