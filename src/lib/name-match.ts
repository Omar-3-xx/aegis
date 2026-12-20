import type { Db } from "./store/db.ts";

/**
 * GEN-07 under Law 151 of 2020: AEGIS matches the names Claude reads in a file to its own people itself, so no list of
 * staff, contacts or auditors is ever sent to Claude. The owner's word of 20 December 2026: "Match names in AEGIS".
 *
 * A name read from a file fits a person when its first word is the person's first name and every further word is
 * one of the person's own names, in their order: "Omar Gawish" fits Omar Anwar Gawish. The usual English spellings of
 * one Arabic name are taken as the same (Mohamed, Mohammed, Muhammad; Abdelrahman, Abd El-Rahman), and a title (Dr,
 * Eng, د.) is left out. A name of one word, or one that fits more than one person, is never ticked: it is listed for
 * the person to tick by hand.
 */

/** Every person whose name AEGIS keeps: its staff, the contacts of issues and recalls, and the auditors. */
export function knownNames(db: Db): string[] {
  const rows = db
    .prepare(
      `SELECT name FROM users UNION SELECT name FROM im_contacts UNION SELECT name FROM au_auditors UNION SELECT person FROM rc_contacts`,
    )
    .all() as { name: string }[];
  return rows.map((r) => r.name).filter((n) => typeof n === "string" && n.trim().length >= 2);
}

const ARABIC_MARKS = /[\u064B-\u065F\u0670\u0640]/g;

/** Lower case, accents and Arabic vowel marks dropped, the letters that are written several ways written one way. */
function plain(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(ARABIC_MARKS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .toLowerCase();
}

const split = (text: string) => plain(text).split(/[^\p{L}]+/u).filter(Boolean);

/** Whether a choice of the form shows one of these people: their whole name, word for word, inside it. */
export function personIn(choice: string, known: readonly string[]): string | null {
  const shown = ` ${split(choice).join(" ")} `;
  let best: string | null = null;
  for (const name of known) {
    const words = split(name);
    if (!words.length || !shown.includes(` ${words.join(" ")} `)) continue;
    if (!best || name.length > best.length) best = name;
  }
  return best;
}

const TITLES = new Set([
  "dr", "doctor", "eng", "engineer", "mr", "mrs", "ms", "miss", "prof", "professor", "pharm", "pharmacist", "phd", "chemist",
  "د", "دكتور", "دكتوره", "م", "مهندس", "مهندسه", "ا", "استاذ", "استاذه", "ص", "صيدلي", "صيدلانيه", "السيد", "السيده",
]);
const PARTICLES = new Set(["el", "al", "ul", "ال"]);
const JOINS = new Set(["abd", "abdel", "abdul", "abdal", "abu", "abou", "abo", "عبد", "ابو"]);

/** A name as its words, without titles, with Abd, Abu and El joined to the word they belong to. */
function wordsOf(name: string): string[][] {
  const raw = split(name).filter((w) => !TITLES.has(w));
  const out: string[][] = [];
  for (let i = 0; i < raw.length; i++) {
    let w = raw[i];
    if (JOINS.has(w) && i + 1 < raw.length) {
      let j = i + 1;
      if (PARTICLES.has(raw[j]) && j + 1 < raw.length) j++;
      w += raw[j];
      i = j;
    }
    if (PARTICLES.has(w) || w.length < 2) continue;
    out.push(forms(w));
  }
  return out;
}

/** The ways one word may be written: its sound in English letters, and the same without El or Al before it. */
function forms(word: string): string[] {
  const all = new Set<string>();
  const add = (w: string) => {
    const s = sound(w);
    all.add(s);
    if (s.length > 2 && s.endsWith("V")) all.add(s.slice(0, -1));
  };
  add(word);
  if (/^(el|al)/.test(word) && word.length > 4) add(word.slice(2));
  if (word.startsWith("ال") && word.length > 3) add(word.slice(2));
  return [...all];
}

/** The consonants of a word in English letters, each run of vowels one V; an Arabic word as it is. */
function sound(word: string): string {
  if (/[\u0600-\u06FF]/.test(word)) return word.replace(/^عبدال/, "عبد").replace(/(.)\1+/g, "$1");
  return word
    .replace(/^abd(el|al|ul|ol|il|e|u)?/, "abd")
    .replace(/^ab(ou|o|u)/, "ab")
    .replace(/sh|ch/g, "S")
    .replace(/kh/g, "K")
    .replace(/gh/g, "G")
    .replace(/th/g, "T")
    .replace(/dh/g, "Z")
    .replace(/ph/g, "f")
    .replace(/ck|q|c/g, "k")
    .replace(/j/g, "g")
    .replace(/x/g, "ks")
    .replace(/([aeiouy])h$/, "$1")
    .replace(/[aeiouy]+(?:w[aeiouy]+)*/g, "V")
    .replace(/(.)\1+/g, "$1");
}

const same = (a: string[], b: string[]) => a.some((x) => b.includes(x));

/** Whether two names are one person's: the same first name, and the shorter's other words in the longer, in order. */
export function sameName(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length < 2 && long.length > 1) return false;
  if (!same(short[0], long[0])) return false;
  let j = 1;
  for (let i = 1; i < short.length; i++) {
    while (j < long.length && !same(short[i], long[j])) j++;
    if (j >= long.length) return false;
    j++;
  }
  return true;
}

/** A name as Claude read it: as the file writes it, and in English letters. */
export type NameRead = { written: string; latin: string };
export type Matched = { picked: string[]; notFound: string[]; unsure: string[] };

/**
 * The form's own choices that the names read from a file point to, each by one person only. A name that fits no one,
 * or more than one, is listed instead, in the file's own writing.
 */
export function matchNames(read: readonly NameRead[], choices: readonly string[], known: readonly string[]): Matched {
  const people = choices.map((c) => ({ choice: c, person: personIn(c, known) }));
  const picked: string[] = [];
  const notFound: string[] = [];
  const unsure: string[] = [];
  for (const r of read) {
    const written = String(r?.written ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    const latin = String(r?.latin ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!written && !latin) continue;
    const fits = people.filter((p) => p.person && ((written && sameName(written, p.person)) || (latin && sameName(latin, p.person))));
    const shown = written || latin;
    if (fits.length === 1) {
      if (!picked.includes(fits[0].choice)) picked.push(fits[0].choice);
    } else if (fits.length) unsure.push(`“${shown}” (${fits.map((p) => p.person).join(" or ")})`);
    else if (!notFound.includes(`“${shown}”`)) notFound.push(`“${shown}”`);
  }
  return { picked, notFound, unsure };
}
