/** "1 joiner", "2 joiners", "1 person", "40 people": a count reads as plain English. */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Laila Mansour", "Laila Mansour and Nadia Samir", "A, B and C": names as they are read in a sentence. */
export function namesOf(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** A line somebody wrote, closed once: one that ends with a mark of its own, or was cut, gets no other. */
export const withStop = (line: string): string => (/[.!?\u061f\u2026]$/u.test(line) ? line : `${line}.`);
