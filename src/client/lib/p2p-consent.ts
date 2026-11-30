import { useState } from "react";

const CONSENT_STORAGE_KEY = "video.p2pConsent";

function readConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** True when this browser already agreed to join swarms; background seeding needs it too. */
export function hasP2pConsent(): boolean {
  return readConsent();
}

function saveConsent(): void {
  try {
    localStorage.setItem(CONSENT_STORAGE_KEY, "1");
  } catch {
    // The choice holds for this page view; the next visit asks again.
  }
}

/**
 * The viewer must agree before the browser joins a swarm, because the other peers then see
 * the viewer's IP address. The choice is remembered in this browser.
 */
export function useP2pConsent(): { given: boolean; give: () => void } {
  const [given, setGiven] = useState(readConsent);
  const give = () => {
    saveConsent();
    setGiven(true);
  };
  return { given, give };
}
