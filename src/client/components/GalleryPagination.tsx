import { ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "../i18n/context";
import { withParams } from "../i18n/translate";
import { visiblePageLinks } from "../lib/pagination";
import { Button } from "./ui/button";

interface GalleryPaginationProps {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
}

export function GalleryPagination({ page, pageCount, onPageChange }: GalleryPaginationProps) {
  const { t } = useI18n();
  if (pageCount <= 1) return null;

  return (
    <nav
      aria-label={t.paginationLabel}
      className="mt-8 flex flex-wrap items-center justify-center gap-1.5"
    >
      <Button
        variant="outline"
        size="icon"
        disabled={page === 1}
        onClick={() => onPageChange(page - 1)}
        aria-label={t.paginationPrevious}
      >
        <ChevronLeft />
      </Button>

      {visiblePageLinks(page, pageCount).map((link, index) =>
        link === "gap" ? (
          <span
            key={`gap-${index}`}
            className="px-1.5 font-mono text-sm text-muted-foreground"
            aria-hidden="true"
          >
            …
          </span>
        ) : (
          <Button
            key={link}
            variant={link === page ? "default" : "outline"}
            size="icon"
            className="font-mono"
            onClick={() => onPageChange(link)}
            aria-label={withParams(t.paginationPage, { page: link })}
            aria-current={link === page ? "page" : undefined}
          >
            {link}
          </Button>
        ),
      )}

      <Button
        variant="outline"
        size="icon"
        disabled={page === pageCount}
        onClick={() => onPageChange(page + 1)}
        aria-label={t.paginationNext}
      >
        <ChevronRight />
      </Button>
    </nav>
  );
}
