import { lookup } from "node:dns/promises";
import net from "node:net";

/** Bloqueia endereços privados, loopback, link-local, CGNAT, multicast, reservados e metadados de nuvem. */
export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return true;
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedIp(mapped[1]);
    if (/^(fc|fd)/.test(s)) return true; // ULA
    if (/^fe[89ab]/.test(s)) return true; // link-local
    if (/^ff/.test(s)) return true; // multicast
    if (s.startsWith("64:ff9b:")) return true;
    return false;
  }
  return true;
}

export class SafeFetchError extends Error {}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  resolve?: (host: string) => Promise<string[]>;
  fetchImpl?: typeof fetch;
}

async function defaultResolve(host: string): Promise<string[]> {
  const res = await lookup(host, { all: true, verbatim: true });
  return res.map((r) => r.address);
}

/**
 * GET seguro para páginas públicas: só HTTP/HTTPS, portas padrão, valida o IP de destino a cada salto
 * (inclusive redirecionamentos), timeout e limite de tamanho.
 * Observação: há uma janela de DNS rebinding entre a checagem e a conexão; mitigada pela checagem
 * por salto e pelas portas restritas. Ver README.
 */
export async function safeFetchText(inputUrl: string, opts: SafeFetchOptions = {}): Promise<{ url: string; text: string }> {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const maxBytes = opts.maxBytes ?? 512 * 1024;
  const maxRedirects = opts.maxRedirects ?? 3;
  const resolve = opts.resolve ?? defaultResolve;
  const doFetch = opts.fetchImpl ?? fetch;
  let url = new URL(inputUrl);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new SafeFetchError("Protocolo não permitido");
    if (url.username || url.password) throw new SafeFetchError("Credenciais na URL não são permitidas");
    if (url.port && !["80", "443"].includes(url.port)) throw new SafeFetchError("Porta não permitida");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
      throw new SafeFetchError("Destino bloqueado");
    }
    const ips = net.isIP(host) ? [host] : await resolve(host);
    if (!ips.length || ips.some(isBlockedIp)) throw new SafeFetchError("Destino bloqueado");

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Response;
    try {
      res = await doFetch(url, {
        redirect: "manual",
        signal: ctrl.signal,
        headers: { "user-agent": "PixelFormaCRM/1.0 (+verificacao de links publicos)", accept: "text/html" },
      });
    } catch (e) {
      clearTimeout(timer);
      throw new SafeFetchError(ctrl.signal.aborted ? "Tempo esgotado" : `Falha de rede: ${(e as Error).message}`);
    }
    if (res.status >= 300 && res.status < 400) {
      clearTimeout(timer);
      const loc = res.headers.get("location");
      if (!loc) throw new SafeFetchError("Redirecionamento sem destino");
      url = new URL(loc, url);
      continue;
    }
    if (!res.ok) {
      clearTimeout(timer);
      throw new SafeFetchError(`HTTP ${res.status}`);
    }
    const reader = res.body?.getReader();
    let received = 0;
    const chunks: Uint8Array[] = [];
    try {
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const room = maxBytes - received;
          if (value.byteLength >= room) {
            chunks.push(value.subarray(0, room)); // trunca no limite
            await reader.cancel();
            break;
          }
          received += value.byteLength;
          chunks.push(value);
        }
      }
    } finally {
      clearTimeout(timer);
    }
    const text = new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
    return { url: url.toString(), text };
  }
  throw new SafeFetchError("Redirecionamentos demais");
}

/** Extrai links de perfil do Instagram de um HTML (apenas hrefs). */
export function extractInstagramLinks(html: string): string[] {
  const out = new Set<string>();
  const re = /href\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (/instagram\.com/i.test(m[1])) out.add(m[1]);
  }
  return [...out];
}
