/** "1 joiner", "2 joiners", "1 person", "40 people": a count reads as plain English. */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
