import { Github, ShieldCheck } from "lucide-react";
import type { MouseEvent } from "react";
import { useI18n } from "../i18n/context";
import { LanguageSwitcher } from "./LanguageSwitcher";

const REPOSITORY_URL = "https://github.com/FDiskas/video";
const PRIVACY_PATH = "/privacy";

interface FooterProps {
  onOpenPrivacy: () => void;
}

export function Footer({ onOpenPrivacy }: FooterProps) {
  const { t } = useI18n();

  const openPrivacy = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    onOpenPrivacy();
  };

  return (
    <footer className="mt-12 border-t border-border/80">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-6 text-sm text-muted-foreground sm:flex-row sm:px-6">
        <p>
          <span className="font-display font-semibold text-foreground">{t.appName}</span>
          <span className="mx-2" aria-hidden="true">
            ·
          </span>
          {t.footerOpenSource}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <LanguageSwitcher className="sm:hidden" />
          <a
            href={PRIVACY_PATH}
            onClick={openPrivacy}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors hover:text-foreground"
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
            {t.footerPrivacy}
          </a>
          <a
            href={REPOSITORY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors hover:text-foreground"
          >
            <Github className="size-4" aria-hidden="true" />
            {t.footerSourceCode}
          </a>
        </div>
      </div>
    </footer>
  );
}
