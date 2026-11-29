import type { Branding, Membership } from "./types";

const CURRENT_KEY = "pov-current-church";
const PENDING_KEY = "pov-pending-church-slug";

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } };

/** Remembers which church this browser last looked at. */
export const rememberChurch = (id: string) => set(CURRENT_KEY, id);

/** The church to show: the one already chosen, else the last one used here, else the first. */
export function pickCurrentChurch(ms: Membership[], chosen: string | null): Membership | null {
  return ms.find((m) => m.church.id === chosen) ?? ms.find((m) => m.church.id === get(CURRENT_KEY)) ?? ms[0] ?? null;
}

/**
 * A church link looks like  https://site/#/c/st-marys . We keep the slug in this browser while the person
 * signs in (the email link brings them back here), then join that church.
 */
export function readChurchLink(): string | null {
  const m = /^#\/c\/([a-z0-9-]+)/i.exec(window.location.hash);
  if (m) set(PENDING_KEY, m[1].toLowerCase());
  return get(PENDING_KEY);
}
export const clearChurchLink = () => set(PENDING_KEY, null);
export const setPendingChurch = (slug: string) => set(PENDING_KEY, slug);

export const churchLink = (slug: string) => `${window.location.origin}${window.location.pathname}#/c/${slug}`;

const LAST_LOOK_KEY = "pov-last-church-look";

/**
 * The church this browser last used, with its public look (name, colors, logo: what its sign-in page shows
 * anyway). Kept after signing out, so the sign-in and loading screens show that church's look instead of the
 * app's default purple until it's known who is signing in.
 */
export interface LastChurchLook extends Branding { slug: string }

export function rememberChurchLook(c: LastChurchLook) {
  const look: LastChurchLook = {
    slug: c.slug, org_name: c.org_name, app_title: c.app_title, tagline: c.tagline,
    primary_color: c.primary_color, accent_color: c.accent_color, logo: c.logo,
  };
  const json = JSON.stringify(look);
  if (get(LAST_LOOK_KEY) === json) return;
  set(LAST_LOOK_KEY, json);
  // A big logo may not fit in this browser's storage: keep the rest of the look without it.
  if (get(LAST_LOOK_KEY) !== json) set(LAST_LOOK_KEY, JSON.stringify({ ...look, logo: "" }));
}

export function lastChurchLook(): LastChurchLook | null {
  try {
    const v = JSON.parse(get(LAST_LOOK_KEY) ?? "null") as Partial<LastChurchLook> | null;
    if (!v || typeof v.slug !== "string" || typeof v.primary_color !== "string" || typeof v.accent_color !== "string") return null;
    return {
      slug: v.slug, org_name: String(v.org_name ?? ""), app_title: String(v.app_title ?? ""), tagline: String(v.tagline ?? ""),
      primary_color: v.primary_color, accent_color: v.accent_color, logo: typeof v.logo === "string" ? v.logo : "",
    };
  } catch { return null; }
}
export const forgetChurchLook = () => set(LAST_LOOK_KEY, null);
