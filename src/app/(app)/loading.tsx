export default function Loading() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Carregando">
      <div className="h-6 w-48 animate-pulse rounded bg-sunken" />
      <div className="h-24 animate-pulse rounded-lg bg-sunken" />
      <div className="h-64 animate-pulse rounded-lg bg-sunken" />
    </div>
  );
}
