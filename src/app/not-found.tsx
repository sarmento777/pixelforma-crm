import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-2 p-6 text-center">
      <p className="text-[15px] font-semibold">Não encontrado</p>
      <p className="text-[13px] text-muted">O item não existe ou pertence a outra conta.</p>
      <Link href="/" className="text-[13px] text-accent hover:underline">Voltar ao painel</Link>
    </main>
  );
}
