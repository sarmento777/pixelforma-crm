"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export interface Pin {
  id: string;
  name: string;
  lat: number;
  lng: number;
  score: number;
  band: string;
  fromPlaces: boolean;
}

const COLORS: Record<string, string> = { quente: "#d9480f", morno: "#ca8a04", frio: "#64748b" };

declare global {
  interface Window {
    google?: { maps: { Map: new (el: HTMLElement, o: object) => unknown; Marker: new (o: object) => { addListener: (e: string, f: () => void) => void }; LatLngBounds: new () => { extend: (p: object) => void }; SymbolPath: { CIRCLE: number } } };
  }
}

function GoogleMap({ pins, apiKey }: { pins: Pin[]; apiKey: string }) {
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const init = () => {
      const g = window.google;
      if (!g || !ref.current) return;
      const map = new g.maps.Map(ref.current, { center: { lat: -15.8, lng: -47.9 }, zoom: 4, mapTypeControl: false, streetViewControl: false });
      const bounds = new g.maps.LatLngBounds();
      for (const p of pins) {
        const m = new g.maps.Marker({
          map, position: { lat: p.lat, lng: p.lng }, title: `${p.name} — ${p.score}`,
          icon: { path: g.maps.SymbolPath.CIRCLE, scale: 6 + p.score / 20, fillColor: COLORS[p.band], fillOpacity: 0.9, strokeColor: "#fff", strokeWeight: 1 },
        });
        m.addListener("click", () => router.push(`/leads/${p.id}`));
        bounds.extend({ lat: p.lat, lng: p.lng });
      }
      if (pins.length) (map as { fitBounds: (b: object) => void }).fitBounds(bounds);
    };
    if (window.google?.maps) return init();
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&language=pt-BR&region=BR`;
    s.async = true;
    s.onload = init;
    s.onerror = () => setError(true);
    document.head.appendChild(s);
  }, [pins, apiKey, router]);
  if (error) return <p className="p-4 text-[12.5px] text-muted">Não foi possível carregar o Google Maps.</p>;
  return <div ref={ref} className="h-72 w-full rounded-b-lg" role="region" aria-label="Mapa de leads por score" />;
}

/** Prévia esquemática (sem mapa base). Usada só para pins que NÃO vêm do Places. */
function Schematic({ pins }: { pins: Pin[] }) {
  const lats = pins.map((p) => p.lat);
  const lngs = pins.map((p) => p.lng);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const pad = 0.5;
  const x = (lng: number) => 20 + ((lng - minLng + pad) / (maxLng - minLng + 2 * pad)) * 560;
  const y = (lat: number) => 20 + (1 - (lat - minLat + pad) / (maxLat - minLat + 2 * pad)) * 240;
  return (
    <div className="p-3">
      <svg viewBox="0 0 600 280" className="h-72 w-full rounded-md bg-sunken" role="img" aria-label="Distribuição esquemática dos leads por score">
        {pins.map((p) => (
          <Link key={p.id} href={`/leads/${p.id}`}>
            <circle cx={x(p.lng)} cy={y(p.lat)} r={5 + p.score / 25} fill={COLORS[p.band]} fillOpacity={0.85} stroke="white" strokeWidth={1}>
              <title>{`${p.name} — score ${p.score} (${p.band})`}</title>
            </circle>
          </Link>
        ))}
      </svg>
      <p className="mt-2 text-[11.5px] text-faint">Prévia esquemática por coordenadas, sem mapa base. Configure uma chave do Google Maps para o mapa completo.</p>
    </div>
  );
}

export function MapPanel({ pins, apiKey, placesDisplayAllowed }: { pins: Pin[]; apiKey: string; placesDisplayAllowed: boolean }) {
  const allowed = pins.filter((p) => !p.fromPlaces || (placesDisplayAllowed && !!apiKey));
  const hidden = pins.length - allowed.length;
  if (!allowed.length) {
    return <p className="p-4 text-[12.5px] text-muted">{pins.length ? "Há leads com coordenadas do Google Places, que só podem ser exibidas em um Google Map. Configure NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY." : "Nenhum lead com coordenadas ainda."}</p>;
  }
  return (
    <div>
      {apiKey ? <GoogleMap pins={allowed} apiKey={apiKey} /> : <Schematic pins={allowed} />}
      {hidden ? <p className="px-4 pb-3 text-[11.5px] text-faint">{hidden} pin(s) do Google Places ocultos: exibição requer Google Maps.</p> : null}
    </div>
  );
}
