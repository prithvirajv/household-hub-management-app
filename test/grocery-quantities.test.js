const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const { groceryParseIngredient, groceryFormatAmount, grocerySummarize, groceryLeadingAmount } = require("../lib/grocery-quantities");

test("amounts are read from the start of a line: whole, decimal, mixed, fractions, glyphs and ranges", () => {
  assert.equal(groceryLeadingAmount("2 onions").amount, 2);
  assert.equal(groceryLeadingAmount("1 1/2 cups milk").amount, 1.5);
  assert.equal(groceryLeadingAmount("3/4 cup rice").amount, 0.75);
  assert.equal(groceryLeadingAmount("1½ cups").amount, 1.5);
  assert.equal(groceryLeadingAmount("2.5 lb beef").amount, 2.5);
  assert.equal(groceryLeadingAmount("2-3 tomatoes").amount, 3, "a range takes the larger end, so there is enough");
  assert.equal(groceryLeadingAmount("salt"), null);
  assert.deepEqual(groceryParseIngredient("1 can (14 oz) black beans, drained"), { name: "black bean", display: "black beans", amount: 1, family: "can", original: "1 can (14 oz) black beans, drained" });
});

test("amounts for the same ingredient add up within a kind of unit and are written the way a cook says them", () => {
  const list = grocerySummarize(["2 onions", "1 onion", "1 cup flour", "2 tbsp flour", "1 1/2 cups milk", "½ cup milk, warmed", "1 lb ground turkey", "8 oz ground turkey", "3 cloves garlic, minced", "4 tbsp butter", "1 tsp salt", "salt"]);
  const by = Object.fromEntries(list.map((item) => [item.ingredient, item]));
  assert.equal(by.onions.quantity, "3");
  assert.equal(by.flour.quantity, "1 cup 2 tbsp");
  assert.equal(by.milk.quantity, "2 cups");
  assert.equal(by["ground turkey"].quantity, "1½ lb");
  assert.equal(by.garlic.quantity, "3 cloves");
  assert.equal(by.butter.quantity, "¼ cup", "4 tablespoons is a quarter cup");
  assert.deepEqual([by.salt.count, by.salt.quantity], [2, "1 tsp"], "one line had no amount: still counted as used by two recipes");
  assert.deepEqual(grocerySummarize(["salt", "salt", "pepper"]).map((item) => [item.ingredient, item.count, item.quantity]), [["salt", 2, ""], ["pepper", 1, ""]], "no amounts anywhere: counted per recipe, as before");
  assert.equal(grocerySummarize(["1 cup rice", "8 oz rice"])[0].quantity, "1 cup + 8 oz", "different kinds of unit are listed side by side, never converted");
  assert.equal(groceryFormatAmount(12, "volume"), "¼ cup");
  assert.equal(groceryFormatAmount(2, "dozen"), "2 dozen");
});

test("the script is loaded after shared-logic and before app.js, and its names do not collide with app.js", () => {
  const html = fs.readFileSync("index.html", "utf8");
  assert.ok(html.indexOf("/lib/grocery-quantities.js") > html.indexOf("/lib/shared-logic.js") && html.indexOf("/lib/grocery-quantities.js") < html.indexOf("/app.js"));
  const app = fs.readFileSync("app.js", "utf8");
  for (const name of ["grocerySingular", "groceryLeadingAmount", "groceryParseIngredient", "groceryFormatAmount", "grocerySummarize", "GROCERY_UNITS", "GROCERY_FRACTIONS"]) {
    assert.ok(!new RegExp(`^(?:function|const|let) ${name}\\b`, "m").test(app), `${name} is defined only in the lib file`);
  }
});
