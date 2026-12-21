import type { SiteStatus } from "./score";

const RESERVED_IG = new Set([
  "p", "reel", "reels", "explore", "stories", "accounts", "about", "developer", "legal", "direct", "tv", "web",
]);

/** Aceita apenas URLs de perfil do Instagram (https://instagram.com/usuario). Retorna forma canônica. */
export function canonicalInstagramProfile(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = String(input).trim();
  if (/^@?[a-z0-9._]{1,30}$/i.test(s) && !s.includes("/")) s = `https://www.instagram.com/${s.replace(/^@/, "")}/`;
  let url: URL;
  try {
    url = new URL(s.startsWith("http") ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  if (host !== "instagram.com" && host !== "www.instagram.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 1) return null;
  const user = parts[0];
  if (!/^[a-z0-9._]{1,30}$/i.test(user) || RESERVED_IG.has(user.toLowerCase())) return null;
  if (user.startsWith(".") || user.endsWith(".") || user.includes("..")) return null;
  return `https://www.instagram.com/${user.toLowerCase()}/`;
}

/** Domínios de exemplo que aparecem como "site" em cadastros mal preenchidos. */
const PLACEHOLDER_SITES = ["yourwebsite.com", "yoursite.com", "website.com", "example.com", "example.org", "seusite.com.br", "seusite.com", "meusite.com.br", "site.com", "site.com.br", "google.com", "none.com"];

/** true quando a URL é um domínio de exemplo/genérico, e não o site do negócio. */
export function isPlaceholderSite(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url.trim().startsWith("http") ? url.trim() : `https://${url.trim()}`).hostname.toLowerCase().replace(/^www\./, "");
    return PLACEHOLDER_SITES.includes(host);
  } catch {
    return false;
  }
}

const SOCIAL_OR_MARKETPLACE = [
  "instagram.com", "facebook.com", "fb.com", "m.facebook.com", "ifood.com.br", "linktr.ee", "linkr.bio",
  "wa.me", "whatsapp.com", "api.whatsapp.com", "tiktok.com", "aiqfome.com", "rappi.com.br", "goomer.app",
  "anota.ai", "beacons.ai", "ubereats.com", "99app.com", "taplink.cc", "bio.link",
];

export function classifyWebsite(url: string | null | undefined): SiteStatus {
  if (!url || !String(url).trim()) return "desconhecido";
  let host: string;
  try {
    const u = new URL(String(url).trim().startsWith("http") ? String(url).trim() : `https://${String(url).trim()}`);
    host = u.hostname.toLowerCase();
  } catch {
    return "desconhecido";
  }
  if (SOCIAL_OR_MARKETPLACE.some((d) => host === d || host.endsWith("." + d))) return "rede_social";
  return "site_proprio";
}

export function safeHttpUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  try {
    const u = new URL(String(input).trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}
