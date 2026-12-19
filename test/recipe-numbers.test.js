const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

test("the recipe forms ask for calories and protein instead of pre-filling a guess", () => {
  assert.doesNotMatch(app, /editingRecipe\?\.calories \?\? 400/, "no made-up 400 calories");
  assert.doesNotMatch(app, /editingRecipe\?\.protein \?\? 20/, "no made-up 20 g protein");
  assert.match(app, /<input name="calories" type="number" min="0" required placeholder="e\.g\. 450"/);
  assert.match(app, /<input name="protein" type="number" min="0" required placeholder="e\.g\. 25"/);
  assert.match(app, /required placeholder="not found: add it" value="\$\{draft\.calories \? Number\(draft\.calories\) : ""\}"/, "an AI-read 0 is shown empty");
});

test("a recipe with no numbers is flagged on its card, and the Meals Nutrition card names planned ones that have none", () => {
  assert.match(app, /class="recipe-needs-numbers">⚠ Add calories and protein \(Edit\)/);
  assert.match(app, /function mealsMissingNutrition\(\)/);
  assert.match(app, /data-meal-fix-recipe="\$\{escapeHtml\(recipe\.id\)\}"/);
  assert.match(app, /currentView = "recipes";\s*state\.meals\.editingRecipeId = button\.dataset\.mealFixRecipe;/, "the link opens the edit form on the Recipes page");
});
