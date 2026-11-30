import { Flag, Github, type LucideIcon, ScrollText, ShieldCheck } from "lucide-react";
import type { MouseEvent } from "react";
import { useI18n } from "../i18n/context";
import { LanguageSwitcher } from "./LanguageSwitcher";

const REPOSITORY_URL = "https://github.com/FDiskas/video";
const PRIVACY_PATH = "/privacy";

/** Section ids of the privacy page (see src/client/locales/privacy.ts). */
export type PrivacySection = "rules" | "report";

interface FooterProps {
  onOpenPrivacy: (section?: PrivacySection) => void;
}

const LINK_CLASS =
  "inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors hover:text-foreground";

interface PrivacyLinkProps {
  section?: PrivacySection;
  icon: LucideIcon;
  label: string;
  onOpen: FooterProps["onOpenPrivacy"];
}

function PrivacyLink({ section, icon: Icon, label, onOpen }: PrivacyLinkProps) {
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    onOpen(section);
  };
  return (
    <a
      href={section ? `${PRIVACY_PATH}#${section}` : PRIVACY_PATH}
      onClick={open}
      className={LINK_CLASS}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
    </a>
  );
}

export function Footer({ onOpenPrivacy }: FooterProps) {
  const { t } = useI18n();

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
        <nav className="flex flex-wrap items-center justify-center gap-2">
          <LanguageSwitcher className="sm:hidden" />
          <PrivacyLink icon={ShieldCheck} label={t.footerPrivacy} onOpen={onOpenPrivacy} />
          <PrivacyLink
            section="rules"
            icon={ScrollText}
            label={t.footerRules}
            onOpen={onOpenPrivacy}
          />
          <PrivacyLink section="report" icon={Flag} label={t.footerReport} onOpen={onOpenPrivacy} />
          <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
            <Github className="size-4" aria-hidden="true" />
            {t.footerSourceCode}
          </a>
        </nav>
      </div>
    </footer>
  );
}
