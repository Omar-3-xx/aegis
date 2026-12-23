/**
 * RP-02, GEN-12: words that mean a patient may have been harmed, in English and Arabic. AEGIS asks about them before
 * anything else, on the screen and on the server, whether or not Claude is there: a side effect goes to Pharmacovigilance
 * at once.
 */
// "تعب" is a person who is unwell and "تعبئة" is the filling of a pack, "مات" died and "معلومات" is information: the short words
// stand alone. The final list is the word of Pharmacovigilance.
const HARM = /(side[ -]?effect|adverse|reaction|allerg|rash|hospital|died|death|overdose|harm(ed)?\s+(a|the)\s+patient|patient\s+(was\s+)?(harmed|ill|sick)|عرض جانبي|أعراض جانبية|اعراض جانبية|حساسية|طفح|مستشف[ىي]|وفاة|جرعة زائدة|unwell|vomit|dizz|diarrh|fainted|nause|headache|swell|swollen|(?<!\p{L})(?:dead|sick|ill|pains?|painful)(?!\p{L})|(?<!\p{L})(?:hurt|itch|bleed)|(?<!\p{L})[وف]?تعب(?:ت|وا|ان|ان[ةه])?(?!\p{L})|(?<!\p{L})[وف]?(?:حك[ةه](?!\p{L})|هرش)|قيء|[إا]سهال|دوخ[ةه]|[إا]غماء|[أا]غم[يى]|نزيف|صداع|غثيان|مغص|(?<!\p{L})[وف]?ب?(?:ال)?(?:[أا]لم|آلام|ترجيع|تورم)(?!\p{L})|[إا]?ستفر[اغ]|(?<!\p{L})[وف]?(?:مات(?:ت|وا)?|توف(?:[يى]ت?|وا))(?!\p{L})|ضيق (?:في )?(?:ال)?تنفس|تسمم)/iu;

/** The first word of these in a text, as the person wrote it; empty when there is none. */
export const harmWord = (text: string): string => {
  const at = HARM.exec(text);
  if (!at) return "";
  // The whole word, so that "allerg" is asked about as "allergic".
  const rest = /^[\p{L}\p{M}]*/u.exec(text.slice(at.index + at[0].length))![0];
  return `${at[0]}${rest}`.replace(/\s+/g, " ").slice(0, 60);
};
