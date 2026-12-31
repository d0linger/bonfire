// @ts-check
// Reads the donor from a donation's description, as people write it: "Maria Huber, 12.04.1968". Name and date of birth
// have to stand together at its start, so a feast with its date or a company names nobody. What it finds is a proposal:
// a person compares it before it is taken over.

// Common first names in Austria. They only tell which of two names comes first in "Moser Franz".
const firstNames = new Set((
  "adelheid adolf agnes albert albin alexander alexandra alfred alice alois aloisia amalia andrea andreas angela angelika anita anja anna annemarie " +
  "anneliese anton antonia armin arnold arthur astrid august barbara beate bernadette bernd bernhard berta bettina birgit brigitta brigitte bruno " +
  "carina carmen caroline cäcilia christa christian christina christine christoph christopher clara claudia clemens cornelia daniel daniela david " +
  "denise diana dieter dietmar dominik doris dorothea edeltraud edith eduard egon elena elfriede elias elisabeth elke ella emil emilia emma erhard " +
  "erich erika erna ernestine ernst erwin eugen eva evelyn fabian felix ferdinand florian franz franziska friederike friedrich fritz gabriel gabriela " +
  "gabriele georg gerald gerda gerhard gerlinde gernot gertraud gertrud gertrude gisela gottfried gregor gudrun günter günther gustav hannah hannes " +
  "hans harald hedwig heide heidemarie heidi heimo heinrich heinz helene helga helmut herbert hermann hermine herta hertha hilda hildegard horst " +
  "hubert hugo ida ignaz ilse ingeborg ingrid irene iris irmgard isabella jakob jan jasmin jessica johann johanna johannes jonas josef josefa josefine " +
  "joseph judith julia julian juliane julius jürgen karin karl karoline katharina kathrin katrin kerstin kevin klara klaus konrad kristina kurt laura " +
  "lea lena leo leon leonhard leopold leopoldine linda lisa lorenz lucia ludwig luise lukas magdalena manfred manuel manuela marcel marco margareta " +
  "margarete margarethe margit maria marianne marie mario marion markus marlene marlies martha martin martina mathias mathilde matthias max maximilian " +
  "melanie michael michaela miriam monika moritz nadine natalie nicole nikolaus nina norbert notburga olga oliver olivia oskar oswald otto pascal " +
  "patricia patrick paul paula paulina peter petra philipp pia raimund rainer regina reinhard reinhold renate rene rené richard rita robert roland " +
  "roman romana rosa rosalia rosemarie rosina roswitha rudolf rupert ruth sabine sabrina samuel sandra sara sarah sebastian siegfried silvia simon " +
  "simone sofia sonja sophia sophie stefan stefanie stephan stephanie susanne sylvia tamara tanja teresa theodor theresa theresia thomas tobias ulrich " +
  "ulrike ursula valentin valentina vanessa vera verena veronika victoria viktor viktoria vinzenz walter waltraud werner wilfried wilhelm wilma " +
  "wolfgang yvonne"
).split(" "));
/** @param {string} name A double name counts by all its parts: "Eva-Maria". */
const isFirstName = (name) => name.toLocaleLowerCase("de").split("-").every((part) => firstNames.has(part));

// Compared with a text whose spaces are single ones.
const name = String.raw`\p{Lu}[\p{L}'’-]+`;
const start = String.raw`^(?:[Ss][Pp][Ee][Nn][Dd][Ee][NnRr]?(?!\p{L}) ?(?:(?:[Vv]on|VON) |[—–:-] ?)?)?(?:(?:Hr|Fr|Herr|Frau|Dr|Ing|Mag|DI|Fam)(?:\. ?| ))*` +
  String.raw`(${name}(?: ${name}){1,2}) ?`;
const withBirth = new RegExp(start + String.raw`[,;(–—-]* ?(?:geb(?:oren)?\.?(?: ?am)?|\*)?:? ?(\d{1,2})\. ?(\d{1,2})\. ?((?:19|20)\d\d)(?!\d)`, "u");
const alone = new RegExp(start + "$", "u");
// A firm or a club can bear a person's name.
const firm = /(?:^| )(?:Ges(?:\.?m\.?b\.?|mb)H|GmbH|[KOA]G|[\p{L}-]*(?:verein|verband|club|klub|gesellschaft|stiftung|gemeinde|feuerwehr|sparkasse))(?= |$)/iu;
/** @param {string} text */
const tidy = (text) => text.trim().replace(/\s+/g, " ");
// Written in capitals throughout, as banks do, a name gets its usual form.
/** @param {string} word */
const usual = (word) => word !== word.toLocaleUpperCase("de") ? word
  : word.toLocaleLowerCase("de").replace(/(^|[-'’])\p{L}/gu, (first) => first.toLocaleUpperCase("de"));

/** @param {string} text Two or three names in the order they are written, the first name to stand first. */
function inOrder(text) {
  const words = text.split(" ").map(usual), first = isFirstName(words[0]), last = isFirstName(words[words.length - 1]);
  if (last && !first) words.push(...words.splice(0, 1));
  // sure: one end is a first name known here and the other is not. turned: it stood last.
  return { given: words.slice(0, -1).join(" "), family: words[words.length - 1], sure: first !== last, turned: last && !first };
}

/**
 * @typedef {{ given: string, family: string, birth: string }} Person birth as YYYY-MM-DD
 * @param {string} text The description. @param {string} day The day of the donation, YYYY-MM-DD.
 * @returns {(Person & { turns: boolean }) | null} turns: whether the names may be the other way round, as where
 * neither is a first name known here, or where this turned them.
 */
export function donorIn(text, day) {
  const found = withBirth.exec(tidy(text));
  if (!found || firm.test(found[1])) return null;
  const [, both, date, month, year] = found, birth = year + "-" + month.padStart(2, "0") + "-" + date.padStart(2, "0");
  const age = Number(day.slice(0, 4)) - Number(year) - (day.slice(5) < birth.slice(5) ? 1 : 0);
  if (age < 14 || age > 110 || !isDay(birth)) return null;
  const { given, family, sure, turned } = inOrder(both);
  return { given, family, birth, turns: turned || !sure };
}
/**
 * The person a description names without a date of birth, where one of the names is surely the first name; else nobody.
 * @param {string} text @returns {Person | null}
 */
export function nameIn(text) {
  const found = alone.exec(tidy(text));
  if (!found || firm.test(found[1])) return null;
  const { given, family, sure } = inOrder(found[1]);
  return sure ? { given, family, birth: "" } : null;
}
/** @param {string} day Whether the calendar has it. */
const isDay = (day) => {
  const time = new Date(day + "T00:00:00Z");
  return !Number.isNaN(time.getTime()) && time.toISOString().startsWith(day);
};
