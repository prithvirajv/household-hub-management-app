const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const app = read("app.js");
const css = read("styles.css");
const html = read("index.html");

test("Calculators is a page of its own under Personal, with its maths loaded before the page code", () => {
  assert.match(app, /\["calculators", "Calculators", "🧮"\]/);
  assert.match(app, /const HOME_CARD_VIEWS = \["calculators"\];/, "no sidebar link: opened from a card on Home");
  assert.ok(app.includes("function renderHomeCalculatorsCard()") && app.includes("data-home-calc"));
  assert.match(app, /calculators: renderCalculators,/);
  assert.match(app, /currentView === "calculators"\s*\? "Calculators"/, "has its own title");
  assert.match(app, /isHomeView \|\| currentView === "calculators"/, "no month picker or CSV button here");
  assert.match(app, /if \(currentView === "calculators"\) return \[\];/, "no household budget tiles here");
  assert.match(app, /bindPricesEvents\(\);\s*bindCalculatorEvents\(\);/);
  assert.ok(html.indexOf("/lib/calculators.js") > html.indexOf("/lib/shared-logic.js") && html.indexOf("/lib/calculators.js") < html.indexOf("/app.js?v="), "after shared-logic, before app.js");
});

test("the calculators' shared names are defined once: CALC_MAX_REACH_AGE lives in lib/calculators.js only", () => {
  assert.equal((app.match(/^const CALC_MAX_REACH_AGE\b/gm) || []).length, 0, "a second top-level const of the same name would break the whole app");
  assert.match(read("lib/calculators.js"), /^const CALC_MAX_REACH_AGE = 80;/m);
});

test("what is typed is saved inside the existing goals object, and the results follow every keystroke", () => {
  assert.match(app, /form\.addEventListener\("input", refresh\);/);
  assert.match(app, /form\.addEventListener\("change", \(\) => calcSave\(tool, calcReadForm\(form\)\)\);/);
  assert.match(app, /state\.goals\.calculators/, "no new top-level state key, so older saved households still load");
  assert.match(app, /data-calc-use/, "one-tap buttons fill a box from the household's own numbers");
});

test("the advanced assumptions stay open until the person closes them: the outside-click closer leaves them alone", () => {
  assert.match(app, /<details id="calcAdvanced" data-keep-open /);
  assert.match(app, /if \(details\.hasAttribute\("data-keep-open"\)\) return;/);
  assert.match(app, /\$\("#calcAdvanced"\)\?\.addEventListener\("toggle", \(event\) => calcSave\(tool, calcReadForm\(form\), \{ advanced: event\.currentTarget\.open \}\)\);/);
});

test("the page can never be wider than the screen, and stacks to one column on a phone", () => {
  assert.match(css, /\.calcs \{ width: 100%; max-width: 1040px; min-width: 0; margin: 0 auto;/, "explicit width: an auto-margin grid item would size to its widest table");
  assert.match(css, /@media \(max-width: 800px\) \{ \.calc-grid \{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(css, /@media \(max-width: 560px\) \{ \.calc-two \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});

test("the page says its results are estimates, not advice, and shows the assumptions behind them", () => {
  assert.ok(app.includes("they are for planning, not financial advice"));
  assert.ok(app.includes("calc-assumptions"));
});

test("the page offers six calculators, each with its own form, results and saved values", () => {
  assert.match(app, /\["car", "Car affordability"\], \["house", "House affordability"\]/);
  assert.match(app, /const forms = \{ kyn: calcKynFormHtml, compound: calcCompoundFormHtml, car: calcCarFormHtml, house: calcHouseFormHtml, wm: calcWealthFormHtml, paw: calcPawFormHtml \};/);
  assert.match(app, /const results = \{ kyn: kynResultsHtml, compound: compoundResultsHtml, car: carResultsHtml, house: houseResultsHtml, wm: wealthMultiplierResultsHtml, paw: pawResultsHtml \};/);
  assert.match(app, /calcCarForm: "car", calcHouseForm: "house", calcWealthForm: "wm", calcPawForm: "paw"/, "every form is recognised when its events are bound");
  assert.match(app, /addEventListener\("toggle", \(event\) => calcSave\(tool, calcReadForm\(form\), \{ advanced: event\.currentTarget\.open \}\)\);/, "each calculator remembers its own advanced section");
  assert.match(app, /const tool = tools\.some\(\(\[key\]\) => key === calcTool\) \? calcTool : "kyn";/, "an unknown tool falls back to the first");
});

test("the car and house results name the rule they use and what is not included", () => {
  assert.ok(app.includes("The 20/3/8 rule: put "));
  assert.ok(app.includes("The 3/5/25 guide: at least "));
  assert.ok(app.includes("Tax, fees, insurance and fuel are extra."));
  assert.ok(app.includes("Maintenance, repairs and moving costs are extra."));
});

test("the wealth multiplier is the fifth calculator, with its own form, results and saved values", () => {
  assert.match(app, /\["house", "House affordability"\], \["wm", "Wealth multiplier"\], \["paw", "Prodigious accumulator"\]\]/);
  assert.match(app, /wm: calcWealthFormHtml, paw: calcPawFormHtml \};/);
  assert.match(app, /wm: wealthMultiplierResultsHtml, paw: pawResultsHtml \};\s*return `<div class="calcs">/);
  assert.match(app, /calcWealthForm: "wm", calcPawForm: "paw" \}\[form\.id\]/, "recognised when its events are bound");
  assert.match(app, /\$\("#calcHouseForm"\) \|\| \$\("#calcWealthForm"\) \|\| \$\("#calcPawForm"\);/);
  assert.match(css, /\.calc-table tr\.me td \{ font-weight: 700;/, "the person's own age row stands out");
  assert.ok(app.includes("it is not a forecast"));
  assert.ok(app.includes("What a dollar spent now really costs"));
});

test("the prodigious accumulator calculator is the sixth tab, with its own form, results and saved values", () => {
  assert.match(app, /\["wm", "Wealth multiplier"\], \["paw", "Prodigious accumulator"\]\]/);
  assert.match(app, /paw: calcPawFormHtml \};/);
  assert.match(app, /paw: pawResultsHtml \};\s*return `<div class="calcs">/);
  assert.match(app, /calcPawForm: "paw" \}\[form\.id\]/, "recognised when its events are bound");
  assert.match(app, /\$\("#calcPawForm"\);/);
  assert.match(app, /calcUseButton\("netWorth", total, `Use my net worth/, "a button fills the net worth from the household's own");
  assert.ok(app.includes("Expected net worth = age x income / (10 + years until 40)"), "the formula is shown with the result");
  assert.ok(app.includes("A rule of thumb from one book, not a verdict on your finances."));
  assert.match(app, /data-calc-tool="wm"[^>]*>What a dollar invested today becomes[\s\S]*?data-calc-tool="kyn"/, "points on to the related calculators");
});

test("the shortcut buttons inside redrawn results work: one click listener on the page, not one per button", () => {
  assert.match(app, /\$\("\.calcs"\)\?\.addEventListener\("click", \(event\) => \{\s*const button = event\.target\.closest\("\[data-calc-tool\]"\);\s*if \(button\) \{ calcTool = button\.dataset\.calcTool; render\(\); \}/);
  assert.doesNotMatch(app, /(querySelectorAll|withData)\("\[?data-calc-tool\]?"\)\.forEach/, "the old per-button binding missed buttons drawn after it");
});
