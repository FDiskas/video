import { ArrowLeft, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import {
  OWNER_TTL_DAYS,
  REPORT_TTL_DAYS,
  type SiteInfoResponse,
  VIDEO_TTL_DAYS,
} from "../../shared/types";
import { Button } from "../components/ui/button";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import { PRIVACY_DOCUMENTS, PRIVACY_LAST_UPDATED } from "../locales/privacy";

interface PrivacyPageProps {
  onBack: () => void;
}

const EMPTY_SITE_INFO: SiteInfoResponse = { operatorName: null, operatorEmail: null };

function useSiteInfo(): SiteInfoResponse {
  const [info, setInfo] = useState(EMPTY_SITE_INFO);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/site-info")
      .then((res) => (res.ok ? (res.json() as Promise<SiteInfoResponse>) : EMPTY_SITE_INFO))
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return info;
}

export function PrivacyPage({ onBack }: PrivacyPageProps) {
  const { t, language } = useI18n();
  const doc = PRIVACY_DOCUMENTS[language];
  const { operatorName, operatorEmail } = useSiteInfo();

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${doc.title} · ${t.appName}`;
    return () => {
      document.title = previousTitle;
    };
  }, [doc.title, t.appName]);

  const params = {
    operatorName: operatorName ?? doc.operatorMissing,
    operatorEmail: operatorEmail ?? doc.operatorMissing,
    seederDays: VIDEO_TTL_DAYS,
    ownerDays: OWNER_TTL_DAYS,
    reportDays: REPORT_TTL_DAYS,
  };
  const fill = (text: string) => withParams(text, params);

  return (
    <article className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <Button variant="ghost" size="sm" onClick={onBack} className="mb-6">
        <ArrowLeft className="size-4" />
        {t.backToGallery}
      </Button>

      <header className="mb-8 space-y-3">
        <div className="flex size-12 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <ShieldCheck className="size-6" />
        </div>
        <h1 className="font-display text-3xl font-bold">{doc.title}</h1>
        <p className="font-mono text-xs text-muted-foreground">
          {doc.updatedLabel}: <time dateTime={PRIVACY_LAST_UPDATED}>{PRIVACY_LAST_UPDATED}</time>
        </p>
        <p className="text-muted-foreground">{doc.intro}</p>
      </header>

      <nav
        aria-label={doc.contentsLabel}
        className="mb-10 rounded-xl border border-border bg-card p-5"
      >
        <h2 className="mb-3 text-sm font-semibold">{doc.contentsLabel}</h2>
        <ol className="grid gap-1.5 text-sm sm:grid-cols-2">
          {doc.sections.map((section) => (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                className="text-muted-foreground hover:text-foreground hover:underline"
              >
                {section.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="space-y-10">
        {doc.sections.map((section) => (
          <section key={section.id} id={section.id} className="scroll-mt-24 space-y-3">
            <h2 className="font-display text-xl font-bold">{section.title}</h2>
            {section.paragraphs?.map((paragraph) => (
              <p key={paragraph} className="leading-relaxed text-muted-foreground">
                {fill(paragraph)}
              </p>
            ))}
            {section.items && (
              <ul className="list-disc space-y-2 pl-5 leading-relaxed text-muted-foreground marker:text-primary">
                {section.items.map((item) => (
                  <li key={item}>{fill(item)}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </article>
  );
}
