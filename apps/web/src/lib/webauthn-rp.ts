import { ROOT_DOMAIN, normalizeHost } from "./host-routing";

export function resolveWebAuthnRpId(hostname: string | null | undefined): string {
  const host = normalizeHost(hostname);
  if (!host) return "localhost";
  if (host === ROOT_DOMAIN || host.endsWith(`.${ROOT_DOMAIN}`)) {
    return ROOT_DOMAIN;
  }
  return host;
}
