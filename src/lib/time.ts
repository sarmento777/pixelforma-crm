/** Fora do render: compara uma data ISO com o instante atual. */
export function isOverdue(iso: string | null | undefined): boolean {
  return !!iso && new Date(iso).getTime() < Date.now();
}
