import React, { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

type Theme = 'light' | 'dark';
const storageKey = 'interior-design-studio.theme';
const ThemeContext = createContext({ theme: 'light' as Theme, toggle: () => {} });
export const useStudioTheme = () => useContext(ThemeContext);

export function StudioThemeProvider({ children }: { children: React.ReactNode }) {
  // index.html restores the preference before the first paint.
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  );

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        setTheme(event.newValue === 'dark' ? 'dark' : 'light');
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // Keep the current tab usable when browser storage is disabled.
    }
  }

  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>;
}

export function ThemeToggle() {
  const { theme, toggle } = useStudioTheme();
  const dark = theme === 'dark';
  const label = dark ? '切換至暖白模式' : '切換至深色模式';
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={toggle}
      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tint/[0.06] text-body transition-colors hover:bg-tint/[0.12] hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
    >
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}
