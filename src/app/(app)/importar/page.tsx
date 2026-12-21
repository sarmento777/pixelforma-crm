import { PageHeader } from "@/components/ui";
import { requireCtx } from "@/lib/server/session";
import { ImportWizard } from "./wizard";

export default async function ImportPage() {
  await requireCtx();
  return (
    <>
      <PageHeader title="Importar leads" description="Envie um CSV ou uma planilha Excel (.xlsx). Prévia, mapeamento de colunas e relatório de linhas rejeitadas. Tudo é lido como texto: zeros à esquerda, acentos e telefones são preservados." />
      <ImportWizard />
    </>
  );
}
