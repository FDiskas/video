/** Headers for every response: no MIME sniffing, no framing, no referrer, isolated window. */
export const BASE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

/**
 * Policy for HTML pages. `style-src 'unsafe-inline'` is needed by Radix (it injects a
 * <style> element for scroll locking); scripts are limited to the bundled files.
 */
export function contentSecurityPolicy(): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

export function documentHeaders(): Record<string, string> {
  return {
    ...BASE_SECURITY_HEADERS,
    "Content-Security-Policy": contentSecurityPolicy(),
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-cache",
  };
}

interface ResponseOptions {
  status?: number;
  headers?: Record<string, string>;
}

export function jsonResponse(
  body: unknown,
  { status = 200, headers = {} }: ResponseOptions = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...BASE_SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      ...headers,
    },
  });
}

export function errorResponse(status: number, error: string): Response {
  return jsonResponse({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export function binaryResponse(
  body: BodyInit,
  contentType: string,
  headers: Record<string, string> = {},
): Response {
  return new Response(body, {
    headers: { ...BASE_SECURITY_HEADERS, "Content-Type": contentType, ...headers },
  });
}

export function textResponse(text: string, status: number): Response {
  return new Response(text, {
    status,
    headers: { ...BASE_SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
  });
}
