"use client";

import { Button, Notice } from "@/components/ui";

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg space-y-3 py-10">
      <Notice tone="danger" title="Algo deu errado">
        Não foi possível carregar esta página. Se uma integração estiver indisponível, o restante do CRM continua funcionando.
      </Notice>
      <Button onClick={reset}>Tentar novamente</Button>
    </div>
  );
}
