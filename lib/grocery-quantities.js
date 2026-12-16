// Adds up the real amounts in a week's recipe ingredients: "2 onions" in one recipe and "1 onion" in another is "onion (3)"; "1 cup flour" and "2 tbsp
// flour" is "flour (1 cup 2 tbsp)". Ingredients are free text ("1 1/2 cups flour, sifted"), so this reads a leading amount and unit when there is one;
// a line without an amount is counted once per recipe, as before. Amounts in different kinds of unit (cups and ounces) are listed side by side, never
// converted into each other. Loaded as a classic script beside the others, so every top-level name starts with `grocery` / `GROCERY`.

const GROCERY_FRACTIONS = { "½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8" }; // written out so "1½" reads as "1 1/2"

// unit word -> [family, size in that family's base unit]. Volume base = teaspoon, weight base = ounce; the others count themselves.
const GROCERY_UNITS = {
  tsp: ["volume", 1], teaspoon: ["volume", 1], teaspoons: ["volume", 1], tbsp: ["volume", 3], tablespoon: ["volume", 3], tablespoons: ["volume", 3],
  cup: ["volume", 48], cups: ["volume", 48], oz: ["weight", 1], ounce: ["weight", 1], ounces: ["weight", 1], lb: ["weight", 16], lbs: ["weight", 16], pound: ["weight", 16], pounds: ["weight", 16],
  can: ["can", 1], cans: ["can", 1], clove: ["clove", 1], cloves: ["clove", 1], bunch: ["bunch", 1], bunches: ["bunch", 1], pkg: ["package", 1], package: ["package", 1], packages: ["package", 1],
  jar: ["jar", 1], jars: ["jar", 1], stick: ["stick", 1], sticks: ["stick", 1], slice: ["slice", 1], slices: ["slice", 1], head: ["head", 1], heads: ["head", 1], dozen: ["dozen", 1]
};

function grocerySingular(word) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith("oes")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us")) return word.slice(0, -1);
  return word;
}

// "1 1/2", "1½", "3/4", "2.5", "2-3" (takes the larger) at the start of the text; returns { amount, rest } or null.
function groceryLeadingAmount(text) {
  let rest = text.trim();
  for (const [glyph, value] of Object.entries(GROCERY_FRACTIONS)) rest = rest.replace(glyph, ` ${value} `);
  rest = rest.replace(/\s+/g, " ").trim();
  const plain = /^(\d+)\/(\d+)\s*(.*)$/.exec(rest); // "3/4 cup" first, so the 3 is not read as a whole amount
  if (plain) return { amount: Number(plain[1]) / Number(plain[2]), rest: plain[3] };
  const match = /^(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+))?(?:\s*(?:-|to)\s*(\d+(?:\.\d+)?))?\s*(.*)$/.exec(rest);
  if (!match) return null;
  let amount = Number(match[1]);
  if (match[2]) amount += Number(match[2]) / Number(match[3]);
  if (match[4]) amount = Math.max(amount, Number(match[4]));
  return { amount, rest: match[5] };
}

// One ingredient line -> { name, amount, family } (amount in the family's base unit; family "count" for a bare number) or { name, amount: null }.
function groceryParseIngredient(line) {
  const original = String(line || "").trim();
  const lowered = original.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/,.*$/, " ");
  const lead = groceryLeadingAmount(lowered);
  let amount = null;
  let family = "count";
  let rest = lowered.trim();
  if (lead) {
    amount = lead.amount;
    rest = lead.rest.trim();
    const [first, ...others] = rest.split(/\s+/);
    const unit = GROCERY_UNITS[(first || "").replace(/\.$/, "")];
    if (unit) { family = unit[0]; amount *= unit[1]; rest = others.join(" "); }
  }
  rest = rest.replace(/^of\s+/, "").replace(/\b(fresh|chopped|diced|minced|sliced|large|medium|small|ripe|whole|boneless|skinless)\b/g, " ").replace(/\s+/g, " ").trim();
  const name = rest.split(" ").map((word, index, words) => (index === words.length - 1 ? grocerySingular(word) : word)).join(" ");
  return { name: name || original.toLowerCase(), display: rest || original.toLowerCase(), amount, family, original };
}

// Friendly text for an amount in a family's base unit.
function groceryFormatAmount(amount, family) {
  const fraction = (value) => {
    const whole = Math.floor(value + 1e-9);
    const part = value - whole;
    const glyph = Math.abs(part) < 0.125 ? "" : part < 0.375 ? "¼" : part < 0.625 ? "½" : part < 0.875 ? "¾" : "";
    const rounded = part >= 0.875 ? whole + 1 : whole;
    return `${rounded || (glyph ? "" : "0")}${glyph}`;
  };
  if (family === "volume") {
    const cups = amount / 48;
    const quarters = Math.round(cups * 4) / 4;
    if (amount >= 12 && Math.abs(cups - quarters) < 0.02) return `${fraction(quarters)} cup${quarters > 1 ? "s" : ""}`; // a whole number of quarter cups reads best as cups
    const wholeCups = Math.floor(amount / 48 + 1e-9);
    const left = amount - wholeCups * 48;
    const tbsp = Math.floor(left / 3 + 1e-9);
    const tsp = Math.round((left - tbsp * 3) * 4) / 4;
    return [wholeCups ? `${wholeCups} cup${wholeCups > 1 ? "s" : ""}` : "", tbsp ? `${tbsp} tbsp` : "", tsp ? `${fraction(tsp)} tsp` : ""].filter(Boolean).join(" ") || "0";
  }
  if (family === "weight") return amount >= 16 ? `${fraction(amount / 16)} lb` : `${fraction(amount)} oz`;
  const label = family === "count" ? "" : ` ${family}${amount > 1.125 && family !== "dozen" ? "s" : ""}`;
  return `${fraction(amount)}${label}`.trim();
}

// All the ingredient lines of the planned recipes (one entry per use) -> [{ ingredient, count, quantity }], `ingredient` the plain name, `count` how many
// recipes use it, `quantity` the summed amount text ("3", "1½ cups", "1 cup + 8 oz") or "" when none of the lines had an amount.
function grocerySummarize(lines) {
  const byName = new Map();
  (lines || []).forEach((line) => {
    const parsed = groceryParseIngredient(line);
    const entry = byName.get(parsed.name) || { ingredient: parsed.name, count: 0, amounts: new Map(), forms: new Set() };
    entry.count += 1;
    entry.forms.add(parsed.display);
    if (parsed.amount !== null) entry.amounts.set(parsed.family, (entry.amounts.get(parsed.family) || 0) + parsed.amount);
    byName.set(parsed.name, entry);
  });
  return [...byName.values()].map((entry) => ({ ingredient: [...entry.forms].sort((a, b) => b.length - a.length)[0] || entry.ingredient, count: entry.count, quantity: [...entry.amounts.entries()].map(([family, amount]) => groceryFormatAmount(amount, family)).join(" + ") }));
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { groceryParseIngredient, groceryFormatAmount, grocerySummarize, groceryLeadingAmount };
}
