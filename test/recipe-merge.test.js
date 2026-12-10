const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeRecipeDrafts, recipeIngredientKey, recipeIngredientQuantity, recipeDraftFromRecipe } = require("../lib/shared-logic");

const first = () => ({
  name: "Butter chicken", sourceUrl: "https://youtu.be/aaa", sourceLabel: "YouTube", used: ["video"],
  ingredients: ["500 g chicken thigh", "2 tbsp butter", "1 tsp salt", "1 cup tomato puree", "2 cloves garlic, minced", "1/2 cup cream"],
  steps: ["Marinate the chicken with yogurt and spices for one hour", "Fry the onions in butter until golden", "Add tomato puree and simmer for fifteen minutes", "Stir in the cream and serve hot"],
  tips: [{ text: "Marinate overnight for the best flavour", important: true }], calories: 520, protein: 38
});
const second = () => ({
  name: "Butter Chicken (restaurant style)", sourceUrl: "https://www.instagram.com/reel/bbb", sourceLabel: "Instagram", used: ["video", "caption"],
  ingredients: ["500 grams chicken thighs", "2 tbsp butter", "2 tsp salt", "1 cup tomato puree", "2 cloves garlic", "1/2 cup coconut milk", "1 tsp kasuri methi"],
  steps: ["Marinate the chicken with yogurt and spices for one hour", "Add tomato puree and simmer for fifteen minutes", "Finish with a spoon of honey and crushed kasuri methi"],
  tips: [{ text: "Marinate overnight for the best flavour", important: false }, { text: "Do not boil after adding the milk", important: true }], calories: 610, protein: 38
});

test("an ingredient is recognised by what it is, not its amount, unit or preparation", () => {
  assert.equal(recipeIngredientKey("2 cloves garlic, minced"), "garlic");
  assert.equal(recipeIngredientKey("500 g chicken thigh"), recipeIngredientKey("500 grams chicken thighs"));
  assert.equal(recipeIngredientKey("1 tsp salt"), recipeIngredientKey("2 tsp salt"));
  assert.equal(recipeIngredientKey("1/2 cup cream"), "cream");
  assert.notEqual(recipeIngredientKey("1/2 cup cream"), recipeIngredientKey("1/2 cup coconut milk"));
  assert.equal(recipeIngredientKey("Salt (to taste)"), "salt");
});

test("the amount at the front of an ingredient line", () => {
  assert.equal(recipeIngredientQuantity("2 tbsp butter"), "2 tbsp");
  assert.equal(recipeIngredientQuantity("1 1/2 cups flour"), "1 1/2 cups");
  assert.equal(recipeIngredientQuantity("2-3 cloves garlic"), "2-3 cloves");
  assert.equal(recipeIngredientQuantity("salt to taste"), "");
});

test("two videos of one recipe become ONE recipe: the first video's steps, every ingredient, and the differences written down", () => {
  const merged = mergeRecipeDrafts(first(), second());
  assert.equal(merged.name, "Butter chicken", "the first video's name stays");
  assert.deepEqual(merged.steps, first().steps, "the step list is the first video's");
  assert.equal(merged.ingredients.length, 8, "six from the first video plus the two only the second has");
  assert.ok(merged.ingredients.includes("1 tsp kasuri methi") && merged.ingredients.includes("1/2 cup coconut milk"));
  assert.ok(merged.ingredients.includes("1/2 cup cream"), "what only the first video has is kept too");
  assert.equal(merged.versionCount, 2);
  assert.deepEqual(merged.sources, [{ url: "https://youtu.be/aaa", label: "YouTube" }, { url: "https://www.instagram.com/reel/bbb", label: "Instagram" }]);
  assert.equal(merged.differences.length, 1);
  assert.equal(merged.differences[0].source, "Instagram video 2");
  const notes = merged.differences[0].notes.join("\n");
  assert.match(notes, /Salt: 1 tsp in the first video, 2 tsp in instagram video 2\./i);
  assert.match(notes, /Only in instagram video 2 \(added to the list\): .*coconut milk.*kasuri methi/i);
  assert.match(notes, /Not used in instagram video 2: .*cream/i);
  assert.match(notes, /Instagram video 2 also does: Finish with a spoon of honey/);
  assert.match(notes, /Called "Butter Chicken \(restaurant style\)"/);
  assert.match(notes, /Calories: 520 in the first video, 610 in instagram video 2\./i);
  assert.ok(!/Protein/.test(notes), "the same protein is not a difference");
  assert.ok(!/Garlic|Chicken thigh/i.test(notes), "the same amount of the same thing is not a difference");
});

test("tips are joined without repeats, and one video calling a tip Important makes it Important", () => {
  const merged = mergeRecipeDrafts(first(), second());
  assert.equal(merged.tips.length, 2);
  assert.equal(merged.tips.find((tip) => /overnight/.test(tip.text)).important, true);
  assert.equal(merged.tips.find((tip) => /boil/.test(tip.text)).important, true);
  const flipped = mergeRecipeDrafts({ ...first(), tips: [{ text: "Marinate overnight for the best flavour", important: false }] }, { ...second(), tips: [{ text: "marinate overnight for the best flavour!", important: true }] });
  assert.deepEqual(flipped.tips, [{ text: "Marinate overnight for the best flavour", important: true }]);
});

test("a video that matches the first one says so instead of adding nothing", () => {
  const merged = mergeRecipeDrafts(first(), { ...first(), sourceUrl: "https://youtu.be/ccc", sourceLabel: "YouTube" });
  assert.deepEqual(merged.differences[0].notes, ["Nothing different from the earlier video(s): the same recipe."]);
  assert.equal(merged.ingredients.length, 6);
  assert.equal(merged.sources.length, 2);
});

test("a third video is compared with what the recipe is so far, and the differences pile up one entry per video", () => {
  const two = mergeRecipeDrafts(first(), second());
  const third = { name: "Butter chicken", sourceUrl: "https://www.facebook.com/watch/ddd", sourceLabel: "Facebook", ingredients: ["2 tbsp butter", "1 tsp kasuri methi", "3 tsp salt", "1 tbsp honey"], steps: ["Marinate the chicken with yogurt and spices for one hour"], tips: [], calories: 0, protein: 0, used: ["caption"] };
  const merged = mergeRecipeDrafts(two, third);
  assert.equal(merged.versionCount, 3);
  assert.equal(merged.differences.length, 2);
  assert.equal(merged.differences[1].source, "Facebook video 3");
  assert.match(merged.differences[1].notes.join("\n"), /Only in facebook video 3.*honey/i);
  assert.equal(merged.sources.length, 3);
  assert.deepEqual(merged.differences[0], two.differences[0], "earlier notes are kept as they were");
  assert.equal(merged.calories, 520, "an empty figure changes nothing");
});

test("merging fills gaps: no steps yet, no name, no calories; and nothing passed in is changed", () => {
  const sparse = { name: "", ingredients: ["2 eggs"], steps: [], tips: [], calories: 0, protein: 0, sourceUrl: "", sourceLabel: "", used: ["photos"] };
  const incoming = { name: "Omelette", ingredients: ["2 eggs", "1 tbsp butter"], steps: ["Whisk the eggs", "Cook in butter"], tips: [], calories: 300, protein: 20, sourceUrl: "https://youtu.be/xyz", sourceLabel: "YouTube", used: ["video"] };
  const before = JSON.stringify([sparse, incoming]);
  const merged = mergeRecipeDrafts(sparse, incoming);
  assert.equal(JSON.stringify([sparse, incoming]), before, "inputs untouched");
  assert.equal(merged.name, "Omelette");
  assert.deepEqual(merged.steps, ["Whisk the eggs", "Cook in butter"]);
  assert.equal(merged.calories, 300);
  assert.equal(merged.protein, 20);
  assert.deepEqual(merged.used.sort(), ["photos", "video"]);
});

test("a saved recipe becomes a draft that more videos can be merged into, keeping its sources and earlier differences", () => {
  const saved = { id: "r1", name: "Butter chicken", ingredients: ["2 tbsp butter"], steps: ["Melt the butter"], tips: [{ text: "Low heat", important: true }], calories: 400, protein: 30, sourceUrl: "https://youtu.be/aaa" };
  const draft = recipeDraftFromRecipe(saved);
  assert.equal(draft.versionCount, 1);
  assert.deepEqual(draft.sources, [{ url: "https://youtu.be/aaa", label: "" }]);
  const twoVideoRecipe = { ...saved, sources: [{ url: "a", label: "" }, { url: "b", label: "" }], differences: [{ source: "Video 2", notes: ["x"] }] };
  assert.equal(recipeDraftFromRecipe(twoVideoRecipe).versionCount, 2);
  assert.equal(mergeRecipeDrafts(recipeDraftFromRecipe(twoVideoRecipe), second()).versionCount, 3);
  assert.deepEqual(recipeDraftFromRecipe({ id: "r2", name: "Plain", ingredients: [], steps: [], tips: [] }).sources, []);
});

test("the same amount written two ways is not a difference (500 g / 500 grams, 2 tbsp / 2 tablespoons, 1 cup / 1 cups)", () => {
  const a = { name: "Dal", ingredients: ["500 g lentils", "2 tbsp oil", "1 cup water", "2 cloves garlic"], steps: [], tips: [], calories: 0, protein: 0, used: [] };
  const b = { name: "dal", ingredients: ["500 grams lentils", "2 tablespoons oil", "1 cups water", "2 clove garlic"], steps: [], tips: [], calories: 0, protein: 0, used: [] };
  assert.deepEqual(mergeRecipeDrafts(a, b).differences[0].notes, ["Nothing different from the earlier video(s): the same recipe."]);
  const c = { ...b, ingredients: ["400 grams lentils", "2 tablespoons oil", "1 cups water", "2 clove garlic"] };
  assert.match(mergeRecipeDrafts(a, c).differences[0].notes.join(" "), /Lentil: 500 g in the first video, 400 grams in video 2\./i);
});

test("the differences include the tips: one only the new video gives, one it does not mention, and one called Important in only one of them", () => {
  const merged = mergeRecipeDrafts(first(), second());
  const notes = merged.differences[0].notes.join("\n");
  assert.match(notes, /Tip "Marinate overnight for the best flavour" is marked Important in the first video but not in instagram video 2\./i);
  assert.match(notes, /Tip only in Instagram video 2 \(Important\): Do not boil after adding the milk/);
  assert.equal(merged.tips.length, 2, "both tips are in the one recipe");

  const base = { ...first(), tips: [{ text: "Use full-fat yogurt", important: false }, { text: "Rest the chicken ten minutes", important: true }] };
  const next = { ...second(), tips: [{ text: "Use full-fat yogurt", important: false }, { text: "Add a pinch of sugar", important: false }] };
  const notes2 = mergeRecipeDrafts(base, next).differences[0].notes.join("\n");
  assert.match(notes2, /Tip only in Instagram video 2: Add a pinch of sugar/);
  assert.match(notes2, /Tip not mentioned in Instagram video 2 \(Important in the first video\): Rest the chicken ten minutes/);
  assert.ok(!/full-fat yogurt/.test(notes2), "a tip both videos give is not a difference");
});

test("a video with no tips at all says so once, instead of listing every tip as missing", () => {
  const notes = mergeRecipeDrafts(first(), { ...second(), tips: [] }).differences[0].notes.join("\n");
  assert.match(notes, /Instagram video 2 gives no tips\./);
  assert.ok(!/Tip not mentioned/.test(notes));
});

test("matching tips (even worded a little differently) are not differences, and the tip list stays one list", () => {
  const a = { ...first(), tips: [{ text: "Marinate overnight for best flavour", important: true }] };
  const b = { ...first(), sourceUrl: "https://youtu.be/zzz", tips: [{ text: "marinate overnight for the best flavour!", important: true }] };
  const merged = mergeRecipeDrafts(a, b);
  assert.deepEqual(merged.differences[0].notes, ["Nothing different from the earlier video(s): the same recipe."]);
  assert.equal(merged.tips.length, 1);
});

const { mergeRecipeDraftsWithAi } = require("../lib/shared-logic");

test("merging with the AI's judgement: its notes replace the plain ones for that video, and only ingredients it calls truly new are added", () => {
  const base = { ...first(), ingredients: ["1 tsp chilli powder", "2 tbsp butter", "1 tsp salt"] };
  const incoming = { ...second(), ingredients: ["1 tsp red chilli powder", "2 tbsp butter", "2 tsp salt", "1/2 cup coconut milk"] };
  const plain = mergeRecipeDrafts(base, incoming);
  assert.ok(plain.ingredients.includes("1 tsp red chilli powder"), "the plain matching cannot tell these are the same ingredient (that is what the AI is for)");
  const ai = { notes: ["Salt: 1 tsp in the first video, 2 tsp in Instagram video 2.", "Instagram video 2 adds coconut milk."], newIngredients: ["1/2 cup coconut milk", "1 tsp chilli powder", "2 tbsp butter"] };
  const merged = mergeRecipeDraftsWithAi(base, incoming, ai);
  assert.deepEqual(merged.ingredients, ["1 tsp chilli powder", "2 tbsp butter", "1 tsp salt", "1/2 cup coconut milk"], "an ingredient the first version already has is never added twice, whatever the AI lists");
  assert.equal(merged.differences.length, 1);
  assert.deepEqual(merged.differences[0], { source: "Instagram video 2", ai: true, notes: ai.notes });
  assert.equal(merged.versionCount, 2);
  assert.deepEqual(merged.sources.map((source) => source.label), ["YouTube", "Instagram"]);
  assert.deepEqual(merged.steps, base.steps, "steps stay the first video's");
  assert.equal(merged.tips.length, plain.tips.length, "tips still join");
});

test("merging with the AI keeps earlier differences, and an AI that finds nothing different says so", () => {
  const two = mergeRecipeDrafts(first(), second());
  const merged = mergeRecipeDraftsWithAi(two, { ...first(), sourceUrl: "https://youtu.be/ccc", sourceLabel: "Facebook" }, { notes: [], newIngredients: [] });
  assert.equal(merged.differences.length, 2);
  assert.deepEqual(merged.differences[0], two.differences[0]);
  assert.deepEqual(merged.differences[1].notes, ["Nothing different from the earlier video(s): the same recipe."]);
  assert.equal(merged.differences[1].ai, true);
  assert.equal(merged.ingredients.length, two.ingredients.length);
});
