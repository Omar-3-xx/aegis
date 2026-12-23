/** The shapes of pages.mjs, for the type check. */
export type Look = { K: Record<string, string>; D: Record<string, string>; micro: string };
export type PageSection = { no: string; name: string };
export type PageEnd = { kind: "block" | "row" | "line"; h: number; head: string[] } & ({ before: Element; text?: undefined; offset?: undefined } | { before?: undefined; text: Text; offset: number });
export type Measured = { breaks: PageEnd[]; tall: Element[]; pages: number; starts: PageSection[]; pageOf: Map<string, number> };
export const MM: number;
export const GAP_MM: number;
export function sheetOf(wide: boolean): { w: number; h: number; text: number; body: number };
export function chrome(look: Look, frac: number, dark: boolean, wide?: boolean): string;
export function furnish(pg: Element, look: Look, at: PageSection & { page: number; total: number; frac: number }): void;
export function flowPages(items: Element[], blank: () => HTMLElement): (HTMLElement & { _sec: PageSection })[];
export function measure(root: HTMLElement, zoom?: number): Measured;
export function space(kind: PageEnd["kind"], h: number): HTMLElement;
export function headAgain(html: string): HTMLElement;
export function open(breaks: PageEnd[]): void;
export function cutPages(root: HTMLElement): HTMLElement[];
export function layPaper(look: Look, cover: boolean): void;
