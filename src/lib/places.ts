/** The places of the bar (GEN-16), with no code behind them, so the browser may hold them. Who has which: src/lib/screens.ts. */
export type PlaceId = "home" | "documents" | "records" | "training" | "administration";
/** A place of AEGIS, and the addresses that belong to it: the one it is on is marked. */
export type Place = { id: PlaceId; href: string; label: string; owns: string[] };

/** The place an address belongs to: the longest address any of them owns. What belongs to none was opened from Home. */
export function placeOf(places: Pick<Place, "id" | "owns">[], path: string): PlaceId {
  const under = (own: string) => path === own || path.startsWith(`${own}/`);
  return places.flatMap((p) => p.owns.filter(under).map((own) => ({ id: p.id, n: own.length }))).sort((a, b) => b.n - a.n)[0]?.id ?? "home";
}
