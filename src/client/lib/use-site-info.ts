import { useEffect, useState } from "react";
import type { SiteInfoResponse } from "../../shared/types";

const EMPTY_SITE_INFO: SiteInfoResponse = { operatorName: null, operatorEmail: null };

/** The operator data from the server config; empty until it arrives or when the call fails. */
export function useSiteInfo(): SiteInfoResponse {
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
