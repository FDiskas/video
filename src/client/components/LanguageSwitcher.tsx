import { useI18n } from "../i18n/context";
import type { LanguageCode } from "../i18n/translate";
import { cn } from "../lib/utils";

const LANGUAGES: readonly LanguageCode[] = ["lt", "en"];

interface LanguageSwitcherProps {
  className?: string;
}

export function LanguageSwitcher({ className }: LanguageSwitcherProps) {
  const { language, setLanguage, t } = useI18n();

  return (
    <fieldset
      aria-label={t.languageLabel}
      className={cn(
        "flex items-center rounded-lg border border-border bg-secondary/60 p-0.5 font-mono text-xs",
        className,
      )}
    >
      {LANGUAGES.map((code) => (
        <button
          key={code}
          type="button"
          aria-pressed={language === code}
          onClick={() => setLanguage(code)}
          className={cn(
            "rounded-md px-2 py-1 uppercase cursor-pointer transition-colors",
            language === code
              ? "bg-background font-semibold text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {code}
        </button>
      ))}
    </fieldset>
  );
}
