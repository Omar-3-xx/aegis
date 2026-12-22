/**
 * GEN-12: words that mean a patient may have been harmed, in English and Arabic. AEGIS says so before anything else,
 * on the screen and on the server, whether or not Claude is there: a side effect goes to Pharmacovigilance at once.
 */
const HARM = /(side[ -]?effect|adverse|reaction|allerg|rash|hospital|died|death|overdose|harm(ed)?\s+(a|the)\s+patient|patient\s+(was\s+)?(harmed|ill|sick)|عرض جانبي|أعراض جانبية|اعراض جانبية|حساسية|طفح|مستشفى|وفاة|توفي|جرعة زائدة)/iu;

export const harmSaid = (text: string) => HARM.test(text);

export const HARM_FIRST = "If a patient had a side effect, or may have been harmed, that is an adverse event: tell Pharmacovigilance today, as the PV procedures ask, whatever else is recorded here.";
export const HARM_FIRST_AR = "إذا ظهر على مريض أي عرض جانبي، أو كان من الممكن أنه تضرر، فأبلغ اليقظة الدوائية اليوم، مهما كُتب هنا.";
