import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export interface NormalizedPhone {
  raw: string;
  e164: string | null;
  isMobile: boolean | null;
  valid: boolean;
}

/** Normaliza telefones brasileiros para E.164 preservando o valor original. */
export function normalizeBrPhone(raw: string | null | undefined): NormalizedPhone | null {
  if (raw === null || raw === undefined) return null;
  const original = String(raw).trim();
  if (!original) return null;
  const parsed = parsePhoneNumberFromString(original, "BR");
  if (!parsed || !parsed.isValid()) return { raw: original, e164: null, isMobile: null, valid: false };
  const type = parsed.getType();
  const isMobile = type === "MOBILE" ? true : type === "FIXED_LINE" ? false : null;
  return { raw: original, e164: parsed.number, isMobile, valid: true };
}

/** wa.me exige apenas dígitos, sem "+". */
export function waMeUrl(e164: string, text: string): string {
  const digits = e164.replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function formatBrPhone(e164: string | null): string {
  if (!e164) return "";
  const p = parsePhoneNumberFromString(e164);
  return p ? p.formatNational() : e164;
}
