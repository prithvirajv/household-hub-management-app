// The To-do tab: today's Plan, then every checklist in Notes with something open.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

test("To-do sits between Plan and Journal, and is drawn and wired", () => {
  assert.ok(app.includes('tabs: [["plan", "Plan"], ["todo", "To-do"], ["journal", "Journal"]]'));
  assert.match(app, /todo: renderTodo,/);
  assert.match(app, /\n  bindTodoEvents\(\);/);
});

test("ticking keeps Notes and Plan in step, and items go to Today with an Undo", () => {
  const bind = app.slice(app.indexOf("function bindTodoEvents()"), app.indexOf("function renderPlanFromNotes()"));
  assert.ok(bind.includes("applyChecklistToggle(note.checklist, itemId, input.checked)"));
  assert.ok(bind.includes("followInPlan(noteId,"), "a planned copy follows the item");
  assert.ok(bind.includes("applyPlanDoneToNote(state.notes?.entries, task.source, done)"), "and the item follows the planned copy");
  assert.ok(bind.includes("planTaskFromNoteItem(item,") && bind.includes("offerUndo("));
  assert.ok(bind.includes("addOrRestoreChecklistItem(note, text)"), "the same item is not added twice");
});

test("Journal: the day's mood is in view, not folded away", () => {
  const journal = app.slice(app.indexOf("function renderJournal() {"), app.indexOf("function renderJournalEntryCard("));
  assert.ok(journal.indexOf('class="journal-mood-row"') < journal.indexOf('class="journal-composer-more"'));
  assert.ok(journal.indexOf('class="journal-title-input"') < journal.indexOf('class="journal-compose-body"'));
});

test("Journal: photos survive a redraw, an empty page is not saved, and a half-written entry never follows to another account", () => {
  const journal = app.slice(app.indexOf("function renderJournal() {"), app.indexOf("function renderJournalEntryCard("));
  assert.ok(journal.includes("journalDraftPhotosHtml()"), "chosen photos are drawn from the draft, not the file input");
  assert.ok(journal.includes("journalDraftOwner !== owner") && journal.includes("forgetJournalDraft()"));
  assert.ok(app.includes("forgetUnsaved();\n  forgetJournalDraft();"), "sign-out clears it");
  assert.ok(app.includes("Write a line, pick a mood or add a photo first."));
  assert.ok(app.includes("function captureJournalComposerDraft()"));
});

test("Home: only a couple of prompt cards stay open, and every panel folds", () => {
  assert.ok(app.includes("const HOME_FOLLOWUPS_SHOWN = 2;") && app.includes('<div class="home-followups">'));
  assert.match(app, /function limitHomeFollowups\(view\)/);
  assert.ok(app.includes('if (currentView === "home") view.querySelectorAll("section.card")'));
  assert.ok(app.includes("if (hiddenIn) hiddenIn.open = true;"), "Do next can still jump to a folded prompt");
});

test("Home groups what is due, and phones get a compact header", () => {
  assert.ok(app.includes('const groups = [["overdue", "Overdue"], ["week", "This week"], ["later", "Later"]];'));
  const page = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const id of ["syncButton", "themeToggleButton", "helpButton", "printPageButton", "downloadCsvButton", "signOutButton"]) assert.ok(page.includes(`data-topbar-proxy="${id}"`), id);
  assert.ok(app.includes("const shrinkAssistantFab = () =>"));
});
