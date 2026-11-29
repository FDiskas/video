import { Moon, Radio, Sun, Upload } from "lucide-react";
import { useI18n } from "../i18n/context";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

interface HeaderProps {
  activeSeedCount: number;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onNavigateHome: () => void;
  onOpenUpload: () => void;
  onOpenMySeeds: () => void;
}

export function Header({
  activeSeedCount,
  theme,
  onToggleTheme,
  onNavigateHome,
  onOpenUpload,
  onOpenMySeeds,
}: HeaderProps) {
  const { language, setLanguage, t } = useI18n();

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-background/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <button
          type="button"
          onClick={onNavigateHome}
          className="flex items-center gap-2.5 text-left cursor-pointer group"
        >
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-md shadow-primary/25 transition-transform group-hover:scale-105">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="size-5"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polygon points="8 6 18 12 8 18 8 6" fill="currentColor" />
              <path d="M4 4a11 11 0 0 0 0 16" />
              <path d="M20 4a11 11 0 0 1 0 16" />
            </svg>
          </div>
          <div>
            <span className="font-display text-lg font-extrabold tracking-tight text-foreground">
              {t.appName}
            </span>
            <span className="ml-2 hidden rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-primary sm:inline-block">
              P2P
            </span>
          </div>
        </button>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onOpenMySeeds} className="gap-1.5">
            <Radio className="size-3.5 text-emerald-500" />
            <span className="hidden sm:inline">{t.navMySeeds}</span>
            {activeSeedCount > 0 && (
              <Badge variant="live" className="px-1.5 py-0 text-[10px]">
                {activeSeedCount}
              </Badge>
            )}
          </Button>

          <Button size="sm" onClick={onOpenUpload} className="gap-1.5 font-semibold">
            <Upload className="size-3.5" />
            <span>{t.navUpload}</span>
          </Button>

          <div className="flex items-center rounded-lg border border-border bg-secondary/60 p-0.5 font-mono text-xs">
            <button
              type="button"
              onClick={() => setLanguage("lt")}
              className={`rounded-md px-2 py-1 cursor-pointer transition-colors ${
                language === "lt"
                  ? "bg-background font-semibold text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              LT
            </button>
            <button
              type="button"
              onClick={() => setLanguage("en")}
              className={`rounded-md px-2 py-1 cursor-pointer transition-colors ${
                language === "en"
                  ? "bg-background font-semibold text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              EN
            </button>
          </div>

          <Button
            variant="ghost"
            size="icon"
            onClick={onToggleTheme}
            title={theme === "dark" ? t.themeLight : t.themeDark}
          >
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
        </div>
      </div>
    </header>
  );
}
