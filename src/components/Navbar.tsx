"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { FileAudio, History, Moon, Radio, Settings, Sun } from "lucide-react";

export function Navbar({ demoMode }: { demoMode?: boolean }) {
  const pathname = usePathname();
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem("callnotes-theme");
    const prefersDark =
      saved === "dark" ||
      (!saved && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    setDark(prefersDark);
    document.documentElement.classList.toggle("dark", prefersDark);
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    localStorage.setItem("callnotes-theme", next ? "dark" : "light");
    document.documentElement.classList.toggle("dark", next);
  };

  const navLinkClass = (href: string) => {
    const active = pathname === href || (href !== "/" && pathname?.startsWith(href));
    return `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
      active
        ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
        : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
    }`;
  };

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/85 print:hidden">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-5">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
              <FileAudio className="h-4 w-4" />
            </span>
            <span className="text-base text-slate-900 dark:text-white">CallNotes</span>
          </Link>

          <nav className="hidden items-center gap-1 sm:flex" aria-label="Main navigation">
            <Link href="/" className={navLinkClass("/")}>
              <Radio className="h-4 w-4" />
              Record
            </Link>
            <Link href="/meetings" className={navLinkClass("/meetings")}>
              <History className="h-4 w-4" />
              Meetings
            </Link>
            <Link href="/settings" className={navLinkClass("/settings")}>
              <Settings className="h-4 w-4" />
              Settings
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {demoMode && (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-300">
              Demo Mode
            </span>
          )}
          <div className="flex items-center gap-1 sm:hidden">
            <Link href="/meetings" className="rounded-lg p-2 text-slate-600 dark:text-slate-300" aria-label="Meetings">
              <History className="h-4 w-4" />
            </Link>
            <Link href="/settings" className="rounded-lg p-2 text-slate-600 dark:text-slate-300" aria-label="Settings">
              <Settings className="h-4 w-4" />
            </Link>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </header>
  );
}
