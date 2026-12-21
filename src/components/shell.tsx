"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { BarChart3, Columns3, FileUp, LogOut, Moon, Radar, Settings, Sun, Table2 } from "lucide-react";
import { cn } from "./ui";

const NAV = [
  { href: "/", label: "Painel", icon: BarChart3 },
  { href: "/leads", label: "Leads", icon: Table2 },
  { href: "/pipeline", label: "Pipeline", icon: Columns3 },
  { href: "/descoberta", label: "Descoberta", icon: Radar },
  { href: "/importar", label: "Importar leads", icon: FileUp },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
];

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setMounted(true), []);
  const dark = mounted && resolvedTheme === "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? "light" : "dark")}
      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-sunken hover:text-fg"
      aria-label={dark ? "Usar tema claro" : "Usar tema escuro"}
    >
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

export function Shell({ label, localMode, localSeed, logout, children }: { label: string; localMode: boolean; localSeed: boolean; logout: () => Promise<void>; children: React.ReactNode }) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[216px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-border bg-panel md:flex">
        <div className="px-4 pb-3 pt-4">
          <p className="text-[14px] font-semibold tracking-tight">
            PixelForma<span className="text-accent">®</span>
          </p>
          <p className="truncate text-[11.5px] text-muted" title={label}>
            {label}
          </p>
        </div>
        <nav className="flex-1 space-y-0.5 px-2" aria-label="Principal">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active(n.href) ? "page" : undefined}
              className={cn(
                "flex h-8 items-center gap-2 rounded-md px-2.5 text-[13px] text-muted hover:bg-sunken hover:text-fg",
                active(n.href) && "bg-sunken font-medium text-fg",
              )}
            >
              <n.icon className="size-4" />
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="space-y-2 border-t border-border p-3">
          {localMode ? (
            <p className="rounded-md bg-info-soft px-2 py-1.5 text-[11.5px] text-info">{localSeed ? "Modo local: dados fictícios e respostas simuladas" : "Modo local: dados salvos só neste computador"}</p>
          ) : null}
          <div className="flex items-center justify-between">
            <form action={logout}>
              <button type="submit" className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] text-muted hover:bg-sunken hover:text-fg">
                <LogOut className="size-3.5" /> Sair
              </button>
            </form>
            <ThemeToggle />
          </div>
        </div>
      </aside>

      {/* Celular: barra superior + navegação inferior */}
      <header className="sticky top-0 z-20 flex h-12 items-center justify-between border-b border-border bg-panel/95 px-4 backdrop-blur md:hidden">
        <p className="text-[14px] font-semibold">
          PixelForma<span className="text-accent">®</span>
        </p>
        <div className="flex items-center gap-1">
          {localMode && localSeed ? <span className="rounded bg-info-soft px-1.5 py-0.5 text-[11px] text-info">Simulado</span> : null}
          <ThemeToggle />
        </div>
      </header>

      <main className="min-w-0 px-4 pb-24 pt-5 md:px-8 md:pb-10 md:pt-7">{children}</main>

      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-border bg-panel md:hidden" aria-label="Navegação móvel">
        {NAV.slice(0, 5).map((n) => (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active(n.href) ? "page" : undefined}
            className={cn("flex h-14 flex-col items-center justify-center gap-0.5 text-[10.5px] text-muted", active(n.href) && "text-accent")}
          >
            <n.icon className="size-4.5" />
            {n.label.split(" ")[0]}
          </Link>
        ))}
      </nav>
    </div>
  );
}
