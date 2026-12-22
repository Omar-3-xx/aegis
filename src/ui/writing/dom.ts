/** One element with its class and its words. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
/** Is there anything to read in this HTML, or only a picture? */
export const hasWords = (html: string) => !!html && !!new DOMParser().parseFromString(html, "text/html").body.textContent!.trim();
