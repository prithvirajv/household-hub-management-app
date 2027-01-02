const SMS_CARRIERS = [
  { value: "att", label: "AT&T", gateway: "txt.att.net" },
  { value: "verizon", label: "Verizon", gateway: "vtext.com" },
  { value: "tmobile", label: "T-Mobile", gateway: "tmomail.net" },
  { value: "sprint", label: "Sprint", gateway: "messaging.sprintpcs.com" },
  { value: "boost", label: "Boost Mobile", gateway: "myboostmobile.com" },
  { value: "cricket", label: "Cricket Wireless", gateway: "sms.cricketwireless.net" },
  { value: "uscellular", label: "US Cellular", gateway: "email.uscc.net" },
  { value: "googlefi", label: "Google Fi", gateway: "msg.fi.google.com" },
  { value: "metropcs", label: "Metro by T-Mobile", gateway: "mymetropcs.com" },
  { value: "virginmobile", label: "Virgin Mobile", gateway: "vmobl.com" },
  { value: "xfinitymobile", label: "Xfinity Mobile", gateway: "vtext.com" }
];

function smsGatewayAddress(phone, carrier) {
  const digits = String(phone || "").replace(/\D/g, "");
  const entry = SMS_CARRIERS.find((item) => item.value === carrier);
  if (!digits || !entry) return null;
  return `${digits}@${entry.gateway}`;
}

function applyChecklistToggle(checklist, itemId, done) {
  const next = checklist.map((item) => (item.id === itemId ? { ...item, done } : { ...item }));
  const target = next.find((item) => item.id === itemId);
  if (!target) return next;
  const children = next.filter((item) => item.parentId === itemId);
  children.forEach((child) => { child.done = done; });
  if (target.parentId) {
    const parent = next.find((item) => item.id === target.parentId);
    if (parent) {
      const siblings = next.filter((item) => item.parentId === target.parentId);
      parent.done = siblings.length > 0 && siblings.every((item) => item.done);
    }
  }
  return next;
}

function bucketChecklistItems(checklist) {
  const byId = new Map(checklist.map((item) => [item.id, item]));
  const isCompleted = (item) => {
    if (!item.parentId) return Boolean(item.done);
    // A sub-item's own checkbox can be ticked before its siblings, but it
    // should stay visible next to its parent until the whole group is done
    // (i.e. until the parent itself auto-completes) so checking off one
    // task doesn't strand it out of context in the flat completed section.
    const parent = byId.get(item.parentId);
    return Boolean(parent?.done);
  };
  return {
    open: checklist.filter((item) => !isCompleted(item)),
    completed: checklist.filter((item) => isCompleted(item))
  };
}

// Reorders a checklist by drag-and-drop: moves draggedId to sit immediately
// before/after targetId. A dragged item that is itself a parent (no
// parentId of its own) brings its sub-items along as one contiguous block,
// in their existing relative order, so a family never gets split apart by
// the move - only a genuine top-level/child reassignment (the existing
// indent/outdent button) changes who belongs to whom. Returns the checklist
// unchanged if either id is missing or the drop target is inside the
// dragged item's own block (dragging a parent onto one of its own children
// is a no-op, not a hierarchy change).
// A checklist item and its sub-items travel as one. These rules are what keeps them tied: a sub-item always belongs to the item it is
// shown under, and nesting never goes deeper than one level.
function checklistBlock(checklist, itemId) {
  const first = checklist.find((item) => item.id === itemId);
  if (!first) return [];
  return [first, ...checklist.filter((item) => item.parentId === itemId && item.id !== itemId)];
}

// Where a block lands when dropped on `targetId`: its position in `rest` (the list without the block) and, for a single item, whose
// sub-item it becomes. Dropping among sub-items joins them; dropping just under an item that has sub-items makes it the first one. An item
// with sub-items of its own never goes inside another family.
function checklistDropSpot(checklist, rest, block, targetId, insertAfter) {
  const targetIndex = rest.findIndex((item) => item.id === targetId);
  if (targetIndex === -1) return { index: rest.length, parentId: "" };
  const target = rest[targetIndex];
  const parent = target.parentId ? rest.find((item) => item.id === target.parentId) : null;
  const beside = targetIndex + (insertAfter ? 1 : 0);
  if (block.length > 1) {
    const head = parent || target;
    let lastOfFamily = rest.indexOf(head);
    rest.forEach((item, index) => { if (item.parentId === head.id) lastOfFamily = index; });
    return { index: insertAfter ? lastOfFamily + 1 : rest.indexOf(head), parentId: "" };
  }
  if (parent) return { index: beside, parentId: parent.id };
  const hasSubItems = checklist.some((item) => item.parentId === target.id);
  return { index: beside, parentId: insertAfter && hasSubItems ? target.id : "" };
}

// An unfinished item joining a finished one reopens it, or the new arrival would be filed away under "completed" unseen.
function placeChecklistBlock(rest, block, spot) {
  const [first, ...others] = block;
  const placed = [{ ...first, parentId: spot.parentId }, ...others];
  const next = [...rest.slice(0, spot.index), ...placed, ...rest.slice(spot.index)];
  if (!spot.parentId || first.done) return next;
  return next.map((item) => (item.id === spot.parentId && item.done ? { ...item, done: false } : item));
}

function moveChecklistItem(checklist, draggedId, targetId, insertAfter) {
  if (!draggedId || !targetId || draggedId === targetId) return checklist;
  const block = checklistBlock(checklist, draggedId);
  if (!block.length || block.some((item) => item.id === targetId) || !checklist.some((item) => item.id === targetId)) return checklist;
  const ids = new Set(block.map((item) => item.id));
  const rest = checklist.filter((item) => !ids.has(item.id));
  return placeChecklistBlock(rest, block, checklistDropSpot(checklist, rest, block, targetId, insertAfter));
}

// The same move into another note's list. With no `targetId` the item goes to the end. `makeId` renames anything that would clash there.
function moveChecklistItemToNote(source, destination, itemId, targetId, insertAfter, makeId) {
  const block = checklistBlock(source, itemId);
  if (!block.length) return { source, destination };
  const ids = new Set(block.map((item) => item.id));
  const taken = new Set(destination.map((item) => item.id));
  const renamed = new Map();
  block.forEach((item) => { if (taken.has(item.id) && makeId) renamed.set(item.id, makeId()); });
  // Guest-change marks belong to the note they were made on.
  const travelling = block.map(({ guest, ...item }) => ({ ...item, id: renamed.get(item.id) || item.id, parentId: renamed.get(item.parentId) || item.parentId || "" }));
  const spot = targetId ? checklistDropSpot(destination, destination, travelling, targetId, insertAfter) : { index: destination.length, parentId: "" };
  return { source: source.filter((item) => !ids.has(item.id)), destination: placeChecklistBlock(destination, travelling, spot) };
}

// Move up / Move down: past the neighbouring item and its family, without changing who anything belongs to. Neighbours are the ones shown
// beside it, so a finished item filed under "completed" is stepped over.
function stepChecklistItem(checklist, itemId, direction) {
  const item = checklist.find((entry) => entry.id === itemId);
  if (!item) return checklist;
  const siblings = checklist.filter((entry) => (entry.parentId || "") === (item.parentId || "") && (item.parentId || entry.done === item.done));
  const neighbour = siblings[siblings.indexOf(item) + (direction < 0 ? -1 : 1)];
  if (!neighbour) return checklist;
  const block = checklistBlock(checklist, itemId);
  const ids = new Set(block.map((entry) => entry.id));
  const rest = checklist.filter((entry) => !ids.has(entry.id));
  const theirs = checklistBlock(rest, neighbour.id);
  const at = direction < 0 ? rest.indexOf(theirs[0]) : Math.max(...theirs.map((entry) => rest.indexOf(entry))) + 1;
  return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

// Make sub-item / Move to top level. An item made a sub-item brings its own sub-items alongside it; one moved out goes after its old
// family, so the items left behind stay under their parent.
function toggleChecklistIndent(checklist, itemId) {
  const index = checklist.findIndex((entry) => entry.id === itemId);
  if (index < 0) return checklist;
  const item = checklist[index];
  if (item.parentId) {
    const family = checklist.filter((entry) => entry.parentId === item.parentId);
    const after = Math.max(...family.map((entry) => checklist.indexOf(entry)));
    const next = checklist.map((entry) => (entry.id === itemId ? { ...entry, parentId: "" } : entry));
    const [moved] = next.splice(index, 1);
    next.splice(after, 0, moved);
    return next;
  }
  const parent = [...checklist.slice(0, index)].reverse().find((candidate) => !candidate.parentId);
  if (!parent) return checklist;
  return checklist.map((entry) => {
    if (entry.id === itemId) return { ...entry, parentId: parent.id };
    if (entry.parentId === itemId) return { ...entry, parentId: parent.id };
    return entry.id === parent.id && entry.done && !item.done ? { ...entry, done: false } : entry;
  });
}

// Generic drag-and-drop reorder for a flat list of objects keyed by id (no
// parent/child grouping, unlike moveChecklistItem) - used for account
// ordering on the Wealth page, and reusable for any other flat draggable
// list. Returns the list unchanged if either id is missing or unknown.
function moveArrayItemById(list, draggedId, targetId, insertAfter) {
  if (!draggedId || !targetId || draggedId === targetId) return list;
  if (!list.some((item) => item.id === draggedId) || !list.some((item) => item.id === targetId)) return list;
  const dragged = list.find((item) => item.id === draggedId);
  const rest = list.filter((item) => item.id !== draggedId);
  const targetIndex = rest.findIndex((item) => item.id === targetId);
  const insertAt = insertAfter ? targetIndex + 1 : targetIndex;
  rest.splice(insertAt, 0, dragged);
  return rest;
}

// Same drag-and-drop reorder as moveArrayItemById, but block-aware: a Net
// worth grouped holdings card (a brokerage/retirement account's several
// stock/fund rows sharing one groupId) has to move as one contiguous unit,
// not just its first row - so items are keyed by groupId||id, and dragging
// a group's key moves every item sharing it together, in their existing
// relative order. A plain (non-holding) asset has no groupId, so its key is
// just its own id and it behaves exactly like moveArrayItemById's single
// item. Inserting "after" a multi-item target group lands past its last
// item, not its first, so the group never gets split by the inserted block.
function moveNetWorthAssetBlock(assets, draggedKey, targetKey, insertAfter) {
  if (!draggedKey || !targetKey || draggedKey === targetKey) return assets;
  const keyOf = (item) => item.groupId || item.id;
  if (!assets.some((item) => keyOf(item) === draggedKey) || !assets.some((item) => keyOf(item) === targetKey)) return assets;
  const draggedBlock = assets.filter((item) => keyOf(item) === draggedKey);
  const rest = assets.filter((item) => keyOf(item) !== draggedKey);
  const targetIndex = rest.findIndex((item) => keyOf(item) === targetKey);
  let insertAt = targetIndex;
  if (insertAfter) {
    while (insertAt < rest.length && keyOf(rest[insertAt]) === targetKey) insertAt += 1;
  }
  rest.splice(insertAt, 0, ...draggedBlock);
  return rest;
}

// A retirement account (401k/IRA) holds the same kind of positions a
// brokerage does - stocks and mutual funds - so it goes through the exact
// same grouped-holdings UI as "stock", just under its own assetClass for
// anyone who wants to keep the two visually/semantically distinct.
function isHoldingAssetClass(assetClass) {
  return assetClass === "stock" || assetClass === "retirement";
}

// Groups flat net-worth stock/mutual-fund holdings into one card per
// brokerage/retirement account. A holding created via the bulk/manage-
// holdings dialog carries an explicit groupId/groupName; a legacy solo
// holding (added one at a time before grouping existed) has neither, so it
// falls back to being its own single-holding group keyed by its own id -
// every holding-class asset ends up in exactly one group, none dropped
// silently.
function groupStockHoldings(assets) {
  const groups = [];
  const byKey = new Map();
  assets.filter((item) => isHoldingAssetClass(item.assetClass)).forEach((item) => {
    const key = item.groupId || item.id;
    if (!byKey.has(key)) {
      const group = { groupId: key, groupName: item.groupName || item.name, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    byKey.get(key).items.push(item);
  });
  return groups;
}

// A grouped holding card shows one label for the whole group ("Stocks",
// "Mutual Funds", or "Mixed") instead of a per-holding asset-class field -
// derived from each item's holdingType so the label stays accurate as
// holdings are added/removed/edited in the Manage holdings modal.
function assetClassLabelForHoldings(items) {
  const types = new Set(items.map((item) => item.holdingType || "stock"));
  if (types.size > 1) return "Mixed";
  if (types.has("cash")) return "Cash";
  return types.has("fund") ? "Mutual Funds" : "Stocks";
}

// The chip label for one holding in a card: its symbol, or "Cash" for a cash holding, else its name.
function holdingChipLabel(item) {
  return item.holdingType === "cash" ? "Cash" : (item.symbol || item.name);
}

// Gain/loss for one holding, from its average cost basis (what was paid
// per share) vs its current price. costBasis defaults to 0 (never set) on
// older holdings, which would read as a nonsensical -100% loss - callers
// should treat hasCostBasis:false as "no gain/loss to show" rather than
// rendering the zeroed-out numbers.
function holdingGainLoss(item) {
  const shares = Number(item.shares || 0);
  const price = Number(item.price || 0);
  const costBasis = Number(item.costBasis || 0);
  const hasCostBasis = costBasis > 0;
  const amount = hasCostBasis ? (price - costBasis) * shares : 0;
  const percent = hasCostBasis ? ((price - costBasis) / costBasis) * 100 : 0;
  return { amount, percent, hasCostBasis };
}

// Aggregates gain/loss across every holding in a group that has a cost
// basis set - holdings without one (never priced in) are excluded from
// both sides of the ratio rather than silently treated as break-even,
// which would understate the real percent move of the ones that do.
function groupGainLoss(items) {
  const priced = items.filter((item) => Number(item.costBasis || 0) > 0);
  if (!priced.length) return { amount: 0, percent: 0, hasCostBasis: false };
  const amount = priced.reduce((sum, item) => sum + holdingGainLoss(item).amount, 0);
  const costTotal = priced.reduce((sum, item) => sum + Number(item.costBasis || 0) * Number(item.shares || 0), 0);
  const percent = costTotal > 0 ? (amount / costTotal) * 100 : 0;
  return { amount, percent, hasCostBasis: true };
}

// The debt payoff progress bar needs a real percent-paid-off, but debts
// only ever store their current balance, not an original one. Derive it
// from payment history instead: every logged payment's principal portion
// reduced the balance from some original amount, so balance + sum(principal
// paid) reconstructs that original amount without a new schema field.
function debtPayoffProgressPercent(debt) {
  const principalPaid = (debt.payments || []).reduce((sum, payment) => sum + Number(payment.principal || 0), 0);
  const originalBalance = Number(debt.balance || 0) + principalPaid;
  if (originalBalance <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((principalPaid / originalBalance) * 100)));
}

function findChecklistDuplicate(checklist, text, parentId = "") {
  const normalized = String(text || "").trim().toLowerCase();
  if (!normalized) return null;
  const scopeParentId = parentId || "";
  return checklist.find((item) => (item.parentId || "") === scopeParentId && String(item.text || "").trim().toLowerCase() === normalized) || null;
}

// label is always the real Monday-Sunday span (never clamped to the
// month), even though a week's number/position is still driven by which
// calendar month it falls in - a boundary week genuinely spans two months
// (e.g. Jul 27-Aug 2 for August's "Week 1"), and showing a clamped 1-2 day
// stub instead ("Aug 1-Aug 2") reads as a broken/random date range rather
// than a real week. The grid this feeds (Meals) already dims the days that
// spill outside the selected month, so an unclamped label matches what's
// actually rendered underneath it.
function mealWeeksForMonth(monthValue) {
  const [year, month] = monthValue.split("-").map(Number);
  const firstDay = new Date(year, month - 1, 1);
  const lastDay = new Date(year, month, 0);
  const firstMonday = new Date(firstDay);
  const mondayOffset = (firstDay.getDay() + 6) % 7;
  firstMonday.setDate(firstDay.getDate() - mondayOffset);
  const weeks = [];
  for (let cursor = new Date(firstMonday), number = 1; cursor <= lastDay; number += 1, cursor.setDate(cursor.getDate() + 7)) {
    const end = new Date(cursor);
    end.setDate(end.getDate() + 6);
    const startLabel = cursor.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const endLabel = end.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    weeks.push({ number, label: `${startLabel}–${endLabel}`, start: new Date(cursor) });
  }
  return weeks;
}

// Which week (per mealWeeksForMonth) contains "today" - falls back to week 1
// when today isn't inside monthValue at all (viewing a past/future month).
function currentMealWeekNumber(monthValue, today = new Date()) {
  const weeks = mealWeeksForMonth(monthValue);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const match = weeks.find((week) => {
    const end = new Date(week.start);
    end.setDate(end.getDate() + 6);
    return startOfToday >= week.start && startOfToday <= end;
  });
  return match ? match.number : 1;
}

function groupPlanTasksByBucket(tasks) {
  return {
    daily: tasks.filter((task) => task.bucket === "daily"),
    weekly: tasks.filter((task) => task.bucket === "weekly"),
    monthly: tasks.filter((task) => task.bucket === "monthly")
  };
}

function validateJournalPayload(body, maxPhotosPerEntry = 8) {
  if (!body || !Array.isArray(body.entries)) return "Invalid journal payload";
  for (const entry of body.entries) {
    if (Array.isArray(entry.photos) && entry.photos.length > maxPhotosPerEntry) {
      return "Each journal entry supports at most 8 photos";
    }
  }
  return null;
}

const WEEKDAY_INDEXES = [1, 2, 3, 4, 5];

function parseDateKey(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function dailyTaskOccursOnDate(task, dateKey) {
  if (!task.anchorDate || dateKey < task.anchorDate) return false;
  const recurrence = task.recurrence || "none";
  if (recurrence === "none") return dateKey === task.anchorDate;
  const anchor = parseDateKey(task.anchorDate);
  const target = parseDateKey(dateKey);
  if (recurrence === "daily") return true;
  if (recurrence === "weekdays") return WEEKDAY_INDEXES.includes(target.getDay());
  if (recurrence === "weekly") return anchor.getDay() === target.getDay();
  if (recurrence === "monthly") return anchor.getDate() === target.getDate();
  return dateKey === task.anchorDate;
}

// The calendar date a birthday/anniversary falls on in a given year, derived
// from its stable "MM-DD" (clamped for years without a Feb 29, etc).
function annualEventDate(event, year) {
  const [month, requestedDay] = String(event.monthDay || event.date?.slice(5) || "01-01").split("-").map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return new Date(year, month - 1, Math.min(requestedDay, lastDay));
}

// This year's occurrence if it hasn't passed yet, otherwise next year's —
// so a reminder always points at a real upcoming date, never a stale one.
function nextAnnualEventDate(event, referenceDate = new Date()) {
  const referenceMidnight = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const candidate = annualEventDate(event, referenceDate.getFullYear());
  if (candidate >= referenceMidnight) return candidate;
  return annualEventDate(event, referenceDate.getFullYear() + 1);
}

// The due date for a birthday/anniversary reminder, derived from the next
// upcoming occurrence minus reminderDays, at the given hour/minute.
// CLIENT-SIDE USE ONLY: this reads the wall-clock hour/minute via ambient
// local Date methods (setHours/getFullYear/etc), which only produces the
// intended instant when run in the user's own timezone (the browser). Do not
// call this on the server — a Cloud Run container's ambient timezone (UTC)
// won't match the user's real timezone and will silently compute the wrong
// absolute instant. Server code should use rollAnnualNotifyAtForward instead,
// which advances an already-correct client-computed instant by whole years
// without ever re-deriving hour/minute from scratch.
function annualEventNotifyAt(event, referenceDate = new Date()) {
  const occursOn = nextAnnualEventDate(event, referenceDate);
  const notifyDate = new Date(occursOn);
  notifyDate.setDate(notifyDate.getDate() - Number(event.reminderDays || 0));
  const [hour, minute] = String(event.dateTime?.slice(11, 16) || "09:00").split(":").map(Number);
  notifyDate.setHours(hour, minute, 0, 0);
  return notifyDate.toISOString();
}

// Timezone-agnostic: advances an already-computed notifyAt instant forward by
// whole years (pure UTC arithmetic) until it's no longer in the past, without
// ever re-deriving the hour/minute from monthDay + assumed local time. This is
// what makes it safe to call from the server, which may run in a different
// timezone than the client that originally localized this instant.
function rollAnnualNotifyAtForward(notifyAt, referenceDate = new Date()) {
  if (!notifyAt) return null;
  const date = new Date(notifyAt);
  if (Number.isNaN(date.getTime())) return null;
  let guard = 0;
  while (date.getTime() < referenceDate.getTime() && guard < 200) {
    date.setUTCFullYear(date.getUTCFullYear() + 1);
    guard += 1;
  }
  return date.toISOString();
}

function isDailyTaskDoneOnDate(task, dateKey) {
  return (task.completedDates || []).includes(dateKey);
}

function toggleDailyTaskDoneOnDate(task, dateKey) {
  const completedDates = task.completedDates || [];
  const isDone = completedDates.includes(dateKey);
  return {
    ...task,
    completedDates: isDone ? completedDates.filter((date) => date !== dateKey) : [...completedDates, dateKey]
  };
}

// Plan: a date key moved by a number of days ("2026-11-27", -1 -> "2026-11-26").
function planShiftDateKey(key, days) {
  const date = parseDateKey(key);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// Plan: one-time tasks left undone on an earlier day (the last `lookbackDays`). Repeating tasks recur by themselves, and a task finished on its own
// day is finished, so neither is listed.
function unfinishedEarlierTasks(tasks, todayKey, lookbackDays = 14) {
  const from = planShiftDateKey(todayKey, -lookbackDays);
  return (tasks || []).filter((task) => task.bucket === "daily" && (task.recurrence || "none") === "none"
    && task.anchorDate && task.anchorDate < todayKey && task.anchorDate >= from && !isDailyTaskDoneOnDate(task, task.anchorDate));
}

// Plan: moves those tasks to `todayKey` (a start time is kept; the move is recorded so Undo can put each back). Returns the moved ids.
function rollTasksToDate(tasks, ids, todayKey) {
  const moved = [];
  (tasks || []).forEach((task) => {
    if (!ids.includes(task.id)) return;
    task.rolledFrom = task.anchorDate;
    task.anchorDate = todayKey;
    moved.push(task.id);
  });
  return moved;
}

// Plan: puts rolled tasks back on the day they came from.
function undoRollTasks(tasks, ids) {
  (tasks || []).forEach((task) => {
    if (!ids.includes(task.id) || !task.rolledFrom) return;
    task.anchorDate = task.rolledFrom;
    delete task.rolledFrom;
  });
}

// Plan, first-use help for an empty day: yesterday's one-time tasks (copied as new tasks for today) and the open checklist items of the newest
// note that has some. Pure: it only reads.
function planDaySuggestions({ tasks, notes, todayKey }) {
  const yesterday = planShiftDateKey(todayKey, -1);
  const yesterdays = (tasks || []).filter((task) => task.bucket === "daily" && task.anchorDate === yesterday && (task.recurrence || "none") === "none");
  const note = (notes || []).filter((item) => !item.trashed && !item.archived && (item.checklist || []).some((entry) => !entry.done && String(entry.text || "").trim()))[0] || null;
  return {
    yesterday: yesterdays.map((task) => ({ title: task.title, startTime: task.startTime || "", durationMinutes: task.durationMinutes || 30 })),
    note: note ? { id: note.id, title: note.title || "Untitled note", items: note.checklist.filter((entry) => !entry.done && String(entry.text || "").trim()).map((entry) => entry.text.trim()) } : null
  };
}

// Notes: the order a board shows. Pinned first; then notes the person has placed by hand (sortOrder, ascending); notes never placed (new
// ones, copies) sit above those, newest first - so a new note still lands on top.
function compareNotes(a, b) {
  if (Boolean(a.pinned) !== Boolean(b.pinned)) return Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
  const aPlaced = typeof a.sortOrder === "number";
  const bPlaced = typeof b.sortOrder === "number";
  if (aPlaced !== bPlaced) return aPlaced ? 1 : -1;
  if (aPlaced && a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return String(b.createdAt).localeCompare(String(a.createdAt));
}

// Notes: places `movedId` just before `targetId` (or last when targetId is empty) among the notes now shown, then records that order on those
// notes. A note stays inside its own pinned/unpinned group. Returns false when nothing could move.
function reorderNotes(entries, visibleIds, movedId, targetId) {
  const byId = new Map((entries || []).map((note) => [note.id, note]));
  const moved = byId.get(movedId);
  if (!moved || movedId === targetId || !visibleIds.includes(movedId)) return false;
  const target = targetId ? byId.get(targetId) : null;
  if (target && Boolean(target.pinned) !== Boolean(moved.pinned)) return false;
  const order = visibleIds.filter((id) => id !== movedId);
  const at = targetId ? order.indexOf(targetId) : -1;
  if (targetId && at < 0) return false;
  if (at < 0) {
    // After the last note of the same group.
    let last = -1;
    order.forEach((id, index) => { if (Boolean(byId.get(id)?.pinned) === Boolean(moved.pinned)) last = index; });
    order.splice(last + 1, 0, movedId);
  } else {
    order.splice(at, 0, movedId);
  }
  order.forEach((id, index) => { const note = byId.get(id); if (note) note.sortOrder = index; });
  return true;
}

// Notes: one step earlier (-1) or later (1) among the notes now shown, inside the same pinned group (the keyboard and touch way to reorder).
function moveNoteBy(entries, visibleIds, noteId, delta) {
  const byId = new Map((entries || []).map((note) => [note.id, note]));
  const note = byId.get(noteId);
  if (!note) return false;
  const group = visibleIds.filter((id) => Boolean(byId.get(id)?.pinned) === Boolean(note.pinned));
  const at = group.indexOf(noteId);
  const to = at + delta;
  if (at < 0 || to < 0 || to >= group.length) return false;
  const targetId = delta < 0 ? group[to] : (group[to + 1] || "");
  return reorderNotes(entries, visibleIds, noteId, targetId);
}

// Notes: where a search term was found, for the hint under a matching card ("Matches: title, checklist 'Milk'"). Empty when there is no term.
function noteMatchLocations(note, query) {
  const term = String(query || "").trim().toLowerCase();
  if (!term) return [];
  const has = (text) => String(text || "").toLowerCase().includes(term);
  const found = [];
  if (has(note.title)) found.push("title");
  if (has(note.body)) found.push("note text");
  (note.labels || []).filter(has).forEach((label) => found.push(`label ${label}`));
  const items = (note.checklist || []).filter((item) => has(item.text));
  items.slice(0, 2).forEach((item) => found.push(`item "${String(item.text).trim().slice(0, 28)}"`));
  if (items.length > 2) found.push(`${items.length - 2} more items`);
  return found;
}

// Plan <- Calendar: a calendar item copied into Plan keeps where it came from, so it is never offered twice and can link back.
// An item is { sourceKind: "chore"|"event", sourceId, date: "YYYY-MM-DD", title, label, startTime }.
function planCalendarTaskKey(item) {
  return `${item.sourceKind}:${item.sourceId}:${item.date}`;
}

// The items not yet copied into Plan (a copy the person deleted is offered again).
function planCalendarItemsNotAdded(items, tasks) {
  const added = new Set((tasks || []).map((task) => task.source && task.source.kind === "calendar" ? planCalendarTaskKey(task.source) : "").filter(Boolean));
  return (items || []).filter((item) => !added.has(planCalendarTaskKey(item)));
}

// The Plan task a calendar item becomes: a one-time task on the item's own day, with its time when the calendar has one.
// With { syncDone: true } (and an item that can sync: a chore or a one-time reminder) ticking the task in Plan also marks it done in the Calendar.
function planTaskFromCalendarItem(item, id, nowIso, options = {}) {
  return {
    id, title: item.title, notes: "", bucket: "daily", anchorDate: item.date, createdAt: nowIso, subtasks: [],
    startTime: item.startTime || "", durationMinutes: Number(item.durationMinutes) > 0 ? Number(item.durationMinutes) : 30, recurrence: "none", completedDates: [],
    source: { kind: "calendar", sourceKind: item.sourceKind, sourceId: item.sourceId, date: item.date, label: item.label || "", syncDone: Boolean(options.syncDone && item.syncable), ...(item.url ? { url: item.url } : {}) }
  };
}

// Whether a calendar item's done state can follow a Plan task: a chore's occurrence, or a reminder that does not repeat (a repeating reminder
// moves to its next date when finished, and birthdays have their own "wished" tracking: both stay Calendar-only).
function calendarItemCanSyncDone(item, event) {
  if (item.sourceKind === "chore") return true;
  return item.sourceKind === "event" && Boolean(event) && event.type === "reminder" && (!event.recurrence || event.recurrence === "once");
}

// Marks the calendar side done (or not done) for the person, the way the Calendar's own buttons do. `calendar` is state.calendar. Returns true
// when something was set.
function applyPlanDoneToCalendar(calendar, source, done, viewerKey) {
  if (!source || !source.syncDone || !calendar) return false;
  if (source.sourceKind === "chore") {
    const chore = (calendar.chores || []).find((item) => item.id === source.sourceId);
    if (!chore) return false;
    const assignees = chore.assignees || [];
    const key = assignees.length && assignees.some((assignee) => assignee.key === viewerKey) ? viewerKey : "household";
    chore.completedBy = chore.completedBy || {};
    const list = chore.completedBy[source.date] || [];
    chore.completedBy[source.date] = done ? [...new Set([...list, key])] : list.filter((entry) => entry !== key);
    return true;
  }
  if (source.sourceKind === "event") {
    const event = (calendar.events || []).find((item) => item.id === source.sourceId);
    if (!event || !calendarItemCanSyncDone({ sourceKind: "event" }, event)) return false;
    const list = event.completedBy || [];
    event.completedBy = done ? [...new Set([...list, viewerKey])] : list.filter((entry) => entry !== viewerKey);
    return true;
  }
  return false;
}

// Plan <- Notes: the open items of the household's to-do (checklist) notes, minus the ones already copied into Plan. A note item has no date, so
// these are offered for whichever day Plan is showing. Each is { noteId, noteTitle, itemId, text, key }.
function planNoteItems(notes, tasks) {
  const added = new Set((tasks || []).map((task) => task.source && task.source.kind === "note" ? `${task.source.noteId}:${task.source.itemId}` : "").filter(Boolean));
  const found = [];
  (notes || []).forEach((note) => {
    if (!note || note.trashed || note.archived) return;
    (note.checklist || []).forEach((entry) => {
      const text = String(entry.text || "").trim();
      const key = `${note.id}:${entry.id}`;
      if (!entry.id || !text || entry.done || added.has(key)) return;
      found.push({ noteId: note.id, noteTitle: note.title || "Untitled note", itemId: entry.id, text, key });
    });
  });
  return found;
}

// The Plan task a note item becomes: a one-time task on the chosen day. With { syncDone: true } ticking it in Plan also ticks the note item.
function planTaskFromNoteItem(item, id, dateKey, nowIso, options = {}) {
  return {
    id, title: item.text, notes: "", bucket: "daily", anchorDate: dateKey, createdAt: nowIso, subtasks: [],
    startTime: "", durationMinutes: 30, recurrence: "none", completedDates: [],
    source: { kind: "note", noteId: item.noteId, itemId: item.itemId, label: item.noteTitle || "", syncDone: Boolean(options.syncDone) }
  };
}

// Ticks (or unticks) the note item a Plan task came from, like the note's own checkbox. `notes` is state.notes.entries. True when something changed.
function applyPlanDoneToNote(notes, source, done) {
  if (!source || source.kind !== "note" || !source.syncDone) return false;
  const note = (notes || []).find((entry) => entry.id === source.noteId);
  if (!note || !(note.checklist || []).some((entry) => entry.id === source.itemId)) return false;
  note.checklist = applyChecklistToggle(note.checklist, source.itemId, Boolean(done));
  return true;
}

// ---- Recipes: several videos of the same recipe, merged into one ----------------------------------------------------------------------------
// Each reading of a video gives a draft { name, ingredients[], steps[], tips[{text, important}], calories, protein, sourceUrl, sourceLabel }. Merging a
// second draft into the first keeps ONE recipe and writes down what the videos disagree on, instead of silently picking a winner:
//   - ingredients are matched by what they are ("1 tsp salt" and "2 tsp salt" are the same ingredient, different amounts); ones only one video has are
//     added, and both facts are noted
//   - steps are matched by their words; a step the first video has no match for is noted (the step list itself stays the first video's)
//   - tips are joined (a tip either video marks Important stays Important); calories and protein fill a gap or note a real difference
const RECIPE_UNIT_WORDS = "cups?|c|tbsps?|tablespoons?|tsps?|teaspoons?|g|gm|grams?|kg|ml|l|litres?|liters?|oz|ounces?|lbs?|pounds?|pinch(?:es)?|dash(?:es)?|cloves?|inch(?:es)?|pieces?|strands?|sprigs?|stems?|glasses?|bunch(?:es)?|cans?|packets?|slices?|handfuls?|large|medium|small";

// What an ingredient line IS, without amounts, units, or preparation words: "2 cloves garlic, minced" -> "garlic".
function recipeIngredientKey(line) {
  let text = String(line || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[,;].*$/, " ").replace(/\s+[-–—]\s+.*$/, " ");
  text = text.replace(/[\d½¼¾⅓⅔.\/]+/g, " ");
  text = text.replace(new RegExp(`\\b(?:${RECIPE_UNIT_WORDS})\\b\\.?`, "g"), " ");
  text = text.replace(/\b(?:of|a|an|the|fresh|freshly|finely|roughly|chopped|minced|diced|sliced|ground|optional|to taste|as needed|about|approx|approximately)\b/g, " ");
  text = text.replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  return text.split(" ").filter(Boolean).map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word)).join(" ");
}

// The amount at the front of an ingredient line ("1 1/2 tsp", "2 cups"), lower-case with single spaces; "" when there is none.
function recipeIngredientQuantity(line) {
  const match = String(line || "").toLowerCase().match(new RegExp(`^\\s*(?:about|approx\\.?|approximately|~)?\\s*([\\d½¼¾⅓⅔.\\/]+(?:\\s+[\\d½¼¾⅓⅔.\\/]+)?(?:\\s*(?:-|–|to)\\s*[\\d½¼¾⅓⅔.\\/]+)?\\s*(?:(?:${RECIPE_UNIT_WORDS})\\b\\.?)?)`));
  return match ? match[1].replace(/\s+/g, " ").trim() : "";
}

// "500 grams" and "500 g" are the same amount: units are compared in one spelling.
const RECIPE_UNIT_SPELLINGS = [[/\b(?:grams?|gm|gms)\b/g, "g"], [/\b(?:tablespoons?|tbsps?|tbs)\b/g, "tbsp"], [/\b(?:teaspoons?|tsps?)\b/g, "tsp"], [/\b(?:cups?|c)\b/g, "cup"], [/\b(?:ounces?|ozs?)\b/g, "oz"], [/\b(?:pounds?|lbs?)\b/g, "lb"], [/\b(?:kilograms?|kgs?)\b/g, "kg"], [/\b(?:millilit(?:re|er)s?|mls?)\b/g, "ml"], [/\b(?:lit(?:re|er)s?|l)\b/g, "l"], [/\b(?:cloves?)\b/g, "clove"], [/\b(?:pieces?)\b/g, "piece"]];
function recipeQuantityForCompare(quantity) {
  let text = String(quantity || "").toLowerCase().replace(/\s+/g, " ").trim();
  RECIPE_UNIT_SPELLINGS.forEach(([pattern, unit]) => { text = text.replace(pattern, unit); });
  return text.replace(/\s/g, "");
}

const RECIPE_STEP_STOP_WORDS = new Set(["the", "and", "then", "with", "until", "into", "for", "add", "this", "that", "your", "from", "are", "will", "have", "also", "all", "can", "you", "about", "some"]);
function recipeStepTokens(step) {
  return new Set(String(step || "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter((word) => word.length >= 3 && !RECIPE_STEP_STOP_WORDS.has(word)).map((word) => (word.length > 4 && word.endsWith("s") ? word.slice(0, -1) : word)));
}
function recipeTokenOverlap(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  a.forEach((word) => { if (b.has(word)) shared += 1; });
  return shared / (a.size + b.size - shared);
}

// The draft a saved recipe stands for (to add another video to it).
function recipeDraftFromRecipe(recipe) {
  const sources = Array.isArray(recipe.sources) && recipe.sources.length ? recipe.sources : (recipe.sourceUrl ? [{ url: recipe.sourceUrl, label: "" }] : []);
  return {
    name: recipe.name || "", ingredients: [...(recipe.ingredients || [])], steps: [...(recipe.steps || [])],
    tips: (recipe.tips || []).map((tip) => ({ text: tip.text, important: Boolean(tip.important) })),
    calories: Number(recipe.calories || 0), protein: Number(recipe.protein || 0),
    sourceUrl: recipe.sourceUrl || sources[0]?.url || "", sourceLabel: "", used: [],
    sources, differences: (recipe.differences || []).map((entry) => ({ source: entry.source, notes: [...(entry.notes || [])] })),
    versionCount: Math.max(1, sources.length, (recipe.differences || []).length + 1)
  };
}

// Merges `incoming` (a newly read video) into `base` (what the recipe is so far). Neither is changed; the merged draft is returned, with
// `sources` (every video's link), `differences` ([{ source, notes[] }], one entry per merged video) and `versionCount`.
function mergeRecipeDrafts(base, incoming, options = {}) {
  const versionCount = Number(base.versionCount || Math.max(1, (base.sources || []).length)) + 1;
  const baseLabel = "the first video";
  const incomingLabel = options.label || `${incoming.sourceLabel ? `${incoming.sourceLabel} ` : ""}video ${versionCount}`;
  const notes = [];
  const titleCase = (text) => text.charAt(0).toUpperCase() + text.slice(1);

  // Name
  const baseName = String(base.name || "").trim();
  const incomingName = String(incoming.name || "").trim();
  const name = baseName || incomingName;
  const nameForCompare = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (baseName && incomingName && nameForCompare(baseName) !== nameForCompare(incomingName)) notes.push(`Called "${incomingName}" in ${incomingLabel}.`);

  // Ingredients
  const ingredients = [...(base.ingredients || [])];
  const byKey = new Map();
  ingredients.forEach((line) => { const key = recipeIngredientKey(line) || String(line).toLowerCase(); if (!byKey.has(key)) byKey.set(key, line); });
  const incomingKeys = new Set();
  const added = [];
  (incoming.ingredients || []).forEach((line) => {
    const key = recipeIngredientKey(line) || String(line).toLowerCase();
    incomingKeys.add(key);
    if (byKey.has(key)) {
      const had = recipeIngredientQuantity(byKey.get(key));
      const now = recipeIngredientQuantity(line);
      if (had && now && recipeQuantityForCompare(had) !== recipeQuantityForCompare(now)) notes.push(`${titleCase(key || String(line))}: ${had} in ${baseLabel}, ${now} in ${incomingLabel}.`);
      return;
    }
    byKey.set(key, line);
    ingredients.push(line);
    added.push(line);
  });
  if (added.length) notes.push(`Only in ${incomingLabel} (added to the list): ${added.join("; ")}.`);
  const missing = (base.ingredients || []).filter((line) => !incomingKeys.has(recipeIngredientKey(line) || String(line).toLowerCase()));
  if ((incoming.ingredients || []).length >= 3 && missing.length) notes.push(`Not used in ${incomingLabel}: ${missing.join("; ")}.`);

  // Steps: the first video's list stays; what the new one does that no step matches is noted.
  let steps = [...(base.steps || [])];
  if (!steps.length) steps = [...(incoming.steps || [])];
  else {
    const baseTokens = steps.map(recipeStepTokens);
    const extra = (incoming.steps || []).filter((step) => {
      const tokens = recipeStepTokens(step);
      return !baseTokens.some((candidate) => recipeTokenOverlap(candidate, tokens) >= 0.4);
    });
    extra.slice(0, 6).forEach((step) => notes.push(`${titleCase(incomingLabel)} also does: ${step}`));
    if (extra.length > 6) notes.push(`${extra.length - 6} more steps in ${incomingLabel} that the first video does not have.`);
  }

  // Tips: joined into one list, and every difference between the videos' tips is written down too (a tip only one video gives, a tip the new video
  // does not mention, a tip one video calls Important and the other does not).
  const tips = (base.tips || []).map((tip) => ({ text: tip.text, important: Boolean(tip.important) }));
  const tipKey = (tip) => (recipeStepTokens(tip.text).size ? [...recipeStepTokens(tip.text)].sort().join(" ") : String(tip.text).toLowerCase());
  const tipIndex = new Map(tips.map((tip, index) => [tipKey(tip), index]));
  const incomingTipKeys = new Set();
  const addedTips = [];
  (incoming.tips || []).forEach((tip) => {
    const key = tipKey(tip);
    incomingTipKeys.add(key);
    if (tipIndex.has(key)) {
      const existing = tips[tipIndex.get(key)];
      if (Boolean(tip.important) !== existing.important) {
        notes.push(`Tip "${existing.text}" is marked Important in ${tip.important ? incomingLabel : baseLabel} but not in ${tip.important ? baseLabel : incomingLabel}.`);
      }
      if (tip.important) existing.important = true;
      return;
    }
    tipIndex.set(key, tips.length);
    tips.push({ text: tip.text, important: Boolean(tip.important) });
    addedTips.push(tip);
  });
  addedTips.forEach((tip) => notes.push(`Tip only in ${incomingLabel}${tip.important ? " (Important)" : ""}: ${tip.text}`));
  if ((incoming.tips || []).length) {
    (base.tips || []).filter((tip) => !incomingTipKeys.has(tipKey(tip))).forEach((tip) => notes.push(`Tip not mentioned in ${incomingLabel}${tip.important ? " (Important in the first video)" : ""}: ${tip.text}`));
  } else if ((base.tips || []).length) {
    notes.push(`${titleCase(incomingLabel)} gives no tips.`);
  }

  // Calories and protein
  const figure = (label, had, now) => {
    if (!had) return now || 0;
    if (now && Math.abs(now - had) / had > 0.1) notes.push(`${label}: ${had} in ${baseLabel}, ${now} in ${incomingLabel}.`);
    return had;
  };
  const calories = figure("Calories", Number(base.calories || 0), Number(incoming.calories || 0));
  const protein = figure("Protein (g)", Number(base.protein || 0), Number(incoming.protein || 0));

  const baseSources = Array.isArray(base.sources) ? base.sources : (base.sourceUrl ? [{ url: base.sourceUrl, label: base.sourceLabel || "" }] : []);
  const sources = incoming.sourceUrl ? [...baseSources, { url: incoming.sourceUrl, label: incoming.sourceLabel || "" }] : baseSources;
  const differences = [...(base.differences || []), { source: titleCase(incomingLabel), notes: notes.length ? notes : ["Nothing different from the earlier video(s): the same recipe."] }];
  return {
    name, ingredients, steps, tips, calories, protein,
    sourceUrl: base.sourceUrl || incoming.sourceUrl || "", sourceLabel: base.sourceLabel || incoming.sourceLabel || "",
    used: [...new Set([...(base.used || []), ...(incoming.used || [])])],
    sources, differences, versionCount
  };
}

// The same merge, with the AI's judgement of what really differs (see /api/recipes/compare): its notes replace the plain-matching notes for this video, and
// the ingredients added are the ones it calls truly new (so "red chilli powder" is not added next to "chilli powder"). `ai` is { notes[], newIngredients[] }.
function mergeRecipeDraftsWithAi(base, incoming, ai, options = {}) {
  const plain = mergeRecipeDrafts(base, incoming, options);
  const ingredients = [...(base.ingredients || [])];
  const keys = new Set(ingredients.map((line) => recipeIngredientKey(line) || String(line).toLowerCase()));
  (ai.newIngredients || []).forEach((line) => {
    const key = recipeIngredientKey(line) || String(line).toLowerCase();
    if (!keys.has(key)) { keys.add(key); ingredients.push(line); }
  });
  const differences = plain.differences.slice(0, -1);
  const last = plain.differences[plain.differences.length - 1];
  differences.push({ source: last.source, ai: true, notes: (ai.notes || []).length ? ai.notes : ["Nothing different from the earlier video(s): the same recipe."] });
  return { ...plain, ingredients, differences };
}

// ---- Plan reminders and the school digest (server side uses these too) ----------------------------------------------------------------------

// "2026-12-15" + "16:30" in a time zone -> the exact instant (ISO, UTC). Daylight saving is handled by asking Intl what the zone's offset is at that moment.
function localDateTimeToUtcIso(dateKeyText, timeText, timeZone) {
  const [year, month, day] = String(dateKeyText).split("-").map(Number);
  const [hour, minute] = String(timeText || "00:00").split(":").map(Number);
  if (![year, month, day, hour, minute].every(Number.isFinite)) return "";
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (instant) => {
    try {
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: timeZone || "UTC", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(instant));
      const get = (type) => Number(parts.find((part) => part.type === type)?.value);
      return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - instant;
    } catch (_error) { return 0; }
  };
  // Two passes: the offset at the first guess, then at the corrected instant (this settles it across a daylight-saving change).
  let instant = guess - offsetAt(guess);
  instant = guess - offsetAt(instant);
  return new Date(instant).toISOString();
}

const PLAN_REMINDER_MINUTES = [0, 10, 60, 1440];

// The reminder emails a person's Plan asks for: for each task with a start time and a `remindMinutes`, every occurrence in the next `days` days
// that is not finished and not already past. Pure: `now` is a Date, `timeZone` the person's own zone.
function planReminderCandidates(plans, { now = new Date(), timeZone = "UTC", email = "", days = 14 } = {}) {
  const found = [];
  const todayKey = (() => { const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now); const get = (type) => parts.find((part) => part.type === type)?.value; return `${get("year")}-${get("month")}-${get("day")}`; })();
  (plans?.tasks || []).forEach((task) => {
    if (task.bucket !== "daily" || !task.startTime || !/^\d\d:\d\d$/.test(task.startTime) || !PLAN_REMINDER_MINUTES.includes(task.remindMinutes)) return;
    for (let offset = 0; offset < days; offset += 1) {
      const date = planShiftDateKey(todayKey, offset);
      if (!dailyTaskOccursOnDate(task, date) || isDailyTaskDoneOnDate(task, date)) continue;
      const startIso = localDateTimeToUtcIso(date, task.startTime, timeZone);
      if (!startIso) continue;
      const dueAt = new Date(Date.parse(startIso) - task.remindMinutes * 60000).toISOString();
      if (Date.parse(dueAt) < now.getTime() - 5 * 60000) continue;
      const when = task.remindMinutes === 0 ? `starting now (${task.startTime})` : task.remindMinutes === 1440 ? `tomorrow at ${task.startTime}` : task.remindMinutes === 60 ? `in 1 hour (${task.startTime})` : `in ${task.remindMinutes} minutes (${task.startTime})`;
      found.push({ sourceType: "plan-task", sourceId: `${task.id}@${date}`, title: `${task.title} - ${when}`, email, dueAt, timeZone });
    }
  });
  return found;
}

function timeToMinutes(time) {
  if (!time) return null;
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function minutesToTime(totalMinutes) {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(totalMinutes)));
  const hours = Math.floor(clamped / 60);
  const minutes = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function snapMinutes(value, step = 15) {
  return Math.round(value / step) * step;
}

// Compares a task's planned schedule against what was actually logged for one
// occurrence, so the Daily Plan can show how far off the estimate was. Deltas
// are signed minute counts (positive = started later / ran longer than
// planned); either delta is null when there isn't enough data to compute it.
function comparePlannedToActual({ plannedStartTime, plannedDurationMinutes, actualStartTime, actualEndTime }) {
  const plannedStart = timeToMinutes(plannedStartTime);
  const actualStart = timeToMinutes(actualStartTime);
  const actualEnd = timeToMinutes(actualEndTime);
  const startDeltaMinutes = plannedStart != null && actualStart != null ? actualStart - plannedStart : null;
  const durationDeltaMinutes = actualStart != null && actualEnd != null && plannedDurationMinutes != null
    ? (actualEnd - actualStart) - plannedDurationMinutes
    : null;
  return { startDeltaMinutes, durationDeltaMinutes };
}

// Positions overlapping timeline blocks side-by-side instead of stacked on
// top of each other (where the last-rendered block would fully hide the
// others). Items in the same connected cluster of overlapping times share
// the same column count, so each gets an equal fractional width; items
// that don't overlap anything keep full width (column 0 of 1).
function layoutTimelineBlocks(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const clusters = [];
  let currentCluster = [];
  let currentClusterEnd = -Infinity;
  for (const item of sorted) {
    if (currentCluster.length === 0 || item.start < currentClusterEnd) {
      currentCluster.push(item);
      currentClusterEnd = Math.max(currentClusterEnd, item.end);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      currentClusterEnd = item.end;
    }
  }
  if (currentCluster.length) clusters.push(currentCluster);

  const layout = new Map();
  clusters.forEach((cluster) => {
    const columnEnds = [];
    cluster.forEach((item) => {
      let columnIndex = columnEnds.findIndex((end) => end <= item.start);
      if (columnIndex === -1) {
        columnIndex = columnEnds.length;
        columnEnds.push(item.end);
      } else {
        columnEnds[columnIndex] = item.end;
      }
      layout.set(item.id, { column: columnIndex });
    });
    const columns = columnEnds.length;
    cluster.forEach((item) => { layout.get(item.id).columns = columns; });
  });

  return items.map((item) => ({ id: item.id, ...(layout.get(item.id) || { column: 0, columns: 1 }) }));
}

function sanitizeFilename(rawName) {
  const stripped = String(rawName || "")
    .replace(/[/\\]/g, "_")
    .replace(/\.\./g, "_")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f]/g, "")
    .trim()
    .replace(/\s+/g, " ");
  const truncated = stripped.slice(0, 200).trim();
  return truncated || "file";
}

function buildDocumentObjectPath(householdId, documentId, filename) {
  if (!householdId || !documentId) return null;
  return `documents/${householdId}/${documentId}/${sanitizeFilename(filename)}`;
}

function wouldCreateFolderCycle(folders, folderId, newParentId) {
  if (!newParentId) return false;
  if (folderId === newParentId) return true;
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  let cursor = byId.get(newParentId);
  const seen = new Set();
  while (cursor) {
    if (cursor.id === folderId) return true;
    if (seen.has(cursor.id)) return false;
    seen.add(cursor.id);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
  }
  return false;
}

function buildFolderTree(folders) {
  const byParent = new Map();
  folders.forEach((folder) => {
    const key = folder.parentId || "";
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(folder);
  });
  const attachChildren = (folder) => ({ ...folder, children: (byParent.get(folder.id) || []).map(attachChildren) });
  return (byParent.get("") || []).map(attachChildren);
}

// Every folder id in the subtree rooted at rootId - the root itself plus
// every descendant subfolder, at any depth - so deleting a folder can
// cascade to its whole subtree (and every document filed anywhere in it)
// in one step instead of requiring a household to empty it by hand first.
// Returns just [rootId] when the folder has no children.
function collectDescendantFolderIds(folders, rootId) {
  const byParent = new Map();
  folders.forEach((folder) => {
    const key = folder.parentId || "";
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(folder.id);
  });
  const ids = [rootId];
  const queue = [rootId];
  while (queue.length) {
    const current = queue.shift();
    (byParent.get(current) || []).forEach((childId) => {
      ids.push(childId);
      queue.push(childId);
    });
  }
  return ids;
}

// How many times a paycheck has landed by referenceDateKey: recurring
// paychecks (weekly/biweekly/monthly) deposit once per elapsed period since
// their anchor date, not just once, so a linked account's balance reflects
// every payday that has actually passed, not only the first. An optional
// endDate stops the recurrence as of that date without touching any
// occurrence before it, so past months stay exactly as they were once a
// paycheck is ended.
function paycheckOccurrencesSince(paycheck, referenceDateKey) {
  if (!paycheck.date || referenceDateKey < paycheck.date) return 0;
  const effectiveReferenceKey = paycheck.endDate && referenceDateKey > paycheck.endDate ? paycheck.endDate : referenceDateKey;
  if (effectiveReferenceKey < paycheck.date) return 0;
  const recurrence = paycheck.recurrence || "once";
  if (recurrence === "once" || recurrence === "bonus") return 1;
  const anchor = parseDateKey(paycheck.date);
  const reference = parseDateKey(effectiveReferenceKey);
  const dayMs = 24 * 60 * 60 * 1000;
  if (recurrence === "weekly") return Math.floor((reference - anchor) / (7 * dayMs)) + 1;
  if (recurrence === "biweekly") return Math.floor((reference - anchor) / (14 * dayMs)) + 1;
  if (recurrence === "monthly") {
    const months = (reference.getFullYear() - anchor.getFullYear()) * 12 + (reference.getMonth() - anchor.getMonth());
    return months + (reference.getDate() >= anchor.getDate() ? 1 : 0);
  }
  return 1;
}

function formatDateKeyFromDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// Every chore recurrence that repeats on a month-multiple grid (as opposed to
// a fixed day interval like weekly/biweekly/triweekly) maps to how many
// months apart consecutive occurrences land - shared by both
// nextPendingChoreOccurrence below and app.js's own calendar-grid/label
// logic, so a new cadence only needs to be added in one place.
const CHORE_MONTH_STEP_BY_RECURRENCE = {
  monthly: 1,
  every3months: 3,
  every4months: 4,
  every6months: 6,
  yearly: 12
};

function isChoreOccurrenceComplete(chore, date) {
  const assigneeKeys = (chore.assignees || []).map((assignee) => assignee.key);
  const completedKeys = (chore.completedBy || {})[date] || [];
  if (!assigneeKeys.length) return completedKeys.length > 0;
  return assigneeKeys.every((key) => completedKeys.includes(key));
}

// Whether a given occurrence still belongs on viewerKey's own pending list.
// Once a specific assignee has marked their own button for this date, it
// drops off THEIR view even if other assignees have not finished their part
// yet - the shared "is everyone done" check only applies when there is no
// particular viewer to personalize for (or the viewer is not an assignee).
function isChoreOccurrencePendingFor(chore, date, viewerKey) {
  const assigneeKeys = (chore.assignees || []).map((assignee) => assignee.key);
  if (viewerKey && assigneeKeys.includes(viewerKey)) {
    const completedKeys = (chore.completedBy || {})[date] || [];
    return !completedKeys.includes(viewerKey);
  }
  return !isChoreOccurrenceComplete(chore, date);
}

// The earliest occurrence of a chore that has not been marked complete yet,
// regardless of which month is displayed. Pass viewerKey (a signed-in
// user's own assignee key) to personalize this to their own completion
// instead of the whole household's.
function nextPendingChoreOccurrence(chore, viewerKey) {
  const recurrence = chore.recurrence || "once";
  const start = new Date(`${chore.startDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;
  // Once an occurrence would fall after the chore's end date, the chore has
  // finished repeating - there is nothing left to be pending.
  const choreEnd = chore.endDate ? new Date(`${chore.endDate}T00:00:00`) : null;

  if (recurrence === "once") {
    const key = formatDateKeyFromDate(start);
    return isChoreOccurrencePendingFor(chore, key, viewerKey) ? { date: key } : null;
  }

  const monthStep = CHORE_MONTH_STEP_BY_RECURRENCE[recurrence];
  if (monthStep) {
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    for (let i = 0; i < 240; i += 1) {
      const lastDay = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
      const occurrence = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(start.getDate(), lastDay));
      if (occurrence >= start) {
        if (choreEnd && occurrence > choreEnd) return null;
        const key = formatDateKeyFromDate(occurrence);
        if (isChoreOccurrencePendingFor(chore, key, viewerKey)) return { date: key };
      }
      cursor.setMonth(cursor.getMonth() + monthStep);
    }
    return null;
  }

  const intervalDays = recurrence === "triweekly" ? 21 : recurrence === "biweekly" ? 14 : 7;
  const cursor = new Date(start);
  for (let i = 0; i < 3650; i += 1) {
    if (choreEnd && cursor > choreEnd) return null;
    const key = formatDateKeyFromDate(cursor);
    if (isChoreOccurrencePendingFor(chore, key, viewerKey)) return { date: key };
    cursor.setDate(cursor.getDate() + intervalDays);
  }
  return null;
}

// The chore occurrence a reminder should track right now - unlike
// nextPendingChoreOccurrence (which stays pinned on the oldest occurrence
// nobody has marked done yet, for however long that takes), this walks the
// recurrence grid purely by elapsed real time, never by completion state.
// A household that goes weeks without opening the app, or that simply never
// marks a given chore done, still gets exactly one reminder per occurrence
// going forward - the reminder doesn't freeze on the first missed one and
// then, the moment that old backlog is finally marked done, release every
// occurrence that piled up while nobody looked as one sudden burst.
// Deliberately returns only the LATEST occurrence on/before referenceDate
// (never every missed one in between) - a household that missed a few
// cycles should get one current reminder, not a pile of stale ones at once.
function currentChoreOccurrenceDate(chore, referenceDate = new Date()) {
  const recurrence = chore.recurrence || "once";
  const start = new Date(`${chore.startDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;
  const choreEnd = chore.endDate ? new Date(`${chore.endDate}T00:00:00`) : null;
  const today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());

  if (recurrence === "once") {
    if (choreEnd && start > choreEnd) return null;
    return { date: formatDateKeyFromDate(start) };
  }

  const monthStep = CHORE_MONTH_STEP_BY_RECURRENCE[recurrence];
  if (monthStep) {
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    let current = null;
    for (let i = 0; i < 240; i += 1) {
      const lastDay = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
      const occurrence = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(start.getDate(), lastDay));
      if (occurrence >= start) {
        if (choreEnd && occurrence > choreEnd) break;
        if (occurrence > today) break;
        current = occurrence;
      }
      cursor.setMonth(cursor.getMonth() + monthStep);
    }
    if (current) return { date: formatDateKeyFromDate(current) };
    return choreEnd && start > choreEnd ? null : { date: formatDateKeyFromDate(start) };
  }

  const intervalDays = recurrence === "triweekly" ? 21 : recurrence === "biweekly" ? 14 : 7;
  const cursor = new Date(start);
  let current = null;
  for (let i = 0; i < 3650; i += 1) {
    if (choreEnd && cursor > choreEnd) break;
    if (cursor > today) break;
    current = new Date(cursor);
    cursor.setDate(cursor.getDate() + intervalDays);
  }
  if (current) return { date: formatDateKeyFromDate(current) };
  return choreEnd && start > choreEnd ? null : { date: formatDateKeyFromDate(start) };
}

function daysBetweenDateKeys(fromKey, toKey) {
  const [fromYear, fromMonth, fromDay] = fromKey.split("-").map(Number);
  const [toYear, toMonth, toDay] = toKey.split("-").map(Number);
  return Math.round((Date.UTC(toYear, toMonth - 1, toDay) - Date.UTC(fromYear, fromMonth - 1, fromDay)) / 86400000);
}

// Converts a wall-clock date + time as understood in a given IANA timeZone
// into the correct absolute UTC instant. A server process has no timezone
// worth trusting for this (Cloud Run defaults to UTC no matter which zone a
// household actually lives in), so naively parsing "YYYY-MM-DDTHH:MM:00"
// (no offset) always uses the JS runtime's own zone, silently producing the
// wrong instant unless that happens to match the household's chosen one.
// Standard two-pass trick: guess the instant as if the wall-clock numbers
// were already UTC, read back what that guess displays as in timeZone, and
// the difference is the zone's real offset at that moment (accurate for any
// zone/DST combination, since an offset never shifts within the few hours
// this guess could be off by).
function zonedTimeToUtcIso(dateKey, hour, minute, timeZone) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const guessMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  if (!timeZone) return new Date(guessMs).toISOString();
  let parts;
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit"
    }).formatToParts(new Date(guessMs)).reduce((acc, part) => { acc[part.type] = part.value; return acc; }, {});
  } catch (_error) {
    return new Date(guessMs).toISOString();
  }
  const asIfUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), parts.hour === "24" ? 0 : Number(parts.hour), Number(parts.minute), Number(parts.second));
  const offsetMs = asIfUtc - guessMs;
  return new Date(guessMs - offsetMs).toISOString();
}

// Recomputed every time this is called (client render, or a server-side
// notification pass) so the reminder always points at the current occurrence
// (see currentChoreOccurrenceDate - tracks elapsed time, not completion),
// instead of staying pinned to whichever date the chore was first created
// with and never firing again for later occurrences. Critically, this makes
// chore reminders self-healing on the server too: the scheduled notification
// worker can call this straight from a household's stored state to refresh
// due dates, without depending on a client having ever opened the app to
// advance them first.
//
// Unlike a fresh `new Date(pending.date + "T00:00:00")` every time, this only
// shifts the already-correct instant forward by whole days once one exists,
// rather than re-deriving the time-of-day from scratch. A fresh re-derive is
// parsed in whichever browser happens to render it, embedding THAT device's
// local timezone - for a household with members across timezones (e.g. a US
// member and an India member), a later device recomputing the same
// wall-clock reminder would otherwise store a different absolute UTC
// instant, bypassing the notification_jobs de-dupe (which keys off the exact
// due_at) and sending a genuine duplicate email hours apart, both still
// displaying the same "11:25 AM" because the email re-localizes to the
// household's fixed timezone rather than reflecting the underlying drift.
function choreNotifyAt(chore, referenceDate = new Date(), timeZone = "") {
  const pending = currentChoreOccurrenceDate(chore, referenceDate);
  if (!pending) return "";
  const sourceTime = String(chore.time || "09:00");
  const previousInstant = chore.notifyAt ? new Date(chore.notifyAt) : null;
  const intervalDays = chore.recurrence === "triweekly" ? 21 : chore.recurrence === "biweekly" ? 14 : chore.recurrence === "weekly" ? 7 : null;
  // The day-shift below only makes sense if notifyAtDateKey is still a real
  // point on the chore's CURRENT recurrence grid. If startDate or recurrence
  // was edited since notifyAtDateKey was last set, the old anchor can fall
  // off the new grid entirely - shifting it forward by the raw day gap
  // then lands on whatever weekday that gap happens to hit, not necessarily
  // one the chore is actually scheduled for (e.g. an anchor 13 days before
  // the next occurrence shifts a Monday onto a Sunday for a weekly chore).
  const anchorOnCurrentGrid = chore.notifyAtDateKey
    ? (intervalDays ? daysBetweenDateKeys(chore.startDate, chore.notifyAtDateKey) % intervalDays === 0 : chore.notifyAtDateKey === pending.date)
    : false;
  const canShift = previousInstant && !Number.isNaN(previousInstant.getTime()) && chore.notifyAtDateKey && chore.notifyAtSourceTime === sourceTime && anchorOnCurrentGrid;
  if (canShift && chore.notifyAtDateKey === pending.date) return chore.notifyAt;
  let result;
  if (canShift) {
    const dayDiff = daysBetweenDateKeys(chore.notifyAtDateKey, pending.date);
    result = new Date(previousInstant.getTime() + dayDiff * 86400000).toISOString();
  } else {
    const [hour, minute] = sourceTime.split(":").map(Number);
    // A server process has no timezone of its own worth trusting (Cloud Run
    // defaults to UTC regardless of which zone a household actually lives
    // in) - re-deriving via a naive `new Date(...).setHours(...)` here would
    // silently interpret hour/minute in whatever zone the JS runtime happens
    // to be in, not the household's real one. zonedTimeToUtcIso anchors it
    // to the household's actual timeZone instead, so a from-scratch
    // recompute (this branch) lands on the same wall-clock instant a
    // browser sitting in that zone would have produced.
    result = timeZone ? zonedTimeToUtcIso(pending.date, hour, minute, timeZone) : (() => {
      const notifyDate = new Date(`${pending.date}T00:00:00`);
      notifyDate.setHours(hour, minute, 0, 0);
      return notifyDate.toISOString();
    })();
  }
  // Keep all three bookkeeping fields mutated together - a caller that reads
  // chore.notifyAt again without writing this return value back first (the
  // server's own notification pass does exactly that, unlike app.js's call
  // site) would otherwise see notifyAtDateKey already advanced but notifyAt
  // still pointing at the previous occurrence's stale instant, and the
  // canShift shortcut above would hand back that stale value as if it were
  // current - producing a second, different due_at for the same occurrence
  // and a genuine duplicate notification_jobs row.
  chore.notifyAtDateKey = pending.date;
  chore.notifyAtSourceTime = sourceTime;
  chore.notifyAt = result;
  return result;
}

// How many times a paycheck lands within [rangeStartKey, rangeEndKey]
// (inclusive) — the Cash Flow report needs a per-month income figure, and a
// recurring paycheck can land more than once (or zero times) in any given
// month depending on its anchor date and recurrence. Reuses
// paycheckOccurrencesSince (a cumulative count) rather than re-deriving
// per-occurrence dates: occurrences in a range is just the difference
// between the cumulative counts at each end.
function paycheckOccurrencesInRange(paycheck, rangeStartKey, rangeEndKey) {
  const dayBeforeStart = formatDateKeyFromDate(new Date(parseDateKey(rangeStartKey).getTime() - 24 * 60 * 60 * 1000));
  return paycheckOccurrencesSince(paycheck, rangeEndKey) - paycheckOccurrencesSince(paycheck, dayBeforeStart);
}

// The actual date of every occurrence within [rangeStartKey, rangeEndKey]
// (inclusive) — paycheckOccurrencesInRange only returns a count, but the
// Paycheck/Income page needs each individual pay date (e.g. a biweekly
// paycheck anchored on the 10th lands on both the 10th and 24th within the
// same month) so a user can see every payday, not just a single total.
function paycheckAllOccurrenceDatesInRange(paycheck, rangeStartKey, rangeEndKey) {
  if (!paycheck?.date) return [];
  const recurrence = paycheck.recurrence || "once";
  const effectiveRangeEndKey = paycheck.endDate && rangeEndKey > paycheck.endDate ? paycheck.endDate : rangeEndKey;
  if (recurrence === "once" || recurrence === "bonus") {
    return (paycheck.date >= rangeStartKey && paycheck.date <= effectiveRangeEndKey) ? [paycheck.date] : [];
  }
  const anchor = parseDateKey(paycheck.date);
  const rangeEnd = parseDateKey(effectiveRangeEndKey);
  const dates = [];
  if (recurrence === "weekly" || recurrence === "biweekly") {
    const stepDays = recurrence === "weekly" ? 7 : 14;
    let cursor = anchor;
    while (cursor <= rangeEnd) {
      const key = formatDateKeyFromDate(cursor);
      if (key >= rangeStartKey) dates.push(key);
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + stepDays);
    }
    return dates;
  }
  if (recurrence === "monthly") {
    let monthsElapsed = 0;
    let cursor = anchor;
    while (cursor <= rangeEnd) {
      const key = formatDateKeyFromDate(cursor);
      if (key >= rangeStartKey) dates.push(key);
      monthsElapsed += 1;
      const lastDayOfNextOccurrence = new Date(anchor.getFullYear(), anchor.getMonth() + monthsElapsed + 1, 0).getDate();
      cursor = new Date(anchor.getFullYear(), anchor.getMonth() + monthsElapsed, Math.min(anchor.getDate(), lastDayOfNextOccurrence));
    }
    return dates;
  }
  return [];
}

// Every date a recurring bill (weekly/biweekly/monthly) should have posted a
// real Ledger transaction by referenceDateKey, including the anchor date
// itself. Unlike paycheckOccurrencesSince (a count used only for account
// balance math), this returns individual dates because each elapsed period
// needs its own transaction row a user can see, edit, or delete. An optional
// endDate stops the recurrence as of that date without touching any
// occurrence before it, mirroring paycheckOccurrencesSince.
function recurringExpenseOccurrenceDates(recurring, referenceDateKey) {
  if (!recurring?.anchorDate || referenceDateKey < recurring.anchorDate) return [];
  const effectiveReferenceKey = recurring.endDate && referenceDateKey > recurring.endDate ? recurring.endDate : referenceDateKey;
  if (effectiveReferenceKey < recurring.anchorDate) return [];
  const recurrence = recurring.recurrence || "none";
  if (recurrence === "none") return [recurring.anchorDate];
  const anchor = parseDateKey(recurring.anchorDate);
  const reference = parseDateKey(effectiveReferenceKey);
  const dates = [];
  if (recurrence === "weekly" || recurrence === "biweekly") {
    const stepDays = recurrence === "weekly" ? 7 : 14;
    let cursor = anchor;
    while (cursor <= reference) {
      dates.push(formatDateKeyFromDate(cursor));
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + stepDays);
    }
    return dates;
  }
  if (recurrence === "monthly") {
    let monthsElapsed = 0;
    let cursor = anchor;
    while (cursor <= reference) {
      dates.push(formatDateKeyFromDate(cursor));
      monthsElapsed += 1;
      const lastDayOfNextOccurrence = new Date(anchor.getFullYear(), anchor.getMonth() + monthsElapsed + 1, 0).getDate();
      cursor = new Date(anchor.getFullYear(), anchor.getMonth() + monthsElapsed, Math.min(anchor.getDate(), lastDayOfNextOccurrence));
    }
    return dates;
  }
  return [recurring.anchorDate];
}

// Splits totalAmount into `count` shares that always sum back to exactly
// totalAmount (to the cent), unlike a naive totalAmount / count which drops
// or invents fractions of a cent on amounts that don't divide evenly (e.g.
// $100 split 3 ways). Works in integer cents and hands the leftover pennies
// to the first few people rather than losing them to rounding.
function splitAmountEvenly(totalAmount, count) {
  if (!Number.isFinite(count) || count <= 0) return [];
  const totalCents = Math.round(Number(totalAmount || 0) * 100);
  const baseCents = Math.floor(totalCents / count);
  const remainderCents = totalCents - baseCents * count;
  return Array.from({ length: count }, (_, index) => (baseCents + (index < remainderCents ? 1 : 0)) / 100);
}

// Splits totalAmount by percentage shares using the largest-remainder method:
// unlike splitAmountEvenly's "leftover cents to the first entries" (fine when
// every share is equal), percentage shares are often uneven (e.g. 90/10), so
// leftover pennies instead go to whichever entries have the largest
// fractional-cent remainder - fairer, and it's what naive independent
// rounding of each share would otherwise silently drop or invent.
// Returns null (not throwing) if the percentages don't sum to ~100 (a small
// tolerance allows entries like 33.33/33.33/33.34) so a caller can render an
// inline validation message without a try/catch.
function splitBillByPercentages(totalAmount, percentages) {
  if (!Array.isArray(percentages) || !percentages.length) return null;
  const percentSum = percentages.reduce((sum, pct) => sum + Number(pct || 0), 0);
  if (Math.abs(percentSum - 100) > 0.05) return null;
  const totalCents = Math.round(Number(totalAmount || 0) * 100);
  const rawShares = percentages.map((pct) => (totalCents * Number(pct || 0)) / 100);
  const cents = rawShares.map((share) => Math.floor(share));
  let remainder = totalCents - cents.reduce((sum, value) => sum + value, 0);
  const byLargestFraction = rawShares
    .map((share, index) => ({ index, fraction: share - Math.floor(share) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < byLargestFraction.length && remainder > 0; i++) {
    cents[byLargestFraction[i].index] += 1;
    remainder -= 1;
  }
  return cents.map((value) => value / 100);
}

// Splits totalAmount proportionally by raw "shares" (relative weights like
// "1 part"/"2 parts" - Splitwise's unequal-shares split) using the same
// largest-remainder method as splitBillByPercentages, just weighted by share
// counts instead of percentages that must sum to 100 - shares can be any
// positive numbers since only their ratio to each other matters. Returns
// null if there are no shares at all (nothing to divide by).
function splitBillByShares(totalAmount, shares) {
  if (!Array.isArray(shares) || !shares.length) return null;
  const totalShares = shares.reduce((sum, value) => sum + Number(value || 0), 0);
  if (totalShares <= 0) return null;
  const totalCents = Math.round(Number(totalAmount || 0) * 100);
  const rawShares = shares.map((value) => (totalCents * Number(value || 0)) / totalShares);
  const cents = rawShares.map((share) => Math.floor(share));
  let remainder = totalCents - cents.reduce((sum, value) => sum + value, 0);
  const byLargestFraction = rawShares
    .map((share, index) => ({ index, fraction: share - Math.floor(share) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < byLargestFraction.length && remainder > 0; i++) {
    cents[byLargestFraction[i].index] += 1;
    remainder -= 1;
  }
  return cents.map((value) => value / 100);
}

function normalizePersonName(name) {
  return String(name || "").trim().toLowerCase();
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

// Groups unsettled IOUs by normalized person name, netting owed_to_me (+)
// against i_owe (-) for the same person - e.g. one i_owe $20 record and one
// owed_to_me $32 record for "Sam" collapse into one +12 (owed_to_me) balance,
// the way Splitwise shows one running balance per friend rather than a flat
// list. `records` keeps *references* to the original iou objects (not
// copies) so a caller can key UI actions off iou.id. A net of exactly zero
// (offsetting records that happen to cancel out) is reported as direction
// "settled" even though the underlying records aren't individually marked
// settled - there's nothing left to settle up.
function netBalancesByPerson(ious) {
  const groups = new Map();
  (ious || []).forEach((iou) => {
    if (iou.settled) return;
    const key = normalizePersonName(iou.person);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, { key, label: String(iou.person).trim(), net: 0, records: [] });
    const group = groups.get(key);
    group.net += iou.direction === "owed_to_me" ? Number(iou.amount || 0) : -Number(iou.amount || 0);
    group.records.push(iou);
  });
  return [...groups.values()]
    .map((group) => {
      const net = Math.round(group.net * 100) / 100;
      const direction = net > 0.004 ? "owed_to_me" : net < -0.004 ? "i_owe" : "settled";
      return { ...group, net, direction };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

// Computes each friend's dollar share of a bill. `participants` holds the
// friend rows only, one per friend, never including the payer themselves.
//
// `yourShare` is optional and lets a caller give the payer's own row an
// explicit value (a percent, a share count, or an exact dollar amount,
// matching whatever splitType is active) instead of always leaving it as an
// implicit leftover - pass a real number, including 0, to fully control (or
// zero out) your own portion; omit it (undefined) to fall back to the
// original behavior, where the payer is always an implicit extra participant
// (friends.length + 1 people total, Splitwise-style) and payerAmount is
// whatever's left over after the friends' shares. Whichever path is taken,
// payerAmount + the sum of friendAmounts always reconciles to totalAmount to
// the cent. Reuses splitAmountEvenly for "equal", splitBillByPercentages for
// "percentage", and splitBillByShares for "shares"; "exact" just reads each
// participant's (and the payer's, if given) typed amount.
function computeBillSplitAmounts(splitType, totalAmount, participants, yourShare) {
  const total = Number(totalAmount || 0);
  const list = Array.isArray(participants) ? participants : [];
  if (!list.length) return { ok: false, error: "Add at least one person to split with." };
  const hasYourShare = yourShare !== undefined && yourShare !== null && yourShare !== "";

  if (splitType === "equal") {
    const amounts = splitAmountEvenly(total, list.length + 1);
    return { ok: true, friendAmounts: amounts.slice(0, list.length), payerAmount: amounts[list.length] };
  }

  // "all_them"/"all_me" are the direction-merged quick presets ("They owe
  // everything" / "I owe everything") - you're never a participant in
  // these, so the whole total is divided evenly across just the friend
  // list and your share is always 0, regardless of any yourShare passed in.
  if (splitType === "all_them" || splitType === "all_me") {
    const amounts = splitAmountEvenly(total, list.length);
    return { ok: true, friendAmounts: amounts, payerAmount: 0 };
  }

  if (splitType === "shares") {
    const friendShares = list.map((row) => Number(row.shares || 0));
    const yourShares = hasYourShare ? Number(yourShare) : 1;
    const allShares = [...friendShares, yourShares];
    const amounts = splitBillByShares(total, allShares);
    if (!amounts) return { ok: false, error: "Enter at least one share." };
    return { ok: true, friendAmounts: amounts.slice(0, list.length), payerAmount: amounts[list.length] };
  }

  if (splitType === "percentage") {
    const friendPercentages = list.map((row) => Number(row.percent || 0));
    if (hasYourShare) {
      const amounts = splitBillByPercentages(total, [...friendPercentages, Number(yourShare)]);
      if (!amounts) return { ok: false, error: "Percentages must add up to 100%." };
      return { ok: true, friendAmounts: amounts.slice(0, list.length), payerAmount: amounts[list.length] };
    }
    const friendPercentTotal = friendPercentages.reduce((sum, pct) => sum + pct, 0);
    if (friendPercentTotal <= 0 || friendPercentTotal > 100) {
      return { ok: false, error: "Friends' percentages must add up to more than 0% and no more than 100%." };
    }
    const allAmounts = splitBillByPercentages(total, [...friendPercentages, 100 - friendPercentTotal]);
    if (!allAmounts) return { ok: false, error: "Percentages must add up to 100%." };
    return { ok: true, friendAmounts: allAmounts.slice(0, list.length), payerAmount: allAmounts[list.length] };
  }

  // exact
  const friendAmounts = list.map((row) => Number(row.amount) || 0);
  const friendTotal = friendAmounts.reduce((sum, amount) => sum + amount, 0);
  if (hasYourShare) {
    const yourAmount = Number(yourShare);
    if (Math.abs(friendTotal + yourAmount - total) > 0.005) {
      return { ok: false, error: `Splits must add up to the ${total.toFixed(2)} total.` };
    }
    return { ok: true, friendAmounts, payerAmount: Math.round(yourAmount * 100) / 100 };
  }
  if (friendTotal > total + 0.005) {
    return { ok: false, error: `Splits add up to more than the ${total.toFixed(2)} total.` };
  }
  const payerAmount = Math.round((total - friendTotal) * 100) / 100;
  return { ok: true, friendAmounts, payerAmount };
}

// Settles up to settleAmount of a person's *net* outstanding balance, oldest
// record first, only touching records in the person's net direction (the
// offsetting direction's records already netted out of the displayed balance
// and are left untouched here). When the amount doesn't land on a whole-
// record boundary, the last touched record is split into a settled portion +
// an unsettled remainder (same accountId/direction/date/person, a new id for
// the remainder) - this keeps accountBalance's per-record settled/amount/
// accountId/date reads correct without it needing any person-aware logic.
// Rejects (ok:false) if the amount exceeds the person's net balance, and
// never mutates the input array.
function settleUpPersonIous(ious, personName, settleAmount, settledDate, createRemainderId) {
  const amount = Number(settleAmount);
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Enter a positive amount to settle." };
  const balance = netBalancesByPerson(ious).find((group) => group.key === normalizePersonName(personName));
  if (!balance || balance.direction === "settled") {
    return { ok: false, error: "There's no outstanding balance with this person." };
  }
  if (amount > Math.abs(balance.net) + 0.005) {
    return { ok: false, error: `That's more than the ${Math.abs(balance.net).toFixed(2)} outstanding balance.` };
  }

  const targetRecords = balance.records
    .filter((iou) => iou.direction === balance.direction)
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || String(a.id).localeCompare(String(b.id)));

  let remainingCents = Math.round(amount * 100);
  const settledCentsById = new Map();
  targetRecords.forEach((iou) => {
    if (remainingCents <= 0) return;
    const iouCents = Math.round(Number(iou.amount || 0) * 100);
    const applied = Math.min(iouCents, remainingCents);
    settledCentsById.set(iou.id, applied);
    remainingCents -= applied;
  });

  const settledIds = [];
  const result = [];
  (ious || []).forEach((iou) => {
    const settledCents = settledCentsById.get(iou.id);
    if (settledCents === undefined) {
      result.push(iou);
      return;
    }
    settledIds.push(iou.id);
    const iouCents = Math.round(Number(iou.amount || 0) * 100);
    if (settledCents >= iouCents) {
      result.push({ ...iou, settled: true, settledDate });
    } else {
      result.push({ ...iou, amount: settledCents / 100, settled: true, settledDate });
      const remainderId = createRemainderId ? createRemainderId(iou) : `${iou.id}-remainder`;
      result.push({ ...iou, id: remainderId, amount: (iouCents - settledCents) / 100, settled: false, settledDate: "" });
    }
  });
  return { ok: true, ious: result, settledIds };
}

// A lenient character-by-character CSV parser rather than a strict RFC4180
// one: real-world bank exports sometimes embed a literal, unescaped quote
// inside a quoted field (e.g. a Zelle memo like `"...for "Trip fund"; Conf#
// ..."`) instead of doubling it. Treat a quote as closing the field only
// when it's immediately followed by a comma, newline, or end of input —
// otherwise it's just a literal character within the field — so a field
// like that survives intact instead of getting split apart mid-sentence.
function parseDelimitedText(text) {
  const rows = [];
  let fields = [];
  let field = "";
  let inQuotes = false;
  const source = String(text || "");
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (inQuotes) {
      if (char === "\"") {
        const next = source[i + 1];
        if (next === "\"") {
          field += "\"";
          i += 1;
        } else if (next === "," || next === "\n" || next === "\r" || next === undefined) {
          inQuotes = false;
        } else {
          field += "\"";
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === "\"" && field === "") {
      inQuotes = true;
    } else if (char === ",") {
      fields.push(field);
      field = "";
    } else if (char === "\r") {
      // skip, \n (handled next) ends the row
    } else if (char === "\n") {
      fields.push(field);
      rows.push(fields);
      fields = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field !== "" || fields.length) {
    fields.push(field);
    rows.push(fields);
  }
  return rows;
}

function parseCsvAmount(value) {
  const cleaned = String(value ?? "").replace(/[,$]/g, "").trim();
  if (!cleaned) return NaN;
  return Number(cleaned);
}

// Accepts MM/DD/YYYY (the common US bank export format) or an already-ISO
// YYYY-MM-DD value; anything else is treated as unparseable.
// True only for a date that exists on the calendar (rejects 13/45/2026, 2026-02-30).
function isRealCalendarDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function normalizeCsvDate(value) {
  const trimmed = String(value || "").trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) return isRealCalendarDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3])) ? trimmed : "";
  const usMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (usMatch) {
    const [, month, day, year] = usMatch;
    if (!isRealCalendarDate(Number(year), Number(month), Number(day))) return "";
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  return "";
}

// Converts between currencies using USD-based rates (the /api/fx-rates shape), or null when a needed rate is missing so the
// caller can show the original amount instead of guessing. Amounts are in the household's own currency, not necessarily USD.
function convertCurrencyAmount(amount, from, to, usdRates) {
  if (from === to) return amount;
  const rateOf = (code) => (code === "USD" ? 1 : Number(usdRates?.[code]));
  const fromRate = rateOf(from);
  const toRate = rateOf(to);
  if (!(fromRate > 0) || !(toRate > 0)) return null;
  return (amount / fromRate) * toRate;
}

// Split-editor rows that count toward a split: rows with no category are dropped on save, so they must not count as allocated.
function splitEditorSummary(rows, total) {
  const filled = rows.filter((row) => row.lineId);
  const allocated = filled.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const remaining = Math.round((Number(total || 0) - allocated) * 100) / 100;
  return { filled, allocated, remaining, isBalanced: Math.abs(remaining) < 0.005, canSave: filled.length >= 2 && Math.abs(remaining) < 0.005 };
}

// A note's content fingerprint, ignoring updatedAt itself (so stamping a note never makes it look changed again).
function noteContentSignature(note) {
  const { updatedAt, ...rest } = note || {};
  return JSON.stringify(rest);
}

// Stamps updatedAt on every note whose content differs from the baseline (or that has no baseline yet, i.e. was just created) and
// records the new fingerprint. Notes are edited in place by dozens of handlers, so this one pass at save time is how "last
// updated" stays true without every handler remembering to set it. Returns how many notes were stamped.
function stampChangedNotes(notes, baseline, nowIso) {
  let stamped = 0;
  (notes || []).forEach((note) => {
    if (!note || !note.id) return;
    const signature = noteContentSignature(note);
    if (baseline.get(note.id) !== signature) {
      note.updatedAt = nowIso;
      baseline.set(note.id, signature);
      stamped += 1;
    }
  });
  return stamped;
}

// Replaces the baseline with the notes exactly as they were loaded, so merely opening the app never counts as editing anything.
function resetNoteBaseline(notes, baseline) {
  baseline.clear();
  (notes || []).forEach((note) => { if (note && note.id) baseline.set(note.id, noteContentSignature(note)); });
}

// ---- AI batch categorization of imported bank rows ----

// Parses the model's reply to /api/transactions/suggest-batch: a JSON array of { id, lineId, accountId, confidence, tags }. Nothing the
// model says is trusted on its own - every id must be one that was actually offered (rows, budget lines, accounts), anything else
// becomes null, and "high" confidence only stands when at least one valid pick came with it. Tolerates ```json fences and prose
// around the array; returns [] for anything unparseable.
// Tags the model proposes are free text, so keep them short, plain and few: at most two per row, 24 characters, no commas or markup.
function cleanSuggestedTags(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const tags = [];
  value.forEach((item) => {
    const tag = String(item ?? "").replace(/[^\p{L}\p{N} &'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 24).trim();
    const key = tag.toLowerCase();
    if (tag && !seen.has(key) && tags.length < 2) { seen.add(key); tags.push(tag); }
  });
  return tags;
}

function parseBatchSuggestions(text, rowIds, lineIds, accountIds) {
  const raw = String(text || "");
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let parsed;
  try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch (_error) { return []; }
  if (!Array.isArray(parsed)) return [];
  const rows = new Set(rowIds);
  const lines = new Set(lineIds);
  const accounts = new Set(accountIds);
  const seen = new Set();
  const results = [];
  parsed.forEach((item) => {
    const id = String(item?.id ?? "");
    if (!rows.has(id) || seen.has(id)) return;
    seen.add(id);
    const lineId = lines.has(String(item?.lineId ?? "")) ? String(item.lineId) : null;
    const accountId = accounts.has(String(item?.accountId ?? "")) ? String(item.accountId) : null;
    const confidence = item?.confidence === "high" && (lineId || accountId) ? "high" : "low";
    results.push({ id, lineId, accountId, confidence, tags: cleanSuggestedTags(item?.tags) });
  });
  return results;
}

// The home screen's AI briefing: the model is asked for {headline, points[], tip}; whatever comes back is trimmed to plain text of a
// sensible size (a model can wrap JSON in fences or add markup), and a reply with nothing usable becomes null.
function parseHomeBriefing(text) {
  const raw = String(text || "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  let data;
  try { data = JSON.parse(raw); } catch (_error) { return null; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const clean = (value, max) => String(value || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max);
  const headline = clean(data.headline, 200);
  const points = (Array.isArray(data.points) ? data.points : []).map((point) => clean(point, 260)).filter(Boolean).slice(0, 5);
  const tip = clean(data.tip, 260);
  if (!headline && !points.length) return null;
  return { headline, points, tip };
}

// Whether an imported row can go straight into the ledger without a human look. Deliberately conservative: only rows whose
// category came from the household's own rule, its payee history, or a high-confidence AI pick; never duplicates, refunds,
// possible transfers or still-pending rows; and a row needs an account whenever the household has any. A file import also keeps
// card payments/deposits for review; a row from a linked bank feed (context.bankFeed) is the bank's own record, so those go in too -
// except a deposit that matches a paycheck already recorded for that account (context.paycheckMatch), which would count the income twice.
//
// From a linked bank or a statement (context.bankFeed) a row the AI could not categorize (or was unsure about) still goes in, with no
// category (`uncategorized: true`): the ledger marks it "Needs a category" and the balance is right straight away, instead of the row
// sitting in Bank stream. Every other check below still applies.
function autoAcceptDecision(draft, context) {
  const missingCategory = !draft.lineId;
  if (missingCategory && !context.bankFeed) return { accept: false, reason: "no category" };
  if (context.accountsExist && !draft.accountId) return { accept: false, reason: "no account" };
  if (context.possibleDuplicate) return { accept: false, reason: "possible duplicate" };
  if (context.refundMatch && !refundCanPost(draft, context)) return { accept: false, reason: "refund" };
  // A row that matches a purchase it reverses is a refund, not money moving between accounts, so the transfer look-alike check does not hold it
  // (the refund check above already decided whether it may post).
  if (context.transferMatch && !context.refundMatch) return { accept: false, reason: "possible transfer" };
  // The household removed rows like this before and said why: it is never posted on its own, whatever the reason was.
  if (context.removalRule && !context.refundMatch) return { accept: false, reason: `removed before: ${context.removalRule.reason}` };
  if (context.paycheckMatch) return { accept: false, reason: "matches a recorded paycheck" };
  if (!context.bankFeed && (draft.isPayment || draft.isDeposit)) return { accept: false, reason: "payment or deposit" };
  if (draft.isPending) return { accept: false, reason: "still pending" };
  if (context.accountClosedForDate) return { accept: false, reason: "account closed" };
  if (missingCategory) return { accept: true, reason: "", uncategorized: true };
  const trusted = ["rule", "history", "ai-high"].includes(draft.lineSource || "") || (draft.lineSource === "refund" && !!context.refundMatch);
  if (trusted) return { accept: true, reason: "" };
  // The AI was unsure: post without its guess rather than count the spend against a category it may have got wrong.
  if (context.bankFeed && draft.lineSource === "ai-low") return { accept: true, reason: "", uncategorized: true };
  // A category with no recorded source is one the household set itself (or an older import) - a linked feed keeps it.
  if (context.bankFeed) return { accept: true, reason: "" };
  return { accept: false, reason: draft.lineSource === "ai-low" ? "low confidence" : "unverified category" };
}

// A return from a linked bank or card goes straight in when it nets against a purchase that is already in the ledger: same account, the
// exact opposite amount (that is how the match is made), and filed under the purchase's own category, so the refund subtracts from the
// same line the money was spent on. Anything looser - a purchase still waiting in Bank stream, a different account, a different
// category - stays in Bank stream for a look.
function refundCanPost(draft, context) {
  const match = context.refundMatch;
  return !!(context.bankFeed && context.refundMatchPosted && match?.lineId && draft.lineId === match.lineId && Number(draft.amount) < 0 && sameOrUnknownAccount(draft, match) && (draft.accountId || !context.accountsExist));
}

// ---- Salary detection ----
// A linked account's deposits tell what the household earns: the same payer paying a similar amount on a regular cadence. This reads
// those rows (negative amounts that carry a bank transaction id) and returns each salary it can see, so the app can record it as a
// paycheck. Deliberately cautious - transfers, P2P payments, refunds and interest are never salary, a series needs at least three
// deposits and a steady cadence (weekly, every two weeks, monthly; twice-a-month pay is not guessed at), and it must still be current.
const SALARY_PAYEE_DENYLIST = /transfer|zelle|venmo|cash\s?app|paypal|refund|reversal|interest|dividend|reimburs|mobile deposit|check deposit|atm/i;
const SALARY_LOOKBACK_DAYS = 200;
const SALARY_MIN_AMOUNT = 100;
const SALARY_MIN_DEPOSITS = 3;

// Digits (dates, reference numbers) and punctuation vary from one payslip to the next; the letters identify the payer.
function salaryPayeeKey(payee) {
  return String(payee || "").toLowerCase().replace(/[^a-z]/g, "").slice(0, 16);
}

function nextSalaryPayday(dateKey, recurrence) {
  const [year, month, day] = dateKey.split("-").map(Number);
  if (recurrence === "monthly") {
    const target = new Date(Date.UTC(year, month, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
  }
  return new Date(Date.UTC(year, month - 1, day + (recurrence === "weekly" ? 7 : 14))).toISOString().slice(0, 10);
}

function salaryCadence(sortedDates) {
  const intervals = [];
  for (let i = 1; i < sortedDates.length; i += 1) intervals.push(absoluteDaysBetweenDateKeys(sortedDates[i - 1], sortedDates[i]));
  if (intervals.length < SALARY_MIN_DEPOSITS - 1) return null;
  const share = (predicate) => intervals.filter(predicate).length / intervals.length;
  if (share((days) => days === 7) >= 0.6 && share((days) => Math.abs(days - 7) <= 1) >= 0.8) return { recurrence: "weekly", stepDays: 7 };
  if (share((days) => days === 14) >= 0.6 && share((days) => Math.abs(days - 14) <= 2) >= 0.8) return { recurrence: "biweekly", stepDays: 14 };
  if (share((days) => days >= 27 && days <= 34) >= 0.8) return { recurrence: "monthly", stepDays: 30 };
  return null;
}

function detectSalaryDeposits(rows, todayKey) {
  const cutoff = formatDateKeyFromDate(new Date(parseDateKey(todayKey).getTime() - SALARY_LOOKBACK_DAYS * 86400000));
  const groups = new Map();
  (rows || []).forEach((row) => {
    const amount = Number(row.amount);
    const key = salaryPayeeKey(row.payee);
    if (!row.externalId || !row.accountId || !key || !(amount <= -SALARY_MIN_AMOUNT) || !row.date || row.date < cutoff || row.date > todayKey) return;
    if (SALARY_PAYEE_DENYLIST.test(String(row.payee || ""))) return;
    const id = `${row.accountId}|${key}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ ...row, received: -amount });
  });
  const found = [];
  groups.forEach((deposits, id) => {
    const byDate = deposits.sort((a, b) => a.date.localeCompare(b.date));
    // Two deposits on the same day (a split direct deposit) are separate pay lines but would confuse the cadence; keep one cadence row per date.
    const dates = [...new Set(byDate.map((deposit) => deposit.date))];
    if (dates.length < SALARY_MIN_DEPOSITS) return;
    const cadence = salaryCadence(dates);
    if (!cadence) return;
    const amounts = byDate.map((deposit) => deposit.received).sort((a, b) => a - b);
    const median = amounts[Math.floor(amounts.length / 2)];
    if (amounts.filter((amount) => Math.abs(amount - median) <= median * 0.15).length / amounts.length < 0.8) return;
    const last = byDate[byDate.length - 1];
    if (absoluteDaysBetweenDateKeys(last.date, todayKey) > cadence.stepDays * 2 + 4) return;
    const [accountId, key] = id.split("|");
    // The paycheck starts at the NEXT payday after the latest deposit: what was already paid is in the ledger (and stays there - nothing
    // that reached the ledger is ever taken out automatically), so the paycheck only counts income from here on and nothing is counted twice.
    const anchorDate = nextSalaryPayday(last.date, cadence.recurrence);
    found.push({ key, accountId, name: String(last.payee || "").replace(/\d{3,}/g, " ").replace(/[#*_/\\-]+\s*$/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "Salary", amount: Math.round(last.received * 100) / 100, recurrence: cadence.recurrence, anchorDate, lastDate: last.date, count: byDate.length, rowIds: byDate.map((deposit) => deposit.id).filter(Boolean) });
  });
  return found.sort((a, b) => b.amount - a.amount);
}

// Whether a bank deposit is one of the pay lines of a salary the app already recorded from the deposits (same account and payer, an amount
// within 20% of the paycheck so a raise or a bonus week still counts).
function salaryDepositMatchesPaycheck(row, paycheck) {
  const detected = paycheck?.autoDetected;
  const amount = Number(row?.amount);
  if (!detected || !row?.accountId || row.accountId !== detected.accountId || !(amount < 0)) return false;
  if (salaryPayeeKey(row.payee) !== detected.key) return false;
  const expected = Number(paycheck.amount);
  return expected > 0 && Math.abs(-amount - expected) <= expected * 0.2;
}

// A salary found in the deposits that the household already recorded by hand: any live paycheck of the same cadence and about the same amount.
function salaryAlreadyRecorded(detection, paychecks) {
  return (paychecks || []).some((paycheck) => {
    if ((paycheck.recurrence || "once") !== detection.recurrence) return false;
    const expected = Number(paycheck.amount);
    return expected > 0 && Math.abs(expected - detection.amount) <= expected * 0.05 && (!paycheck.endDate || paycheck.endDate >= detection.lastDate);
  });
}

// Records the salary the deposits show as a paycheck on a household state object (mutating it) and folds the bank's own deposit rows still
// waiting in Bank stream into it so the income is not counted twice (they are kept on the paycheck for Undo). Ledger entries are never touched. A salary already
// recorded from the deposits has its new deposit rows skipped, and its amount follows a raise once two deposits agree on it. Used by the
// app (as the user's pass runs) and by the server (when it applies linked data overnight). Returns whether anything changed.
function applyDetectedSalariesToState(state, todayKey, createId) {
  state.salaryDetectionIgnored ||= [];
  state.transactionInboxDrafts ||= [];
  state.transactionInboxDone ||= [];
  state.household.activity ||= [];
  let changed = false;
  const fmt = (amount) => `$${Number(amount).toFixed(2)}`;
  const dismiss = (draft) => {
    if (!state.transactionInboxDone.includes(draft.id)) state.transactionInboxDone.push(draft.id);
    state.transactionInboxDrafts = state.transactionInboxDrafts.filter((item) => item.id !== draft.id);
  };

  (state.paychecks || []).filter((paycheck) => paycheck.autoDetected).forEach((paycheck) => {
    const waiting = state.transactionInboxDrafts.filter((draft) => salaryDepositMatchesPaycheck(draft, paycheck)).sort((a, b) => a.date.localeCompare(b.date));
    if (!waiting.length) return;
    waiting.forEach((draft) => { (paycheck.autoDetected.dismissed ||= []).push(draft); dismiss(draft); });
    const latest = -Number(waiting[waiting.length - 1].amount);
    const detected = paycheck.autoDetected;
    if (Math.abs(latest - paycheck.amount) <= paycheck.amount * 0.02) delete detected.pendingAmount;
    else if (detected.pendingAmount && Math.abs(latest - detected.pendingAmount) <= detected.pendingAmount * 0.005) {
      const previous = paycheck.amount;
      paycheck.amount = detected.pendingAmount;
      (state.paycheckOccurrences || []).forEach((occurrence) => { if (occurrence.seriesId === paycheck.id && occurrence.amount === previous) occurrence.amount = paycheck.amount; });
      delete detected.pendingAmount;
      state.household.activity.unshift(`${paycheck.name}: amount updated to ${fmt(paycheck.amount)} to match your deposits`);
    } else detected.pendingAmount = latest;
    changed = true;
  });

  const labels = { weekly: "weekly", biweekly: "biweekly", monthly: "monthly" };
  detectSalaryDeposits([...state.transactions, ...state.transactionInboxDrafts], todayKey).forEach((detection) => {
    const id = `${detection.accountId}|${detection.key}`;
    if (state.salaryDetectionIgnored.includes(id)) return;
    if ((state.paychecks || []).some((paycheck) => paycheck.autoDetected?.key === detection.key && paycheck.autoDetected.accountId === detection.accountId)) return;
    if (salaryAlreadyRecorded(detection, state.paychecks)) return;
    const paycheck = {
      id: createId("paycheck"), name: `${detection.name} (from your deposits)`, date: detection.anchorDate, amount: detection.amount, recurrence: detection.recurrence,
      assignedLineIds: [], depositAccountId: "",
      autoDetected: { key: detection.key, accountId: detection.accountId, detectedAt: new Date().toISOString(), acknowledged: false, removed: [], dismissed: [] }
    };
    const matches = (row) => salaryDepositMatchesPaycheck(row, paycheck);
    // Entries already in the ledger stay exactly as they are. Only deposits still waiting in Bank stream are folded into the paycheck.
    state.transactionInboxDrafts.filter(matches).forEach((draft) => { paycheck.autoDetected.dismissed.push(draft); dismiss(draft); });
    state.paychecks.push(paycheck);
    state.household.activity.unshift(`Income added from your deposits: ${paycheck.name}, ${fmt(paycheck.amount)} ${labels[paycheck.recurrence]}`);
    changed = true;
  });
  return changed;
}

// ---- What the AI is told about the household's own decisions ----
// The model must never start from nothing: every request carries what the household has already decided - its "always categorize this way"
// rules first, then its recent categorized ledger rows (payee, Subcategory and account as the household finally left them, so every manual
// change, bulk change and correction is in there) - and is told to follow them for the same or a similar payee. One entry per payee, rules
// winning over history; only Subcategories/accounts that still exist are offered.
const LEARNED_EXAMPLE_LIMIT = 60;

function learnedExamples(state, validLineIds, validAccountIds) {
  const lineOk = validLineIds ? new Set(validLineIds) : null;
  const accountOk = validAccountIds ? new Set(validAccountIds) : null;
  const byPayee = new Map();
  const add = (payee, lineId, accountId) => {
    const text = String(payee || "").trim().replace(/\s+/g, " ").slice(0, 60);
    const key = normalizeForPayeeMatch(text);
    if (!key || !lineId || (lineOk && !lineOk.has(lineId))) return;
    const account = accountId && (!accountOk || accountOk.has(accountId)) ? accountId : "";
    const known = byPayee.get(key);
    if (known) { if (!known.accountId && account) known.accountId = account; return; }
    byPayee.set(key, { payee: text, lineId, accountId: account });
  };
  const rules = (state && state.transactionCategorizationRules) || {};
  const labels = (state && state.transactionCategorizationRuleLabels) || {};
  Object.keys(labels).forEach((key) => { if (rules[key]) add(labels[key], rules[key], ""); });
  [...((state && state.transactions) || [])]
    .filter((row) => row.lineId && row.payee && !(row.splits && row.splits.length))
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
    .forEach((row) => add(row.payee, row.lineId, row.accountId));
  return [...byPayee.values()].slice(0, LEARNED_EXAMPLE_LIMIT);
}

// The accounts the household has already linked payees to, for the "suggest an account" question (payee, account id; recent first, one per payee).
function learnedAccountExamples(state, validAccountIds) {
  const accountOk = validAccountIds ? new Set(validAccountIds) : null;
  const byPayee = new Map();
  [...((state && state.transactions) || [])]
    .filter((row) => row.accountId && row.payee && (!accountOk || accountOk.has(row.accountId)))
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
    .forEach((row) => {
      const key = normalizeForPayeeMatch(row.payee);
      if (key && !byPayee.has(key)) byPayee.set(key, { payee: String(row.payee).trim().replace(/\s+/g, " ").slice(0, 60), accountId: row.accountId });
    });
  return [...byPayee.values()].slice(0, LEARNED_EXAMPLE_LIMIT);
}

// ---- Remembering rows the household removed ----
// A row deleted from the Ledger or skipped in Bank stream was removed on purpose. A statement file has no bank id to recognise it by, so
// re-importing the file would bring it straight back; the row's date, amount, direction and payee are remembered instead and the same
// row is left out of later imports. Counted, not just matched: one remembered removal covers one row, so a second identical purchase
// the same day still comes in. Bank-fed rows are already protected by their bank id.
const REMOVED_ROW_LIMIT = 3000;

function removedRowSignature(row) {
  const amount = bankAmountOf(row);
  const cents = Math.round(Math.abs(amount) * 100);
  const payee = normalizeForPayeeMatch(row && row.payee);
  const date = String((row && row.date) || "").slice(0, 10);
  return cents && payee && date ? `${date}|${cents}|${amount < 0 ? "in" : "out"}|${payee}` : "";
}

// Remembers a removed row on a household state (mutating). Returns whether it was recorded.
function rememberRemovedRow(state, row) {
  const signature = removedRowSignature(row);
  if (!signature) return false;
  state.removedRowSignatures = [...(state.removedRowSignatures || []), signature].slice(-REMOVED_ROW_LIMIT);
  return true;
}

// The rows of an import that match a remembered removal, one row per remembered removal.
function rowsAlreadyRemoved(rows, signatures) {
  const remaining = new Map();
  (signatures || []).forEach((signature) => remaining.set(signature, (remaining.get(signature) || 0) + 1));
  const covered = [];
  (rows || []).forEach((row) => {
    const signature = removedRowSignature(row);
    if (!signature || !(remaining.get(signature) > 0)) return;
    remaining.set(signature, remaining.get(signature) - 1);
    covered.push(row);
  });
  return covered;
}

// ---- Learning a paycheck from a deposit the household removes ----
// A deposit that is really a paycheck already recorded as income (it would count twice) is deleted from the Ledger or skipped in Bank
// stream. That is the household saying "this is my paycheck": the payer is remembered on the paycheck (depositPayeeKeys) so later
// deposits from it are held instead of added, and when the deposit differs from the recorded amount the household is asked whether
// the paycheck should follow it (a raise, new hours), so the income stays what really arrives.
const PAYER_GENERIC_WORDS = new Set(["electronic", "deposit", "direct", "payroll", "payrol", "credit", "payment", "online", "from", "your", "with", "transfer", "bank", "ach", "salary", "paycheck", "pay", "wages", "deposits"]);
const PAYCHECK_LOOKING_PAYEE = /payroll|direct\s?dep|electronic\s?dep|salary|paycheck|wages|\bpay\b|ach\s?credit/i;

function payerWords(text) {
  return String(text || "").toLowerCase().split(/[^a-z]+/).filter((word) => word.length >= 3 && !PAYER_GENERIC_WORDS.has(word));
}

// Who a deposit came from, as a stable key: the first two meaningful words of the payee ("home depot"). Digits, dates and the generic
// bank wording (electronic deposit, payroll) change from payslip to payslip or are shared by every employer, so they are left out.
function depositPayerKey(payee) {
  return payerWords(payee).slice(0, 2).join(" ");
}

// The payday of `paycheck` closest to `dateKey`, within `windowDays` either side: { date, days } or null. Uses the paycheck's own schedule
// (its anchor date, recurrence and end date), so it works for weekly, biweekly, monthly and one-off pay alike.
function paydayNear(paycheck, dateKey, windowDays = 14) {
  if (!paycheck || !dateKey) return null;
  const center = parseDateKey(dateKey);
  const from = formatDateKeyFromDate(new Date(center.getFullYear(), center.getMonth(), center.getDate() - windowDays));
  const to = formatDateKeyFromDate(new Date(center.getFullYear(), center.getMonth(), center.getDate() + windowDays));
  const dates = paycheckAllOccurrenceDatesInRange(paycheck, from, to);
  if (!dates.length) return null;
  const best = dates.map((date) => ({ date, days: absoluteDaysBetweenDateKeys(date, dateKey) })).sort((a, b) => a.days - b.days)[0];
  return best;
}

// The recorded paychecks in the order they should be offered for a deposit: those that match on BOTH the payer's name and the payday (a payday
// within a week of the deposit date) first, then by name match (a learned payer beats one shared word), then by how near the payday is, then the
// account it is paid into, then how close the amount is. Each entry says which payday it matched, so the list can show the date.
function rankPaychecksForDeposit(row, paychecks) {
  const received = Math.round(Math.abs(Number(row && row.amount)) * 100) / 100;
  const payee = String((row && row.payee) || "");
  const payeeWords = new Set(payerWords(payee));
  const key = depositPayerKey(payee);
  return (paychecks || [])
    .filter((paycheck) => Number(paycheck.amount) > 0)
    .map((paycheck) => {
      const learned = key && (paycheck.depositPayeeKeys || []).includes(key);
      const nameWords = payerWords(String(paycheck.name || "").replace(/\(.*?\)/g, " "));
      const shared = nameWords.filter((word) => payeeWords.has(word)).length;
      const nameMatch = learned ? 2 : shared > 0 ? 1 : 0;
      const near = paydayNear(paycheck, row && row.date);
      const account = paycheck.depositAccountId || (paycheck.autoDetected && paycheck.autoDetected.accountId) || "";
      return {
        paycheck, nameMatch, payday: near ? near.date : "", days: near ? near.days : Infinity,
        sameAccount: Boolean(row && row.accountId) && account === row.accountId, gap: Math.abs(Number(paycheck.amount) - received)
      };
    })
    .sort((a, b) => {
      const bothA = a.nameMatch > 0 && a.days <= 7 ? 0 : 1;
      const bothB = b.nameMatch > 0 && b.days <= 7 ? 0 : 1;
      return bothA - bothB || b.nameMatch - a.nameMatch || a.days - b.days || Number(b.sameAccount) - Number(a.sameAccount) || a.gap - b.gap;
    });
}

// The recorded paycheck a removed deposit belongs to, or null: a deposit of $100 or more (negative amount) into the account the paycheck is
// paid to, worded like pay (or from a payer already learned), from the paycheck's learned payer or naming every meaningful word of the
// paycheck's own name ("Home Depot"). Refunds, transfers and the like never match. With several candidates the closest amount wins.
function planPaycheckLearning(row, paychecks) {
  const amount = Number(row?.amount);
  if (!row?.accountId || !(amount <= -SALARY_MIN_AMOUNT)) return null;
  const payee = String(row.payee || "");
  if (SALARY_PAYEE_DENYLIST.test(payee)) return null;
  const key = depositPayerKey(payee);
  const received = Math.round(-amount * 100) / 100;
  const payeeWords = new Set(payerWords(payee));
  const candidates = (paychecks || []).filter((paycheck) => {
    if (!(Number(paycheck.amount) > 0)) return false;
    const account = paycheck.depositAccountId || paycheck.autoDetected?.accountId || "";
    if (account !== row.accountId) return false;
    if (key && (paycheck.depositPayeeKeys || []).includes(key)) return true;
    const nameWords = payerWords(String(paycheck.name || "").replace(/\(.*?\)/g, " "));
    return PAYCHECK_LOOKING_PAYEE.test(payee) && nameWords.length > 0 && nameWords.every((word) => payeeWords.has(word));
  }).sort((a, b) => {
    // A payday within a week of the deposit date wins; otherwise (or on a tie) the closest amount does.
    const days = (paycheck) => { const near = paydayNear(paycheck, row.date); return near && near.days <= 7 ? near.days : Infinity; };
    const da = days(a);
    const db = days(b);
    return (da === db ? 0 : da < db ? -1 : 1) || Math.abs(Number(a.amount) - received) - Math.abs(Number(b.amount) - received);
  });
  const paycheck = candidates[0];
  if (!paycheck) return null;
  const previous = Number(paycheck.amount);
  return { paycheck, key, received, previous, differs: Math.abs(received - previous) > previous * 0.005 };
}

// ---- Income to verify: a paycheck deposit that was skipped in review or deleted waits on the Income page until someone says what it was ----
const INCOME_CHECK_LIMIT = 20;

// A deposit that matches a recorded paycheck, is worded like pay, or carries a paycheck's name (or its amount on its payday).
function depositLooksLikePay(row, paychecks) {
  const amount = Number(row && row.amount);
  if (!(amount <= -SALARY_MIN_AMOUNT) || SALARY_PAYEE_DENYLIST.test(String(row.payee || ""))) return false;
  if (planPaycheckLearning(row, paychecks) || PAYCHECK_LOOKING_PAYEE.test(String(row.payee || ""))) return true;
  return rankPaychecksForDeposit(row, paychecks).some((entry) => entry.nameMatch > 0 || (entry.days <= 3 && entry.gap <= Number(entry.paycheck.amount) * 0.02));
}

// Adds the deposit to the waiting list (once), with the likeliest paycheck filled in. Null when it does not look like pay.
function addIncomeCheck(state, row, id) {
  if (!depositLooksLikePay(row, state.paychecks)) return null;
  const signature = removedRowSignature(row);
  const waiting = signature && (state.incomeChecks || []).find((check) => removedRowSignature(check) === signature);
  if (waiting) return waiting;
  const best = rankPaychecksForDeposit(row, state.paychecks)[0];
  const key = depositPayerKey(row.payee);
  const check = {
    id, from: row.id ? "review" : "ledger", date: row.date, payee: row.payee || "Deposit", amount: Number(row.amount), accountId: row.accountId || "",
    paycheckId: best && (best.nameMatch > 0 || (best.days <= 7 && best.gap <= Number(best.paycheck.amount) * 0.1)) ? best.paycheck.id : "",
    // Whether this payer was already known before the removal, so "Not a paycheck" forgets only what the removal taught.
    knownPayer: Boolean(key) && (state.paychecks || []).some((paycheck) => (paycheck.depositPayeeKeys || []).includes(key))
  };
  state.incomeChecks = [check, ...(state.incomeChecks || [])].slice(0, INCOME_CHECK_LIMIT);
  return check;
}

// Takes the deposit (or the check itself) off the waiting list.
function dropIncomeCheck(state, row) {
  const signature = removedRowSignature(row);
  state.incomeChecks = (state.incomeChecks || []).filter((check) => check.id !== row.id && !(signature && removedRowSignature(check) === signature));
}

function forgetPayer(state, payee) {
  const key = depositPayerKey(payee);
  (state.paychecks || []).forEach((paycheck) => { if (paycheck.depositPayeeKeys) paycheck.depositPayeeKeys = paycheck.depositPayeeKeys.filter((item) => item !== key); });
}

// Applies it to a household state (mutating): the payer is remembered; with updateAmount the paycheck takes the deposit's amount, as does
// the payday it is for (the occurrence nearest the deposit date, within a week) and every later payday still at the old amount. Paydays
// already past keep what they were, so no balance moves backwards. Returns whether the amount changed.
function applyPaycheckLearning(state, plan, row, { updateAmount = false } = {}) {
  const { paycheck, key, received, previous } = plan;
  if (key && !(paycheck.depositPayeeKeys ||= []).includes(key)) paycheck.depositPayeeKeys.push(key);
  if (!updateAmount || !plan.differs) return false;
  paycheck.amount = received;
  if (paycheck.autoDetected) delete paycheck.autoDetected.pendingAmount;
  const own = (state.paycheckOccurrences || []).filter((occurrence) => occurrence.seriesId === paycheck.id);
  const nearest = own.filter((occurrence) => absoluteDaysBetweenDateKeys(occurrence.date, row.date) <= 7)
    .sort((a, b) => absoluteDaysBetweenDateKeys(a.date, row.date) - absoluteDaysBetweenDateKeys(b.date, row.date))[0];
  if (nearest) nearest.amount = received;
  own.forEach((occurrence) => { if (occurrence.date > row.date && occurrence.amount === previous) occurrence.amount = received; });
  (state.household.activity ||= []).unshift(`${paycheck.name}: income updated from $${previous.toFixed(2)} to $${received.toFixed(2)} to match your deposit`);
  return true;
}

// A bank deposit (negative amount) that lines up with a recurring paycheck occurrence deposited to the same account: within 2% of the
// amount and four days of the payday. Paycheck occurrences already add to the account's balance, so posting the bank's own deposit
// as well would count the income twice.
function matchesRecordedPaycheck(draft, occurrences, paychecks) {
  const amount = Number(draft?.amount);
  if (!draft?.accountId || !Number.isFinite(amount) || amount >= 0) return false;
  const received = -amount;
  const when = Date.parse(`${String(draft.date || "").slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(when)) return false;
  return (occurrences || []).some((occurrence) => {
    if (occurrence.depositAccountId !== draft.accountId) return false;
    const expected = Number(occurrence.amount);
    const day = Date.parse(`${String(occurrence.date || "").slice(0, 10)}T00:00:00Z`);
    if (!(expected > 0) || !Number.isFinite(day) || Math.abs(day - when) > 4 * 86400000) return false;
    if (Math.abs(received - expected) <= expected * 0.02) return true;
    // A payer the household taught (by removing one of its deposits) is the paycheck whatever the amount, so a raise is not added as new income.
    const payer = depositPayerKey(draft.payee);
    return Boolean(payer) && (paychecks || []).some((paycheck) => paycheck.id === occurrence.seriesId && (paycheck.depositPayeeKeys || []).includes(payer));
  });
}

// How a Bank stream row from a linked account moves the account's opening balance when it is posted to the ledger. A synced balance
// already includes every row the bank reported, so posting one must not change the total: the ledger gains the row's effect and the
// opening balance gives the same amount back.
function openingShiftForPostedRow(account, draft) {
  return Math.round(-pendingDraftEffect(account, [{ accountId: account.id, amount: bankAmountOf(draft) }]) * 100) / 100;
}

// ---- Linked accounts (SimpleFIN Bridge / SnapTrade) ----
// Pure helpers the web and mobile clients share for turning a sync payload into Bank stream rows, balance adjustments and holdings.
// The server only fetches and normalizes; the client applies the result through its normal whole-state save.

const LINKED_IMPORTED_ID_LIMIT = 3000;

// Splits a sync's transactions into ones to import (mapped to a local account, never imported before) and counts of what was
// skipped. knownIds = state.linkedImportedIds plus any externalId already on a ledger transaction or pending draft.
// The same bank transaction can reach the app under two different remote account ids: re-authorising a bank in SimpleFIN Bridge hands the
// accounts back with new ids, and a joint account can be visible through two logins. Its transaction ids differ, so the id check misses it.
// Two rows are the same transaction when they sit on the same app account, the same date and amount, with the same payee text apart from
// the digits and masking, and came from different remote accounts. Two equal purchases from the SAME remote account stay separate.
function remoteAccountOfExternalId(externalId) {
  const match = /^sf:([^:]+):/.exec(String(externalId || ""));
  return match ? match[1] : "";
}

function crossConnectionKey(row, accountId) {
  const payee = String(row.payee || "").toUpperCase().replace(/[\d*X\s]+/g, "").slice(0, 40);
  return `${accountId}|${row.date}|${bankAmountOf(row).toFixed(2)}|${payee}`;
}

// The other ledger rows that are the same bank transaction as `row` (same account, date, amount and payee text, from a different remote account).
// Used when a row leaves the ledger on purpose (split fully with a friend), so its twin leaves with it instead of being left behind.
function crossConnectionTwinsOf(row, rows) {
  const remote = remoteAccountOfExternalId(row && row.externalId);
  if (!remote || !row.accountId) return [];
  const key = crossConnectionKey(row, row.accountId);
  return (rows || []).filter((other) => {
    const otherRemote = remoteAccountOfExternalId(other.externalId);
    return other !== row && otherRemote && otherRemote !== remote && other.accountId === row.accountId && crossConnectionKey(other, other.accountId) === key;
  });
}

// ---- A bill shared with friends, as it shows in Transactions ----
// The bank moved the whole bill; the household's own spending is only its share. A shared ledger row keeps `amount` as that share (so budgets and
// reports count the right thing, on the phone too) and `friendShare` as the friends' part of the same bill, so balances and duplicate checks can
// use what the bank really moved. `billShareId` ties the row to its records under Shared expenses.
function bankAmountOf(row) {
  return Math.round((Number((row && row.amount) || 0) + Number((row && row.friendShare) || 0)) * 100) / 100;
}

// Moves `friendTotal` of a charge to the friends. Category splits keep their proportions, so each budget line counts only the household's part.
function shareLedgerRow(row, friendTotal, billShareId) {
  const before = Math.round(Number(row.amount || 0) * 100);
  const moved = Math.min(Math.max(0, Math.round(Number(friendTotal || 0) * 100)), Math.max(0, before));
  if (!moved) return false;
  const after = before - moved;
  if (row.splits && row.splits.length) {
    let left = after;
    row.splits = row.splits.map((split, index) => {
      const cents = index === row.splits.length - 1 ? left : Math.round((Math.round(Number(split.amount || 0) * 100) * after) / before);
      left -= cents;
      return { ...split, amount: cents / 100 };
    });
  }
  row.amount = after / 100;
  row.friendShare = (Math.round(Number(row.friendShare || 0) * 100) + moved) / 100;
  row.billShareId = row.billShareId || billShareId;
  return true;
}

// The opposite, for a record that is deleted or turned round: that friend's part counts as the household's again.
function unshareLedgerRow(row, part) {
  const moved = Math.min(Math.round(Number(part || 0) * 100), Math.round(Number(row.friendShare || 0) * 100));
  if (moved <= 0) return false;
  const before = Math.round(Number(row.amount || 0) * 100);
  const after = before + moved;
  if (row.splits && row.splits.length) {
    let left = after;
    row.splits = row.splits.map((split, index) => {
      const share = before > 0 ? Math.round(Number(split.amount || 0) * 100) / before : (index === 0 ? 1 : 0);
      const cents = index === row.splits.length - 1 ? left : Math.round(after * share);
      left -= cents;
      return { ...split, amount: cents / 100 };
    });
  }
  row.amount = after / 100;
  const remaining = Math.round(Number(row.friendShare || 0) * 100) - moved;
  if (remaining > 0) row.friendShare = remaining / 100;
  else { delete row.friendShare; delete row.billShareId; }
  return true;
}

const billTextKey = (text) => String(text || "").toUpperCase().replace(/[\d*X\s]+/g, "").slice(0, 40);

// The ledger row a Shared expenses record belongs to: by its link, or (records made before links were kept) the same account, date and wording.
function transactionForIou(iou, transactions) {
  if (!iou) return null;
  if (iou.billShareId) return (transactions || []).find((row) => row.billShareId === iou.billShareId) || null;
  if (!iou.date || !iou.reason) return null;
  return (transactions || []).find((row) => row.date === iou.date && (!iou.accountId || row.accountId === iou.accountId) && billTextKey(row.payee) === billTextKey(iou.reason)) || null;
}

// Rows a bill could be: money out, not already shared, at least as large as the friends' part; an exact total first, then the nearest date.
function shareCandidates(transactions, { total = 0, friendTotal = 0, date = "" } = {}, limit = 40) {
  const gap = (row) => (date && row.date ? Math.abs(Date.parse(`${row.date}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000 : 0);
  const exact = (row) => total > 0 && Math.abs(Number(row.amount) - total) < 0.005;
  return (transactions || [])
    .filter((row) => row && !row.billShareId && Number(row.amount) > 0 && Number(row.amount) >= friendTotal - 0.005 && gap(row) <= 60)
    .sort((a, b) => Number(exact(b)) - Number(exact(a)) || gap(a) - gap(b) || String(b.date).localeCompare(String(a.date)))
    .slice(0, limit);
}

// Ledger rows that were already moved to Shared Expenses: a row split entirely with friends leaves the ledger, so a bank row that still matches
// such a record (same account and date, same payee text apart from digits and masking, and the records add up to its whole amount) is the
// second copy of that bank transaction that came in through another connection. Bank-fed rows only; the caller removes what it returns.
function findRowsAlreadyShared(rows, ious) {
  const plain = (text) => String(text || "").toUpperCase().replace(/[\d*X\s]+/g, "").slice(0, 40);
  const totals = new Map();
  (ious || []).forEach((iou) => {
    if (iou.billShareId || !iou.accountId || !iou.date || !iou.reason) return;
    const key = `${iou.accountId}|${iou.date}|${plain(iou.reason)}`;
    totals.set(key, (totals.get(key) || 0) + Number(iou.amount || 0));
  });
  return (rows || []).filter((row) => {
    if (row.billShareId || !remoteAccountOfExternalId(row.externalId) || !row.accountId || (row.splits && row.splits.length)) return false;
    const total = totals.get(`${row.accountId}|${row.date}|${plain(row.payee)}`);
    return total !== undefined && Math.abs(Math.abs(Number(row.amount)) - total) < 0.005;
  });
}

// The ledger rows that duplicate another row from a different remote account, one row kept per group (the one that has been worked on:
// a category, a split, tags). Pure; the caller removes what it returns.
function findCrossConnectionDuplicates(rows) {
  const groups = new Map();
  (rows || []).forEach((row) => {
    const remote = remoteAccountOfExternalId(row.externalId);
    if (!remote || !row.accountId) return;
    const key = crossConnectionKey(row, row.accountId);
    groups.set(key, [...(groups.get(key) || []), { row, remote }]);
  });
  const drop = [];
  groups.forEach((members) => {
    if (new Set(members.map((member) => member.remote)).size < 2) return;
    const score = ({ row }) => (row.lineId ? 4 : 0) + (row.splits?.length ? 2 : 0) + (row.tags?.length ? 1 : 0);
    const keep = members.reduce((best, member) => (score(member) > score(best) ? member : best), members[0]);
    members.forEach((member) => { if (member !== keep && member.remote !== keep.remote) drop.push(member.row); });
  });
  return drop;
}

function selectNewLinkedTransactions(transactions, mappings, knownIds, existingRows) {
  const known = new Set(knownIds || []);
  const fresh = [];
  const crossDuplicateIds = [];
  const seenRemote = new Map();
  (existingRows || []).forEach((row) => {
    const remote = remoteAccountOfExternalId(row.externalId);
    if (!remote || !row.accountId) return;
    const key = crossConnectionKey(row, row.accountId);
    seenRemote.set(key, [...(seenRemote.get(key) || []), remote]);
  });
  let unmapped = 0;
  let alreadyImported = 0;
  (transactions || []).forEach((transaction) => {
    const accountId = mappings?.[transaction.remoteAccountId]?.accountId;
    if (!accountId) {
      // An account mapped to a holdings group or a debt has no transactions to import by design; only an account left unmapped counts as skipped.
      if (!mappings?.[transaction.remoteAccountId]?.groupId && !mappings?.[transaction.remoteAccountId]?.debtId) unmapped += 1;
      return;
    }
    if (known.has(transaction.externalId)) { alreadyImported += 1; return; }
    known.add(transaction.externalId);
    const key = crossConnectionKey(transaction, accountId);
    const remote = transaction.remoteAccountId || remoteAccountOfExternalId(transaction.externalId);
    if ((seenRemote.get(key) || []).some((other) => other !== remote)) { crossDuplicateIds.push(transaction.externalId); return; }
    seenRemote.set(key, [...(seenRemote.get(key) || []), remote]);
    fresh.push({ ...transaction, accountId });
  });
  return { fresh, unmapped, alreadyImported, crossDuplicates: crossDuplicateIds.length, crossDuplicateIds };
}

// The date each bank-fed Wealth account's records are complete from (account.syncedFrom), shown as a small tag so it is clear where the bank's
// history begins and where a statement import has to fill in. A sync that knows the coverage (a first sync or history import: the date asked
// for, or the first fully covered month when the bank returned less) supplies it; otherwise an account without one takes the date of its
// earliest bank row (or today). An earlier date is never replaced by a later one. Mutates `accounts`; returns how many changed.
function updateAccountsSyncedFrom(accounts, mappings, coverage, rows, todayKey) {
  let changed = 0;
  Object.entries(mappings || {}).forEach(([remoteId, mapping]) => {
    const account = mapping?.accountId ? (accounts || []).find((item) => item.id === mapping.accountId) : null;
    if (!account) return;
    let from = coverage?.[remoteId]?.from || "";
    if (!from && !account.syncedFrom) {
      const dates = (rows || []).filter((row) => row.externalId && row.accountId === account.id && row.date).map((row) => row.date).sort();
      from = dates[0] || todayKey;
    }
    if (from && (!account.syncedFrom || from < account.syncedFrom)) { account.syncedFrom = from; changed += 1; }
  });
  return changed;
}

// The date each bank-fed account's data runs through (account.syncedThrough), shown as the end tag next to "Synced from". It is the bank's own
// balance date for the account when it reports one (so an account the bank itself has not refreshed shows the older date), else today, and
// never a future date. lastSyncedAt is when this app/server last pulled it. Mutates `accounts`.
function markAccountsSynced(accounts, mappings, remoteAccounts, todayKey, nowIso) {
  (remoteAccounts || []).forEach((remote) => {
    const accountId = mappings?.[remote.remoteId]?.accountId;
    const account = accountId ? (accounts || []).find((item) => item.id === accountId) : null;
    if (!account) return;
    const reported = /^\d{4}-\d{2}-\d{2}/.test(String(remote.balanceDate || "")) ? String(remote.balanceDate).slice(0, 10) : todayKey;
    account.syncedThrough = reported > todayKey ? todayKey : reported;
    account.lastSyncedAt = nowIso;
  });
}

// How far back an account's own records go, beyond what its bank feed covers: the date of the earliest ledger transaction or waiting Bank stream row
// on a bank-fed account (one with syncedFrom) that did not come from the bank feed (a statement import, or an entry typed in), when that is earlier than
// syncedFrom - else "". Shown as a tag beside "Synced from", so importing older statements visibly pushes the history back. Derived, not stored, so it
// is right whichever way the rows arrived and survives edits and deletions.
function accountImportedFrom(account, transactions, drafts) {
  if (!account || !account.syncedFrom) return "";
  let earliest = "";
  [...(transactions || []), ...(drafts || [])].forEach((row) => {
    if (!row || row.accountId !== account.id || remoteAccountOfExternalId(row.externalId) || !/^\d{4}-\d{2}-\d{2}/.test(String(row.date || ""))) return;
    const date = String(row.date).slice(0, 10);
    if (!earliest || date < earliest) earliest = date;
  });
  return earliest && earliest < account.syncedFrom ? earliest : "";
}

// The link inside whatever a phone's Share menu hands the app (title, text and url fields; Instagram and TikTok put the link in `text`, often after
// a sentence). Returns the first http(s) link found, url field first, with trailing punctuation dropped; "" when there is none.
function sharedLinkFromShare(params) {
  const fields = [params && params.url, params && params.text, params && params.title];
  for (const field of fields) {
    const match = String(field || "").match(/https?:\/\/[^\s<>"']+/i);
    if (match) return match[0].replace(/[).,;:!?\]]+$/, "").slice(0, 500);
  }
  return "";
}

// ---- Paid back by others. A charge the household fronted for several people (a $419 membership for ten, say) is later repaid by deposits (Zelle,
// Venmo...). Linking those deposits to the charge files each one under the charge's own budget line, so the line nets down to the household's share
// and the money coming in is not mistaken for income; both bank balances stay exactly as the bank has them. The link lives on the deposit
// (paidBackFor = the charge's id) and is undone by restoring what the deposit had before. Pure apart from the rows passed in.
const PEER_PAYMENT_PAYEE = /zelle|venmo|cash\s?app|paypal|apple\s?cash|google\s?pay|splitwise/i;
const PAYBACK_WINDOW_DAYS = 60;

function paybackLineOf(charge) {
  if (!charge) return "";
  if (Array.isArray(charge.splits) && charge.splits.length) {
    const biggest = charge.splits.filter((part) => part && part.lineId).sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0))[0];
    return biggest ? biggest.lineId : "";
  }
  return charge.lineId || "";
}

function paybackSummary(charge, transactions) {
  const total = Math.round(Math.max(0, Number(charge && charge.amount) || 0) * 100) / 100;
  const rows = charge && charge.id ? (transactions || []).filter((row) => row && row !== charge && row.paidBackFor === charge.id) : [];
  const paid = Math.round(rows.reduce((sum, row) => sum + Math.max(0, -Number(row.amount || 0)), 0) * 100) / 100;
  return { rows, count: rows.length, total, paid, share: Math.round(Math.max(0, total - paid) * 100) / 100, covered: total > 0 && paid >= total - 0.005 };
}

// Money-in rows that could be repayments of `charge`: dated from a few days before it to two months after, not already linked, and no bigger than
// the charge. Deposits that look like person-to-person payments come first (flagged likely).
function paybackCandidates(charge, transactions) {
  if (!charge || !(Number(charge.amount) > 0) || !/^\d{4}-\d{2}-\d{2}/.test(String(charge.date || ""))) return [];
  const day = 86400000;
  const base = Date.parse(`${String(charge.date).slice(0, 10)}T00:00:00Z`);
  const lineId = paybackLineOf(charge);
  return (transactions || [])
    .filter((row) => {
      if (!row || row === charge || row.paidBackFor || !(Number(row.amount) < 0) || -Number(row.amount) > Number(charge.amount) + 0.005) return false;
      if (!/^\d{4}-\d{2}-\d{2}/.test(String(row.date || ""))) return false;
      const gap = (Date.parse(`${String(row.date).slice(0, 10)}T00:00:00Z`) - base) / day;
      return gap >= -3 && gap <= PAYBACK_WINDOW_DAYS;
    })
    .map((row) => ({ row, likely: PEER_PAYMENT_PAYEE.test(String(row.payee || "")), sameLine: Boolean(lineId && row.lineId === lineId) }))
    .sort((a, b) => (a.sameLine !== b.sameLine ? (a.sameLine ? -1 : 1) : a.likely !== b.likely ? (a.likely ? -1 : 1) : String(a.row.date).localeCompare(String(b.row.date))));
}

// The other side: charges that a repayment `deposit` could be paying back, for when the person is looking at the deposit. Dated from two months
// before it to a few days after, at least as big as the deposit; ones already filed on the deposit's own budget line come first (the person
// often files the Zelle under the same line by hand), then the closest in time.
function paybackChargesFor(deposit, transactions, { accounts = [], limit = 8, includePeer = false } = {}) {
  if (!deposit || !(Number(deposit.amount) < 0) || !/^\d{4}-\d{2}-\d{2}/.test(String(deposit.date || ""))) return [];
  const day = 86400000;
  const size = -Number(deposit.amount);
  const at = Date.parse(`${String(deposit.date).slice(0, 10)}T00:00:00Z`);
  const accountOf = new Map((accounts || []).map((account) => [account.id, account]));
  const note = ` ${String(deposit.payee || "").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const list = transactions || [];
  // What each charge has already been repaid, worked out once (a per-candidate scan of the whole ledger made the Bank stream hints slow).
  const paidBack = new Map();
  list.forEach((other) => { if (other && other.paidBackFor && Number(other.amount) < 0) paidBack.set(other.paidBackFor, (paidBack.get(other.paidBackFor) || 0) - Number(other.amount)); });
  const scored = list
    .filter((row) => {
      if (!row || row === deposit || !(Number(row.amount) > 0) || Number(row.amount) + 0.005 < size) return false;
      if (!/^\d{4}-\d{2}-\d{2}/.test(String(row.date || ""))) return false;
      // Money sent to a person (a Zelle or Venmo payment out) is not a bill that friends split.
      if (!includePeer && PEER_PAYMENT_PAYEE.test(String(row.payee || ""))) return false;
      const gap = (at - Date.parse(`${String(row.date).slice(0, 10)}T00:00:00Z`)) / day;
      return gap >= -3 && gap <= PAYBACK_WINDOW_DAYS;
    })
    .map((row) => {
      const gap = (at - Date.parse(`${String(row.date).slice(0, 10)}T00:00:00Z`)) / day;
      const amount = Number(row.amount);
      const left = amount - (row.id ? paidBack.get(row.id) || 0 : 0);
      const reasons = [];
      let score = 0;
      const token = paybackNameToken(row.payee);
      // The note naming the merchant is by far the strongest sign: more than everything circumstantial put together.
      if (token && note.includes(` ${token} `)) { score += 200; reasons.push("named in the note"); }
      // The usual pattern: spent on a card, the money comes back into another account.
      const account = accountOf.get(row.accountId);
      if (account && account.type === "credit_card") { score += 40; reasons.push("card purchase"); }
      if (row.accountId && deposit.accountId && row.accountId !== deposit.accountId) score += 10;
      else if (row.accountId && row.accountId === deposit.accountId) score -= 15;
      // Friends split a bill into equal shares: a charge that is a whole number of this deposit.
      const shares = Math.round(amount / size);
      if (shares >= 2 && shares <= 8 && Math.abs(amount - shares * size) <= Math.max(0.75, amount * 0.02)) { score += 50; reasons.push(`splits ${shares} ways`); }
      const ratio = amount / size;
      if (ratio > 25) score -= 40; else if (ratio <= 10) score += 10;
      if (gap >= 0 && gap <= 14) { score += 30; reasons.push(gap < 1 ? "same day" : `${Math.round(gap)} day${Math.round(gap) === 1 ? "" : "s"} before`); } else if (gap > 14 && gap <= 30) score += 12; else if (gap < 0) score += 5;
      const sameLine = Boolean(deposit.lineId && paybackLineOf(row) === deposit.lineId);
      if (sameLine) { score += 25; reasons.push("same budget line"); }
      return { row, sameLine, gap: Math.abs(gap), score, reasons, left };
    })
    // A charge already repaid in full, or with less left than this deposit, is not offered.
    .filter((item) => item.left + 0.005 >= size)
    .sort((a, b) => b.score - a.score || a.gap - b.gap);
  return Number.isFinite(limit) ? scored.slice(0, limit) : scored;
}

// A repayment's own note often names what it was for ("IXL share 2026"). `paybackMemoHint` finds the charge, among the ones the deposit could repay, whose merchant
// name appears as a whole word in that note: a much stronger sign than timing alone (which fits hundreds of ordinary purchases). The merchant name is the first
// meaningful word of the charge's payee, after card-processor prefixes and filler words. Returns the charge row, or null.
const PAYBACK_NAME_STOP = new Set(["sq", "tst", "pp", "pos", "www", "com", "net", "org", "inc", "llc", "ltd", "corp", "the", "and", "for", "from", "with", "payment", "payments", "pmts", "purchase", "online", "store", "shop", "mktplace", "marketplace", "debit", "credit", "card", "checkcard", "recurring", "autopay", "ach", "web", "bill", "pay", "zelle", "venmo", "paypal", "cash", "app"]);

function paybackNameToken(payee) {
  const words = String(payee || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.find((word) => word.length >= 3 && /^[a-z]/.test(word) && !PAYBACK_NAME_STOP.has(word)) || "";
}

// Every charge the deposit's note names (see above), closest first.
function paybackMemoHits(deposit, transactions) {
  if (!deposit || deposit.paidBackFor || !(Number(deposit.amount) < 0) || !PEER_PAYMENT_PAYEE.test(String(deposit.payee || ""))) return [];
  const note = ` ${String(deposit.payee).toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  return paybackChargesFor(deposit, transactions, { limit: Infinity, includePeer: true }).filter(({ row }) => {
    const token = paybackNameToken(row.payee);
    return token && note.includes(` ${token} `);
  }).map(({ row }) => row);
}

function paybackMemoHint(deposit, transactions) {
  return paybackMemoHits(deposit, transactions)[0] || null;
}

// A repayment obvious enough to link without asking: the note names exactly one charge in reach (two charges from the same merchant is a question, not an
// answer), that charge has a budget line to net against, and the deposit fits in what is still unpaid. A person who undid an automatic link is never
// asked again for that deposit. Returns the charge row, or null.
function paybackAutoMatch(deposit, transactions) {
  if (!deposit || deposit.paybackAutoDeclined) return null;
  // Not a transfer or a micro-deposit, and not a merchant echoing its own charge (a refund of the same purchase is the refund logic's job).
  if (/^\s*transfer\b/i.test(String(deposit.payee || "")) || -Number(deposit.amount) < 1) return null;
  const hits = paybackMemoHits(deposit, transactions);
  if (hits.length !== 1) return null;
  const charge = hits[0];
  // Only a merchant charge is repaid by friends: a Zelle to a person met by a Zelle from the same person is two people settling up, not a split bill.
  if (PEER_PAYMENT_PAYEE.test(String(charge.payee || ""))) return null;
  const words = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const echo = words(charge.payee).slice(0, 14);
  if (echo.length >= 6 && words(deposit.payee).includes(echo)) return null;
  if (!paybackLineOf(charge)) return null;
  const left = Number(charge.amount) - paybackSummary(charge, transactions).paid;
  return -Number(deposit.amount) <= left + 0.005 ? charge : null;
}

// Deposits already in the ledger that paybackAutoMatch is sure about, grouped by the charge they repay, for a one-tap "Link all". Auto-link only acts on rows as
// they arrive, so this finds the ones that were already there. Several deposits for one charge are taken in date order and only while together they still fit what
// is unpaid. Only the last `days` days; a row the person said is not a repayment (paybackAutoDeclined) is never offered. Returns [{ charge, rows, total, share }].
function foundRepayments(transactions, todayKey, days = 270) {
  const list = transactions || [];
  const cutoff = Date.parse(`${String(todayKey).slice(0, 10)}T00:00:00Z`) - days * 86400000;
  const groups = new Map();
  list.filter((row) => row && Number(row.amount) < 0 && !row.paidBackFor && !row.paybackAutoDeclined && Date.parse(`${String(row.date || "").slice(0, 10)}T00:00:00Z`) >= cutoff)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .forEach((row) => {
      const charge = paybackAutoMatch(row, list);
      if (!charge) return;
      const group = groups.get(charge) || { charge, rows: [], total: 0 };
      const left = Number(charge.amount) - paybackSummary(charge, list).paid - group.total;
      if (-Number(row.amount) > left + 0.005) return;
      group.rows.push(row);
      group.total = Math.round((group.total - Number(row.amount)) * 100) / 100;
      groups.set(charge, group);
    });
  return [...groups.values()].map((group) => ({ ...group, share: Math.round((Number(group.charge.amount) - paybackSummary(group.charge, list).paid - group.total) * 100) / 100 }));
}

// Accounts whose bank still lists charges as pending for days: banks post within a day or three, so an old pending row means the feed is behind, not
// that the household did something wrong. Returns [{ accountId, name, count, oldest }] for accounts with a pending row dated `days` or more before today.
function stuckPendingAccounts(accounts, todayKey, days = 3) {
  const cutoff = Date.parse(`${String(todayKey).slice(0, 10)}T00:00:00Z`) - days * 86400000;
  return (accounts || []).filter((account) => account && !account.closedAt && Array.isArray(account.pendingRows) && account.pendingRows.length).map((account) => {
    const dates = account.pendingRows.map((row) => String(row.date || "").slice(0, 10)).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort();
    const old = dates.filter((date) => Date.parse(`${date}T00:00:00Z`) <= cutoff);
    return old.length ? { accountId: account.id, name: account.name || "Account", count: old.length, oldest: old[0] } : null;
  }).filter(Boolean);
}

// What fills the household's saved data, biggest first: [{ key, label, bytes, pct, hint }]. Only the top entries worth a person's attention (at least 3%).
const SIZE_LABELS = {
  transactions: ["Transactions", "Transactions > Clean up removes rows before a date, saving a backup file first."],
  transactionInboxDrafts: ["Bank stream rows waiting", "Review or dismiss the rows waiting in Bank stream."],
  transactionInboxDone: ["Bank stream history", ""],
  budgetHistory: ["Budget history", ""],
  linkedImportedIds: ["Bank import memory", ""],
  household: ["Household settings and activity", ""],
  calendar: ["Calendar", ""],
  notes: ["Notes", "Delete notes and photos you no longer need."],
  meals: ["Meals and recipes", "Delete recipes you no longer use."],
  goals: ["Goals and net worth", ""],
  transfers: ["Transfers", ""],
  paycheckOccurrences: ["Paychecks", ""],
  decisions: ["Decisions", "Delete old decisions and their attachments."],
  documents: ["Documents", ""]
};
function householdSizeBreakdown(state) {
  const entries = Object.entries(state || {}).map(([key, value]) => ({ key, bytes: JSON.stringify(value === undefined ? null : value).length }));
  const total = entries.reduce((sum, entry) => sum + entry.bytes, 0) || 1;
  return entries.sort((a, b) => b.bytes - a.bytes).map((entry) => ({ key: entry.key, label: (SIZE_LABELS[entry.key] || [entry.key])[0], bytes: entry.bytes, pct: Math.round((entry.bytes / total) * 100), hint: (SIZE_LABELS[entry.key] || ["", ""])[1] })).filter((entry) => entry.pct >= 3).slice(0, 6);
}

// One calm line for Home when the bank sync is healthy: when it last ran and what it did. `links` are the linked-accounts overview rows; `pending` the number of
// charges still pending at the banks; `when` formats an ISO time. "" when no bank is linked or any link is not healthy (the problem card speaks then).
function bankSyncOkText(links, pending, when) {
  const active = (links || []).filter((link) => link.status === "active" && Object.keys(link.mappings || {}).length);
  if (!active.length) return "";
  const healthy = active.every((link) => link.lastRun && link.lastRun.ok !== false && !link.lastRun.limited && link.lastRun.stage === "applied");
  if (!healthy) return "";
  const latest = active.map((link) => link.lastRun).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  const imported = active.reduce((sum, link) => sum + Number(link.lastRun.added || 0), 0);
  return `Bank sync: last ran ${when(latest.at)}, ${imported ? `${imported} new transaction${imported === 1 ? "" : "s"} added` : "nothing new"}, all loaded${pending ? `; ${pending} still pending at the bank` : ""}.`;
}

// Repayments linked by the app on its own in the last `days` days that the person has not yet acknowledged: what Home lists with an Undo.
function autoLinkedPaybacks(transactions, nowMs, days = 14) {
  const byId = new Map((transactions || []).filter((row) => row && row.id).map((row) => [row.id, row]));
  return (transactions || [])
    .filter((row) => {
      if (!row || !row.paidBackFor || !row.paidBackAuto || row.paidBackAuto.seen) return false;
      const at = Date.parse(row.paidBackAuto.at);
      return Number.isFinite(at) && nowMs - at <= days * 86400000 && byId.has(row.paidBackFor);
    })
    .map((row) => ({ row, charge: byId.get(row.paidBackFor) }))
    .sort((a, b) => String(b.row.paidBackAuto.at).localeCompare(String(a.row.paidBackAuto.at)));
}

// Months with no record at all on a statement account (checking, savings, card) that is clearly in use, between that account's first and last record (at most a year
// back). This month is never listed: it is not over. Months already named by an open bank-history notice, or that the person said were
// idle (`ignored` holds "accountId|YYYY-MM"), are left out. Derived from the records, so it clears itself as statements come in.
const STATEMENT_GAP_TYPES = ["checking", "savings", "credit_card"];
const STATEMENT_GAP_MIN_ROWS = 5;
const STATEMENT_GAP_MAX_MONTHS = 12;

function statementGaps({ accounts, transactions, drafts, notices, ignored, today }) {
  const monthOf = (value) => String(value || "").slice(0, 7);
  const thisMonth = monthOf(today);
  if (!/^\d{4}-\d{2}$/.test(thisMonth)) return [];
  const step = (key, by) => { const [year, month] = key.split("-").map(Number); const at = year * 12 + (month - 1) + by; return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`; };
  const rows = [...(transactions || []), ...(drafts || [])].filter((row) => row && /^\d{4}-\d{2}/.test(String(row.date || "")));
  if (!rows.length) return [];
  const last = step(thisMonth, -1);
  const earliest = rows.reduce((min, row) => (monthOf(row.date) < min ? monthOf(row.date) : min), thisMonth);
  const first = earliest > step(last, -(STATEMENT_GAP_MAX_MONTHS - 1)) ? earliest : step(last, -(STATEMENT_GAP_MAX_MONTHS - 1));
  if (first > last) return [];
  const window = [];
  for (let key = first; key <= last; key = step(key, 1)) window.push(key);
  const skip = new Set(ignored || []);
  return (accounts || []).filter((account) => account && !account.closedAt && STATEMENT_GAP_TYPES.includes(account.type)).map((account) => {
    const own = rows.filter((row) => row.accountId === account.id);
    if (own.length < STATEMENT_GAP_MIN_ROWS) return null;
    const seen = new Set(own.map((row) => monthOf(row.date)));
    // Only months between the account's own first and last record: before it a card may simply not have existed yet, and after it the account may be unused.
    // (A bank that did not return early history raises its own notice, which is why leading gaps are not guessed at here.)
    const ownFirst = [...seen].sort()[0];
    const ownLast = [...seen].sort().pop();
    const named = new Set();
    (notices || []).filter((notice) => notice && notice.accountId === account.id && notice.fromMonth && notice.toMonth).forEach((notice) => {
      for (let key = notice.fromMonth, guard = 0; key <= notice.toMonth && guard < 240; key = step(key, 1), guard += 1) named.add(key);
    });
    const months = window.filter((key) => key > ownFirst && key < ownLast && !seen.has(key) && !named.has(key) && !skip.has(`${account.id}|${key}`));
    return months.length ? { accountId: account.id, accountName: account.name || "Account", months } : null;
  }).filter(Boolean);
}

// ["2026-02", "2026-03", "2026-05"] -> "Feb–Mar, May 2026"; across years each year is its own group.
function monthRunsLabel(months) {
  const list = [...new Set(months || [])].filter((key) => /^\d{4}-\d{2}$/.test(key)).sort();
  const name = (key) => ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(key.slice(5)) - 1];
  const index = (key) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5)) - 1;
  const groups = [];
  list.forEach((key) => {
    const year = key.slice(0, 4);
    let group = groups[groups.length - 1];
    if (!group || group.year !== year) { group = { year, runs: [] }; groups.push(group); }
    const run = group.runs[group.runs.length - 1];
    if (run && index(key) === index(run.to) + 1) run.to = key; else group.runs.push({ from: key, to: key });
  });
  return groups.map((group) => `${group.runs.map((run) => (run.from === run.to ? name(run.from) : `${name(run.from)}–${name(run.to)}`)).join(", ")} ${group.year}`).join("; ");
}

// The Home reminder to save the owner's own budget as the template for new households. `info` is what GET /api/admin/new-user-template returns. It
// offers the person's January 2025 when that month has a budget (their stated choice), otherwise the newest month that has one.
function newUserTemplateReminder({ info, isAdmin, dismissed, months }) {
  if (!isAdmin || !info || info.saved || dismissed) return { show: false, month: "" };
  const list = [...new Set(months || [])].filter((key) => /^\d{4}-\d{2}$/.test(key)).sort();
  const month = list.includes("2025-01") ? "2025-01" : list[list.length - 1] || "";
  return { show: Boolean(month), month };
}

// Starting from one repayment, the deposits that look like the same repayment from other people (a similar amount, still unlinked, a Zelle-style payee,
// near the charge), as long as together they do not exceed the charge. Only used to pre-tick the picker; the person can untick any.
function paybackSiblings(charge, deposit, transactions) {
  if (!charge || !deposit) return [];
  const size = -Number(deposit.amount);
  let remaining = Number(charge.amount) - size;
  const picked = [];
  paybackCandidates(charge, transactions).forEach(({ row, likely }) => {
    const amount = -Number(row.amount);
    if (row === deposit || !likely || Math.abs(amount - size) > Math.max(1, size * 0.1) || amount > remaining + 0.005) return;
    picked.push(row);
    remaining -= amount;
  });
  return picked;
}

// Links `deposits` to `charge`. Needs the charge to have a budget line (or a split with one), so the repayment has somewhere to net.
function applyPayback(charge, deposits) {
  const lineId = paybackLineOf(charge);
  if (!charge) return { ok: false, error: "That charge is no longer in the ledger.", linked: 0 };
  if (!lineId) return { ok: false, error: "Choose a subcategory for the charge first, so the repayments know which budget line to reduce.", linked: 0 };
  charge.id ||= `tx-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  let linked = 0;
  (deposits || []).forEach((row) => {
    if (!row || row === charge || row.paidBackFor || !(Number(row.amount) < 0)) return;
    row.paidBackPrev = { lineId: row.lineId || "", lineSource: row.lineSource || "", splits: Array.isArray(row.splits) && row.splits.length ? row.splits : null };
    row.paidBackFor = charge.id;
    row.lineId = lineId;
    row.lineSource = "payback";
    delete row.splits;
    linked += 1;
  });
  return { ok: true, error: "", linked };
}

function removePayback(row) {
  if (!row || !row.paidBackFor) return false;
  const prev = row.paidBackPrev || {};
  row.lineId = prev.lineId || "";
  if (prev.lineSource) row.lineSource = prev.lineSource; else delete row.lineSource;
  if (prev.splits) row.splits = prev.splits;
  delete row.paidBackFor;
  delete row.paidBackPrev;
  delete row.paidBackAuto;
  return true;
}

// After a charge is re-categorized its repayments follow it, so the household's share stays on the right line. Only rows this feature filed.
function syncPaybackLines(transactions) {
  const byId = new Map((transactions || []).filter((row) => row && row.id).map((row) => [row.id, row]));
  let changed = 0;
  (transactions || []).forEach((row) => {
    if (!row || !row.paidBackFor || row.lineSource !== "payback") return;
    const lineId = paybackLineOf(byId.get(row.paidBackFor));
    if (lineId && lineId !== row.lineId) { row.lineId = lineId; changed += 1; }
  });
  return changed;
}

// "What's new" card on Home: shown once per device for a release, to people whose account existed before it. A person who signs up after the release has nothing
// to compare with, so for them the note is marked seen instead of shown. `release` is { id, releasedAt (ISO) }.
function whatsNewVisible({ seenId, createdAt, release }) {
  if (!release || !release.id || seenId === release.id) return false;
  const created = createdAt ? Date.parse(createdAt) : NaN;
  const released = Date.parse(release.releasedAt);
  return !Number.isFinite(created) || !Number.isFinite(released) || created < released;
}

// A "bank history is missing" notice (see historyGapNotices) is satisfied once the person's own records cover every month it names: each month
// from fromMonth to toMonth has at least one row on that account, whether already in the ledger or still waiting in Bank stream. It is derived,
// never saved, so deleting the rows brings the notice back. A month with no activity at all keeps it open; "I've imported it" still dismisses.
function historyGapMissingMonths(notice, transactions, drafts) {
  if (!notice || !notice.accountId || !/^\d{4}-\d{2}$/.test(String(notice.fromMonth || "")) || !/^\d{4}-\d{2}$/.test(String(notice.toMonth || "")) || notice.toMonth < notice.fromMonth) return null;
  const seen = new Set();
  [...(transactions || []), ...(drafts || [])].forEach((row) => {
    if (row && row.accountId === notice.accountId) seen.add(String(row.date || "").slice(0, 7));
  });
  const missing = [];
  let [year, month] = notice.fromMonth.split("-").map(Number);
  for (let guard = 0; guard < 240; guard += 1) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    if (key > notice.toMonth) break;
    if (!seen.has(key)) missing.push(key);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return missing;
}

// The open notices, one row per account, with what is still missing right now: the union of every month its notices name that has no record yet,
// how many months those notices name in all, and how many are already covered. Derived each time, so it shrinks as statements are imported.
// Returns [{ key, accountId, accountName, noticeIds, missing: ["2026-02", ...], total, covered, oldestReturned }].
function historyGapSummary(notices, transactions, drafts) {
  const byAccount = new Map();
  (notices || []).forEach((notice) => {
    const missing = historyGapMissingMonths(notice, transactions, drafts);
    if (missing === null || !missing.length) return;
    const key = notice.accountId || notice.id;
    const row = byAccount.get(key) || { key, accountId: notice.accountId || "", accountName: notice.accountName || "", noticeIds: [], missing: new Set(), months: new Set(), oldestReturned: "" };
    row.noticeIds.push(notice.id);
    missing.forEach((month) => row.missing.add(month));
    let [year, month] = notice.fromMonth.split("-").map(Number);
    for (let guard = 0; guard < 240; guard += 1) {
      const monthKey = `${year}-${String(month).padStart(2, "0")}`;
      if (monthKey > notice.toMonth) break;
      row.months.add(monthKey);
      month += 1;
      if (month > 12) { month = 1; year += 1; }
    }
    if (notice.oldestReturned && (!row.oldestReturned || notice.oldestReturned < row.oldestReturned)) row.oldestReturned = notice.oldestReturned;
    byAccount.set(key, row);
  });
  return [...byAccount.values()].map((row) => ({ key: row.key, accountId: row.accountId, accountName: row.accountName, noticeIds: row.noticeIds, missing: [...row.missing].sort(), total: row.months.size, covered: row.months.size - row.missing.size, oldestReturned: row.oldestReturned }));
}

// What a month's plan should start from, line by line: the newest earlier month that has the line at all (a line that was left out of last month's
// saved plan, because it was added or the month was never saved, still carries from the month before). Returns Map(lineId -> { planned, month }).
// A line that was deliberately set to 0 last month stays 0: only a month that does not list the line is skipped.
function plannedCarryByLine(history, beforeMonth) {
  const carry = new Map();
  (history || [])
    .filter((budget) => budget && budget.month < beforeMonth && Array.isArray(budget.categories))
    .sort((a, b) => b.month.localeCompare(a.month))
    .forEach((budget) => budget.categories.forEach((category) => (category.lines || []).forEach((line) => {
      if (!carry.has(line.id)) carry.set(line.id, { planned: Number(line.planned || 0), month: budget.month });
    })));
  return carry;
}

// Lines that sit at 0 this month although an earlier month planned an amount (within the last `maxMonthsBack` months): the usual sign that a
// month was opened without copying, e.g. a mortgage or a utility. [{ id, name, category, planned (earlier amount), month (where it came from) }].
function linesMissingPlan(categories, history, month, maxMonthsBack = 6) {
  const carry = plannedCarryByLine(history, month);
  const [year, monthNumber] = String(month).split("-").map(Number);
  const oldest = new Date(year, monthNumber - 1 - maxMonthsBack, 1);
  const oldestKey = `${oldest.getFullYear()}-${String(oldest.getMonth() + 1).padStart(2, "0")}`;
  const rows = [];
  (categories || []).forEach((category) => (category.lines || []).forEach((line) => {
    const earlier = carry.get(line.id);
    if (!earlier || !(earlier.planned > 0) || earlier.month < oldestKey) return;
    if (Number(line.planned || 0) > 0 || line.rolloverAmount > 0) return;
    rows.push({ id: line.id, name: line.name, category: category.name, planned: earlier.planned, month: earlier.month });
  }));
  return rows.sort((a, b) => b.planned - a.planned);
}

const monthBefore = (month, back) => {
  const [year, monthNumber] = String(month).split("-").map(Number);
  const date = new Date(year, monthNumber - 1 - back, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};
// "Fill empty lines from last month's spending": for every budget line still planned at $0, last month's actual spending (rounded up to a whole
// dollar) becomes the plan. Lines that already have a plan, and lines nothing was spent on last month, are left alone. Does not change the state:
// returns [{ lineId, name, category, before, planned }] for the caller to apply (and to undo from `before`).
function planFromLastMonth(state) {
  const month = state && state.budget && state.budget.month;
  if (!month) return [];
  const last = monthBefore(month, 1);
  const rows = [];
  ((state.budget && state.budget.categories) || []).forEach((category) => (category.lines || []).forEach((line) => {
    if (Number(line.planned || 0) > 0 || (line.recurringBill && line.recurringBill.enabled)) return;
    const spent = spentByLineInMonth(state.transactions, line.id, last);
    if (spent > 0.004) rows.push({ lineId: line.id, name: line.name, category: category.name, before: Number(line.planned || 0), planned: Math.ceil(spent - 0.004) });
  }));
  return rows;
}
const withinFivePercent = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.05;

// A bill paid the same amount (within 5%) in each of the last `months` months, such as a mortgage EMI. Used for lines that sit at 0 this month with
// no earlier plan to copy: the payments themselves say what the month should plan. [{ id, name, category, planned (typical amount), month (latest paid) }].
function fixedBillLines(transactions, categories, month, months = 3) {
  const rows = [];
  (categories || []).forEach((category) => (category.lines || []).forEach((line) => {
    if (Number(line.planned || 0) > 0 || Number(line.rolloverAmount || 0) > 0) return;
    const paid = [];
    for (let back = 1; back <= months; back += 1) paid.push(spentByLineInMonth(transactions, line.id, monthBefore(month, back)));
    if (paid.some((amount) => !(amount >= 25))) return;
    const high = Math.max(...paid), low = Math.min(...paid);
    if (!withinFivePercent(low, high)) return;
    const sorted = [...paid].sort((a, b) => a - b);
    rows.push({ id: line.id, name: line.name, category: category.name, planned: Math.round(sorted[Math.floor(sorted.length / 2)] * 100) / 100, month: monthBefore(month, 1) });
  }));
  return rows.sort((a, b) => b.planned - a.planned);
}

// Earlier months saved with a line at 0 although that line was paid an amount that repeats in other months (two or more months within 5% of it),
// e.g. a mortgage planned in August and November but left at 0 in September and October. [{ id, name, category, months: [{ month, spent }] }].
function fixedBillHistoryGaps(history, transactions, month) {
  const lineIds = new Map();
  (history || []).forEach((budget) => (budget.categories || []).forEach((category) => (category.lines || []).forEach((line) => { if (!lineIds.has(line.id)) lineIds.set(line.id, { name: line.name, category: category.name }); })));
  const rows = [];
  lineIds.forEach((info, id) => {
    const spentBy = new Map();
    (transactions || []).forEach((transaction) => {
      const key = String(transaction.date || "").slice(0, 7);
      if (!key || spentBy.has(key)) return;
      spentBy.set(key, spentByLineInMonth(transactions, id, key));
    });
    const gaps = [];
    (history || []).forEach((budget) => {
      if (!budget || budget.month >= month || !Array.isArray(budget.categories)) return;
      const line = budget.categories.flatMap((category) => category.lines || []).find((item) => item.id === id);
      if (!line || Number(line.planned || 0) > 0) return;
      const spent = spentBy.get(budget.month) || 0;
      if (!(spent >= 25)) return;
      const repeats = [...spentBy].filter(([other, amount]) => other !== budget.month && amount >= 25 && withinFivePercent(Math.min(amount, spent), Math.max(amount, spent))).length;
      if (repeats >= 2) gaps.push({ month: budget.month, spent: Math.round(spent * 100) / 100 });
    });
    if (gaps.length) rows.push({ id, name: info.name, category: info.category, months: gaps.sort((a, b) => a.month.localeCompare(b.month)) });
  });
  return rows;
}

// Lines that need a look this month, worst first: over their plan, or (for everyday spending) already at 80% of it with less than two thirds of the
// month gone. A line with a due day (a bill) is only flagged once it is over its plan, since paying a bill in full is the plan.
// [{ id, name, category, planned, spent, over (spent - planned when over), share (spent / planned), kind: "over" | "pace" }].
function budgetWatchRows(categories, transactions, month, todayKey) {
  if (String(todayKey || "").slice(0, 7) !== month) return [];
  const [year, monthNumber] = month.split("-").map(Number);
  const daysInMonth = new Date(year, monthNumber, 0).getDate();
  const dayFraction = Math.min(1, Number(String(todayKey).slice(8, 10)) / daysInMonth);
  const rows = [];
  (categories || []).forEach((category) => (category.lines || []).forEach((line) => {
    const planned = Number(line.planned || 0);
    if (!(planned > 0)) return;
    const spent = spentByLineInMonth(transactions, line.id, month);
    const share = spent / planned;
    const isBill = Boolean(line.dueDay) || Boolean(line.recurringBill && line.recurringBill.enabled);
    if (spent > planned * 1.005 && spent - planned >= 5) rows.push({ id: line.id, name: line.name, category: category.name, planned, spent, over: spent - planned, share, kind: "over" });
    else if (!isBill && share >= 0.8 && dayFraction <= 2 / 3) rows.push({ id: line.id, name: line.name, category: category.name, planned, spent, over: 0, share, kind: "pace" });
  }));
  return rows.sort((a, b) => (b.kind === "over") - (a.kind === "over") || b.over - a.over || b.share - a.share);
}

function historyGapCovered(notice, transactions, drafts) {
  const missing = historyGapMissingMonths(notice, transactions, drafts);
  return missing !== null && missing.length === 0;
}

function openHistoryGapNotices(notices, transactions, drafts) {
  return (notices || []).filter((notice) => !historyGapCovered(notice, transactions, drafts));
}

// The charges a bank still lists as pending, kept on the account (account.pendingRows) so the Transactions page can show "pending at your
// banks". They are never imported (a pending row can change amount or disappear), so nothing counts them: not the ledger, budget or net worth.
// Every sync replaces the list for each account the bank answered for, so a charge leaves it the moment the bank posts (or drops) it; a row
// whose bank id is already known here is skipped. Mutates `accounts`.
const PENDING_ROWS_PER_ACCOUNT = 25;
function markAccountsPending(accounts, mappings, remoteAccounts, transactions, knownIds) {
  const known = new Set(knownIds || []);
  (remoteAccounts || []).forEach((remote) => {
    const accountId = mappings?.[remote.remoteId]?.accountId;
    const account = accountId ? (accounts || []).find((item) => item.id === accountId) : null;
    if (!account) return;
    const rows = (transactions || [])
      .filter((transaction) => transaction.remoteAccountId === remote.remoteId && transaction.pending && !known.has(transaction.externalId) && Number.isFinite(Number(transaction.amount)))
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
      .slice(0, PENDING_ROWS_PER_ACCOUNT)
      .map((transaction) => ({ id: String(transaction.externalId || ""), date: String(transaction.date || "").slice(0, 10), payee: String(transaction.payee || "").slice(0, 120), amount: Math.round(Number(transaction.amount) * 100) / 100 }));
    if (rows.length) account.pendingRows = rows; else delete account.pendingRows;
  });
}

// A household is saved as one JSON document in one request. The server accepts a save up to HOUSEHOLD_STATE_BODY_LIMIT_BYTES (4 MB); HOUSEHOLD_STATE_LIMIT is
// the size at which a bank import refuses to add more (3.5 MB, leaving room for what a person adds afterwards). Both were about 1 MB / 0.9 MB until
// 2026-11-24, when a household with a year of bank history (1,166 rows, 1.02 MB) stopped getting its overnight sync and could not save from the app either.
const HOUSEHOLD_STATE_BODY_LIMIT_BYTES = 4 * 1024 * 1024;
const HOUSEHOLD_STATE_LIMIT = 3500000;

// The household's activity log ("Assigned X to Y", ...) was never trimmed: one household had 1,981 entries (200 KB, a fifth of its data) of which the
// app shows a handful. Newest first, so the oldest fall off the end. Mutates and returns the state.
const ACTIVITY_LOG_KEEP = 300;
function capActivityLog(state) {
  const log = state && state.household && state.household.activity;
  if (Array.isArray(log) && log.length > ACTIVITY_LOG_KEEP) state.household.activity = log.slice(0, ACTIVITY_LOG_KEEP);
  return state;
}

// The list of Bank stream ids already accepted or dismissed only grows (36 KB for a year of one household). Far more than any person has waiting is kept, newest
// last, so this is a guard against unbounded growth, not a saving today. Run on every save with the activity cap.
const DONE_IDS_KEEP = 3000;
function capHouseholdState(state) {
  capActivityLog(state);
  if (state && Array.isArray(state.transactionInboxDone) && state.transactionInboxDone.length > DONE_IDS_KEEP) state.transactionInboxDone = state.transactionInboxDone.slice(-DONE_IDS_KEEP);
  return state;
}

// How full the household's saved data is against the import limit: { bytes, limit, pct, level: "ok" | "warn" (75%+) | "full" (90%+), label }.
function householdSizeInfo(state) {
  const bytes = JSON.stringify(state || {}).length;
  const pct = Math.round((bytes / HOUSEHOLD_STATE_LIMIT) * 100);
  return { bytes, limit: HOUSEHOLD_STATE_LIMIT, pct, level: pct >= 90 ? "full" : pct >= 75 ? "warn" : "ok", label: `${(bytes / 1e6).toFixed(1)} of ${(HOUSEHOLD_STATE_LIMIT / 1e6).toFixed(1)} MB` };
}

// A failed overnight run in words a person can act on. `error` is what the run recorded ("Could not load the new transactions: ..."). Returns { summary, fix }.
function explainSyncFailure(error) {
  const raw = String(error || "").replace(/^Could not load the new transactions:\s*/i, "").trim();
  if (/past the size|too large|too much data|size that can be saved/i.test(raw)) return { summary: "Your household data was too big to add the new transactions.", fix: "Free some space (Clean up, or remove old rows you no longer need), then try again." };
  if (/being edited|postponed/i.test(raw)) return { summary: "Your household was being edited while the new transactions loaded.", fix: "It tries again by itself, or press Try again now." };
  if (/auth|sign\s?in|log\s?in|credential|password|reconnect/i.test(raw)) return { summary: "A bank needs you to sign in again.", fix: "Re-authorise that bank in SimpleFIN Bridge, then press Try again now." };
  return { summary: raw ? `${raw.slice(0, 160)}${raw.length > 160 ? "…" : ""}` : "It stopped for a reason it did not report.", fix: "Press Try again now; if it keeps failing, the message above is what to check." };
}

// The imported-id memory is capped (oldest dropped) so household state stays well inside the save limit.
function rememberLinkedImportedIds(existingIds, newIds) {
  const merged = [...(existingIds || []), ...newIds.filter((id) => !(existingIds || []).includes(id))];
  return merged.length > LINKED_IMPORTED_ID_LIMIT ? merged.slice(merged.length - LINKED_IMPORTED_ID_LIMIT) : merged;
}

// Brings a Wealth account's balance in line with the bank's by adjusting its opening balance. Balances are derived from the opening
// balance plus the ledger, so this absorbs anything the ledger doesn't know about (history before the first sync, dismissed rows).
// currentBalance must already include pending Bank stream rows for the account (pendingDraftEffect), because accepting one later
// moves it into the ledger without changing the total. bankBalance follows SimpleFIN's sign (a card you owe money on is negative);
// for a credit card the app tracks the amount owed as a positive number.
function pendingDraftEffect(account, drafts) {
  const total = (drafts || []).filter((draft) => draft.accountId === account.id).reduce((sum, draft) => sum + Number(draft.amount || 0), 0);
  return account.type === "credit_card" ? total : -total;
}

function reconcileOpeningBalance(account, currentBalance, bankBalance) {
  const target = account.type === "credit_card" ? -Number(bankBalance) : Number(bankBalance);
  if (!Number.isFinite(target) || !Number.isFinite(Number(currentBalance))) return Number(account.openingBalance || 0);
  return Math.round((Number(account.openingBalance || 0) + (target - Number(currentBalance))) * 100) / 100;
}

// Makes a holdings group's total equal a bank-reported balance (a SimpleFIN investment/retirement account, which reports only a total
// with no shares or prices) WITHOUT discarding the per-holding detail: the listed holdings keep their own shares and prices, and one
// "balance adjustment" holding in the group carries whatever the listed holdings don't explain. If the listed holdings already add up
// to the balance or more (e.g. live prices ran ahead of the last sync), no adjustment is kept - assets can't go negative.
function applyBalanceToHoldingsGroup(assets, { linkId, remoteId, groupId, groupName, balance }, createId) {
  const linkedTo = `${linkId}:${remoteId}:adjust`;
  const inGroup = assets.filter((asset) => asset.groupId === groupId && asset.linkedTo !== linkedTo);
  const explained = inGroup.reduce((sum, asset) => sum + assetValue(asset), 0);
  const gap = Math.round((Number(balance) - explained) * 100) / 100;
  const without = assets.filter((asset) => asset.linkedTo !== linkedTo);
  if (!Number.isFinite(gap) || gap <= 0.004) return { assets: without, adjustment: 0 };
  const existing = assets.find((asset) => asset.linkedTo === linkedTo);
  const adjustment = { ...(existing || { id: createId(`${groupName}-balance`) }), name: `${groupName} balance adjustment`, assetClass: "stock", symbol: "", shares: 1, price: gap, costBasis: 0, holdingType: "fund", groupId, groupName: inGroup[0]?.groupName || groupName, linkedTo, value: gap };
  return { assets: [...without, adjustment], adjustment: gap };
}

// Brings a debt's remaining balance (and its net-worth liability) in line with a loan balance reported by the bank. SimpleFIN reports what
// you owe as a negative number, but the sign is not guaranteed across institutions, so the amount owed is the absolute value. Payments
// already sitting in the ledger on the debt's linked subcategory are marked applied: the bank's balance already reflects them, and the
// Ledger auto-EMI pass would otherwise subtract them from the new balance a second time.
function matchDebtToBankBalance({ debts, liabilities, transactions }, { debtId, balance }, signatureOf) {
  const debt = (debts || []).find((item) => item.id === debtId);
  const owed = Math.round(Math.abs(Number(balance)) * 100) / 100;
  if (!debt || !Number.isFinite(owed)) return { debts, liabilities, changed: false };
  const signatures = new Set(debt.appliedPaymentSignatures || []);
  if (debt.lineId) (transactions || []).filter((transaction) => transaction.lineId === debt.lineId).forEach((transaction) => signatures.add(signatureOf(transaction)));
  const nextDebt = { ...debt, balance: owed, ...(debt.lineId ? { appliedPaymentSignatures: [...signatures] } : {}) };
  return {
    debts: debts.map((item) => (item.id === debtId ? nextDebt : item)),
    liabilities: (liabilities || []).map((item) => (item.id === debtId ? { ...item, value: owed } : item)),
    changed: owed !== Number(debt.balance || 0)
  };
}

// Merges brokerage positions into net-worth assets. Holdings this link created carry linkedTo = "<linkId>:<remoteAccountId>" so a
// later sync updates them in place and removes the ones that were sold; a hand-entered holding with the same symbol in the target
// group is adopted rather than duplicated. mappings[remoteAccountId] = { groupId, groupName } picks the holdings group; with neither,
// a group named after the brokerage account is created.
function mergeBrokeragePositions(assets, { linkId, positions, cash, accounts, mappings }, createId) {
  let next = [...assets];
  let added = 0;
  let updated = 0;
  let removed = 0;
  Object.keys(mappings || {}).forEach((remoteId) => {
    const account = (accounts || []).find((item) => item.remoteId === remoteId);
    const mapping = mappings[remoteId] || {};
    const linkedTo = `${linkId}:${remoteId}`;
    const groupId = mapping.groupId || `linked-${linkId}-${remoteId}`;
    const groupName = mapping.groupName || next.find((asset) => asset.groupId === groupId)?.groupName || account?.name || "Brokerage";
    const mine = (positions || []).filter((position) => position.remoteAccountId === remoteId);
    const seen = new Set();
    mine.forEach((position) => {
      const symbol = String(position.symbol).toUpperCase();
      seen.add(symbol);
      const index = next.findIndex((asset) => (asset.linkedTo === linkedTo || (!asset.linkedTo && asset.groupId === groupId)) && String(asset.symbol || "").toUpperCase() === symbol);
      const fields = { symbol, shares: position.units, price: position.price, costBasis: position.costBasis, holdingType: position.holdingType, groupId, groupName, linkedTo };
      if (index >= 0) {
        const merged = { ...next[index], ...fields };
        merged.value = assetValue(merged);
        next = next.map((asset, i) => (i === index ? merged : asset));
        updated += 1;
      } else {
        const asset = { id: createId(symbol), name: position.name || symbol, assetClass: "stock", ...fields };
        asset.value = assetValue(asset);
        next.push(asset);
        added += 1;
      }
    });
    const before = next.length;
    next = next.filter((asset) => !(asset.linkedTo === linkedTo && asset.assetClass !== "cash" && !seen.has(String(asset.symbol || "").toUpperCase())));
    removed += before - next.length;
    const cashAmount = Number(cash?.[remoteId] || 0);
    const cashIndex = next.findIndex((asset) => asset.linkedTo === `${linkedTo}:cash`);
    if (cashIndex >= 0) {
      next = next.map((asset, i) => (i === cashIndex ? { ...asset, value: cashAmount, name: `${groupName} cash` } : asset));
    } else if (cashAmount > 0.004) {
      next.push({ id: createId(`${groupName}-cash`), name: `${groupName} cash`, assetClass: "cash", value: cashAmount, linkedTo: `${linkedTo}:cash` });
    }
  });
  return { assets: next, added, updated, removed };
}

// ---- Clean up old transactions ----
// Finds (and removes) ledger transactions and/or waiting Bank stream rows dated before a cutoff ("" = every date). Deliberately pure and
// non-mutating: the caller previews the counts, offers a CSV backup of exactly what would go, then applies the result.
function previewTransactionCleanup(state, { before, includeLedger, includeStream }) {
  const inRange = (item) => !before || String(item.date || "") < before;
  const ledger = includeLedger ? (state.transactions || []).filter(inRange) : [];
  const stream = includeStream ? (state.transactionInboxDrafts || []).filter(inRange) : [];
  const dates = [...ledger, ...stream].map((item) => String(item.date || "")).filter(Boolean).sort();
  return { ledger, stream, ledgerCount: ledger.length, streamCount: stream.length, oldest: dates[0] || "", newest: dates[dates.length - 1] || "" };
}

function applyTransactionCleanup(state, options) {
  const preview = previewTransactionCleanup(state, options);
  const drop = new Set([...preview.ledger, ...preview.stream]);
  return {
    transactions: (state.transactions || []).filter((item) => !drop.has(item)),
    transactionInboxDrafts: (state.transactionInboxDrafts || []).filter((item) => !drop.has(item)),
    removedLedger: preview.ledgerCount,
    removedStream: preview.streamCount
  };
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function removedTransactionsCsv(preview, accountNameOf) {
  const rows = [
    ...preview.ledger.map((item) => ["Ledger", item]),
    ...preview.stream.map((item) => ["Bank stream", item])
  ];
  const header = ["Source", "Date", "Payee", "Amount", "Category", "Subcategory", "Account", "Memo", "Tags"];
  const lines = rows.map(([source, item]) => [source, item.date, item.payee, item.amount, item.categoryName || "", item.subcategoryName || "", accountNameOf(item.accountId), item.memo || "", (item.tags || []).join("; ")].map(csvCell).join(","));
  return [header.join(","), ...lines].join("\n");
}

// Round-up watermark helper: state.transactions is newest-first (every add path unshifts), so the transactions added since
// the watermark are the FIRST (length - watermark) entries, not the tail.
function transactionsSinceWatermark(transactions, watermark) {
  const seen = Math.max(0, Number(watermark) || 0);
  const count = transactions.length - seen;
  return count > 0 ? transactions.slice(0, count) : [];
}

// "Posting Date" (Chase) and "Post Date"/"Trans. Date" (Discover) are real
// header text from those issuers' own CSV exports - without them, both
// files fail to find a header row at all and the whole import silently
// returns nothing.
const CSV_DATE_HEADERS = ["date", "transaction date", "posted date", "trans date", "posting date", "post date", "trans. date"];
// When a file has both the day of purchase ("Transaction Date") and the day the bank posted it ("Post Date"), the posted date is used, because it is
// the date a linked bank (SimpleFIN) reports for the same charge: the two sources then agree, duplicates line up, and a month's totals match.
const CSV_POST_DATE_HEADERS = ["post date", "posted date", "posting date"];
const CSV_PAYEE_HEADERS = ["description", "payee", "merchant", "name"];
const CSV_AMOUNT_HEADERS = ["amount"];
const CSV_DEBIT_HEADERS = ["debit"];
const CSV_CREDIT_HEADERS = ["credit"];
// DCU (and other credit unions) export a single signed Amount column plus a
// separate "Transaction Type" column holding the literal label DEBIT/CREDIT
// per row - an unambiguous, authoritative signal for which way the money
// moved, unlike guessing from the file's positive/negative row counts or
// payee text (see isCreditCardStyle below). Checked for first.
const CSV_TRANSACTION_TYPE_HEADERS = ["transaction type"];
// Wells Fargo's plain CSV export has no header row at all - just
// "date","amount","*","","description" per line, always exactly these five
// fields. Recognized structurally (every row has 5 fields, the first two
// look like a date and a number) since there's no header text to key off.
function parseHeaderlessWellsFargoCsv(rows) {
  const looksRight = rows.length > 0 && rows.every((row) => row.length === 5 && normalizeCsvDate(row[0]) && Number.isFinite(parseCsvAmount(row[1])));
  if (!looksRight) return [];
  const results = [];
  rows.forEach((row) => {
    const date = normalizeCsvDate(row[0]);
    const payee = String(row[4] || "").trim();
    const signedValue = parseCsvAmount(row[1]);
    if (!date || !payee || !Number.isFinite(signedValue) || signedValue === 0) return;
    if (signedValue < 0) {
      results.push({ date, payee, amount: Math.abs(signedValue) });
    } else {
      results.push({ date, payee, amount: -signedValue, isDeposit: true });
    }
  });
  return results;
}

// Bank exports vary in two ways this handles: (1) some files bury the real
// transaction table below a summary block (e.g. a beginning/ending balance
// recap) — rather than assuming row 0 is the header, this scans for the
// first row that actually looks like one; (2) a single signed Amount column
// means two entirely different things depending on the account type. A
// checking account's export is money-out-negative (a debit/spend is
// negative, a deposit is positive) - that's the default assumed below. A
// credit card export is the opposite (a purchase is positive - it increases
// what you owe - and only a payment/credit is negative), exactly like the
// PDF statement format parseCreditCardStatementText already handles; without
// detecting this, every real purchase in a credit-card CSV gets silently
// skipped and only the autopay/payment rows import (a real reported bug).
// Detected per-file from the data itself (no per-account settings needed):
// if there are more positive rows than negative ones, it's overwhelmingly
// likely a credit-card-style export (a checking account's activity is
// mostly negative debits, rarely mostly-positive), so that file is parsed
// with the credit-card sign convention instead.
// With { withTransactionDate: true }, a row from a file that has both a transaction date and a post date also carries `transactionDate` (the purchase day)
// when it differs from `date` (the posted day); planPostDateFixes uses it to find rows imported before the post date was preferred.
function parseBankCsvTransactions(text, { withTransactionDate = false } = {}) {
  const rows = parseDelimitedText(text).filter((row) => row.some((cell) => String(cell || "").trim() !== ""));
  const headerIndex = rows.findIndex((row) => {
    const cells = row.map((cell) => String(cell || "").trim().toLowerCase());
    const hasDate = cells.some((cell) => CSV_DATE_HEADERS.includes(cell));
    const hasPayee = cells.some((cell) => CSV_PAYEE_HEADERS.includes(cell));
    const hasAmount = cells.some((cell) => CSV_AMOUNT_HEADERS.includes(cell) || CSV_DEBIT_HEADERS.includes(cell));
    return hasDate && hasPayee && hasAmount;
  });
  if (headerIndex === -1) return parseHeaderlessWellsFargoCsv(rows);
  const header = rows[headerIndex].map((cell) => String(cell || "").trim().toLowerCase());
  const firstDateIndex = header.findIndex((cell) => CSV_DATE_HEADERS.includes(cell));
  const postDateIndex = header.findIndex((cell) => CSV_POST_DATE_HEADERS.includes(cell));
  const hasOtherDateColumn = header.some((cell, index) => CSV_DATE_HEADERS.includes(cell) && index !== postDateIndex);
  // Both kinds of date column: the posted one wins (a row whose posted cell is empty or unreadable falls back to the other).
  const dateIndex = postDateIndex !== -1 && hasOtherDateColumn ? postDateIndex : firstDateIndex;
  const fallbackDateIndex = dateIndex !== firstDateIndex ? firstDateIndex : -1;
  const payeeIndex = header.findIndex((cell) => CSV_PAYEE_HEADERS.includes(cell));
  const amountIndex = header.findIndex((cell) => CSV_AMOUNT_HEADERS.includes(cell));
  const debitIndex = header.findIndex((cell) => CSV_DEBIT_HEADERS.includes(cell));
  const creditIndex = header.findIndex((cell) => CSV_CREDIT_HEADERS.includes(cell));
  const transactionTypeIndex = header.findIndex((cell) => CSV_TRANSACTION_TYPE_HEADERS.includes(cell));
  const dataRows = rows.slice(headerIndex + 1);

  let isCreditCardStyle = false;
  // A checking account's own outgoing payment that funds a *different*
  // account's autopay (e.g. this checking account's "CITI AUTOPAY PAYMENT"
  // withdrawal, paying down an external Citi card) matches the same
  // payment-description wording the heuristic below uses to spot a credit
  // card's own payoff row, so it was misfiring on ordinary checking exports
  // whenever the household happened to pay other cards by ACH from this
  // account - one bad row-count skew or matching description was enough to
  // flip the whole file to the wrong (credit-card) sign convention, stored
  // amounts as raw exactly like the CSV, and every deposit/withdrawal in
  // that file displayed backwards. The explicit per-row type label below is
  // authoritative and never needs this guess at all, so it's skipped
  // whenever that column exists.
  if (debitIndex === -1 && transactionTypeIndex === -1 && amountIndex !== -1) {
    const signedAmounts = dataRows.map((row) => parseCsvAmount(row[amountIndex])).filter(Number.isFinite);
    const positiveCount = signedAmounts.filter((value) => value > 0).length;
    const negativeCount = signedAmounts.filter((value) => value < 0).length;
    // A "...PAYMENT...THANK YOU"/"ONLINE PAYMENT"-style negative row is a
    // strong, description-based signal on its own regardless of volume - a
    // checking account never describes its own deposits that way, only a
    // credit card's own payoff does. Without this, a small file with an even
    // (or negative-majority) split of purchases vs. payments/refunds - a
    // perfectly ordinary partial-month Amex/Discover export - loses the
    // volume-count tiebreak and gets parsed with the wrong sign convention
    // entirely (a real purchase misread as a deposit, a real refund misread
    // as a purchase).
    const hasPaymentDescriptionSignal = dataRows.some((row) => {
      const value = parseCsvAmount(row[amountIndex]);
      return Number.isFinite(value) && value < 0 && STATEMENT_PAYMENT_DESCRIPTION.test(String(row[payeeIndex] || ""));
    });
    isCreditCardStyle = hasPaymentDescriptionSignal || (positiveCount > negativeCount && positiveCount > 0);
  }

  const results = [];
  dataRows.forEach((row) => {
    const date = normalizeCsvDate(row[dateIndex]) || (fallbackDateIndex !== -1 ? normalizeCsvDate(row[fallbackDateIndex]) : "");
    const payee = String(row[payeeIndex] || "").trim();
    let amount = NaN;
    let isDeposit = false;
    let isPayment = false;
    if (transactionTypeIndex !== -1) {
      const typeLabel = String(row[transactionTypeIndex] || "").trim().toLowerCase();
      const magnitude = Math.abs(parseCsvAmount(row[amountIndex]));
      if (Number.isFinite(magnitude) && magnitude !== 0 && (typeLabel === "debit" || typeLabel === "credit")) {
        if (typeLabel === "debit") {
          amount = magnitude;
        } else {
          amount = -magnitude;
          if (STATEMENT_PAYMENT_DESCRIPTION.test(payee)) isPayment = true;
          else isDeposit = true;
        }
      }
    } else if (debitIndex !== -1) {
      const debitValue = parseCsvAmount(row[debitIndex]);
      if (Number.isFinite(debitValue) && debitValue > 0) {
        amount = debitValue;
      } else if (creditIndex !== -1) {
        // A separate Debit/Credit column pair (Citi and similar) - a Credit
        // row is either an autopay/card-payment (money moving from a bank
        // account to pay this card down, not a purchase or refund of one) or
        // real money in. Both are kept (never silently dropped - a household
        // still needs to see and reconcile a payoff, typically via Move to
        // Transfers), just flagged differently so Bank Stream can label
        // them distinctly. Some exports store the Credit value as
        // already-negative, others as a plain positive magnitude - normalize
        // to negative either way, since that's this parser's convention for
        // money coming back.
        const creditValue = parseCsvAmount(row[creditIndex]);
        if (Number.isFinite(creditValue) && creditValue !== 0) {
          amount = -Math.abs(creditValue);
          if (STATEMENT_PAYMENT_DESCRIPTION.test(payee)) isPayment = true;
          else isDeposit = true;
        }
      }
    } else if (amountIndex !== -1) {
      const signedValue = parseCsvAmount(row[amountIndex]);
      if (!Number.isFinite(signedValue) || signedValue === 0) {
        amount = NaN;
      } else if (isCreditCardStyle) {
        // A payoff/autopay row is money moving from a bank account to pay
        // down the card, not a purchase or a refund of one - previously
        // dropped entirely here (silently, with no way to see or reconcile
        // it), the same class of bug as the checking-side deposit case
        // below. Now kept and flagged, so it lands in Bank Stream where
        // Move to Transfers is the correct next step. Everything else keeps
        // its real sign: positive stays a purchase, negative stays a
        // refund/credit (nets against the original purchase automatically).
        amount = signedValue;
        isPayment = STATEMENT_PAYMENT_DESCRIPTION.test(payee);
      } else if (signedValue < 0) {
        amount = Math.abs(signedValue);
      } else {
        // A checking-style export's raw positive value is a deposit (money
        // in, e.g. a paycheck or transfer) - previously only the negative
        // (money-out) rows above were kept here and every deposit was
        // silently dropped from the import entirely. Flip it to this app's
        // negative/income sign convention instead of dropping it, and flag
        // it so Bank Stream can label it as a deposit rather than a refund.
        amount = -signedValue;
        isDeposit = true;
      }
    }
    if (date && payee && Number.isFinite(amount) && amount !== 0) {
      const transactionDate = withTransactionDate && fallbackDateIndex !== -1 ? normalizeCsvDate(row[fallbackDateIndex]) : "";
      const flags = { ...(isDeposit ? { isDeposit: true } : {}), ...(isPayment ? { isPayment: true } : {}), ...(transactionDate && transactionDate !== date ? { transactionDate } : {}) };
      results.push(Object.keys(flags).length ? { date, payee, amount, ...flags } : { date, payee, amount });
    }
  });
  return results;
}

// Rows imported before the post date was preferred carry the purchase day. Given a statement's rows (parseBankCsvTransactions with withTransactionDate),
// finds the ledger transactions and waiting Bank stream rows that came from it - not from a bank feed, same amount, still on the purchase day, a similar
// payee, on the chosen account (or on none) - and proposes moving each to its post date. One statement row per stored row. Returns
// { fixes: [{ kind: "ledger"|"draft", id, index, payee, amount, from, to, monthChanges }], notFound } where notFound counts statement rows that differ in
// date but matched nothing (already moved, deleted, moved to Transfers, or never imported).
function planPostDateFixes(statementRows, transactions, drafts, accountId) {
  const pool = [
    ...(transactions || []).map((row, index) => ({ kind: "ledger", row, index })),
    ...(drafts || []).map((row, index) => ({ kind: "draft", row, index }))
  ].filter(({ row }) => row && !remoteAccountOfExternalId(row.externalId) && (!accountId || !row.accountId || row.accountId === accountId));
  const claimed = new Set();
  const fixes = [];
  let notFound = 0;
  (statementRows || []).forEach((csv) => {
    if (!csv.transactionDate || csv.transactionDate === csv.date) return;
    const found = pool.find((candidate) => !claimed.has(candidate.row)
      && Number(candidate.row.amount) === Number(csv.amount)
      && String(candidate.row.date || "").slice(0, 10) === csv.transactionDate
      && payeesFuzzyMatch(candidate.row.payee, csv.payee));
    if (!found) { notFound += 1; return; }
    claimed.add(found.row);
    fixes.push({ kind: found.kind, id: found.row.id || "", index: found.index, payee: found.row.payee, amount: Number(found.row.amount), from: csv.transactionDate, to: csv.date, monthChanges: csv.transactionDate.slice(0, 7) !== csv.date.slice(0, 7) });
  });
  return { fixes, notFound };
}

function normalizeForAccountMatch(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Matches any of several text hints (a filename, a label extracted from the
// file's own content, etc.) against an account by name — e.g. an export
// named "Costco Citi Jul 142026.CSV" should land on an account named
// "Costco Citi" without the household having to rename anything. Each hint
// is normalized (lowercase, punctuation/spaces removed) and checked either
// containing or contained by an account's own normalized name, so a longer
// hint with extra words (dates, statement numbers, account digits) still
// matches a shorter account name and vice versa. Hints are tried in order;
// the first one that matches any account wins.
function matchAccountByHints(hints, accounts) {
  for (const hint of hints || []) {
    const normalized = normalizeForAccountMatch(String(hint || "").replace(/\.[^.]+$/, ""));
    if (!normalized) continue;
    const match = (accounts || []).find((account) => {
      const accountNormalized = normalizeForAccountMatch(account.name);
      return accountNormalized && (normalized.includes(accountNormalized) || accountNormalized.includes(normalized));
    });
    if (match) return match;
  }
  return null;
}

function matchAccountByFilename(filename, accounts) {
  return matchAccountByHints([filename], accounts);
}

// A checking-account "Account Activity" PDF's own title line ("Adv Plus
// Banking - 6769 : Account Activity") names the real account/last-4 digits
// - unlike the upload's filename, which BofA's own print export always
// generates as the same generic "...Print Transaction Details.pdf"
// regardless of which account it's for, so filename-only matching can never
// succeed for this format. Returns "" when the line isn't present (e.g. a
// credit-card statement, which has no such title line at all).
function extractAccountActivityLabel(text) {
  const match = String(text || "").match(/^(.+?)\s*:\s*Account Activity\s*$/mi);
  return match ? match[1].trim() : "";
}

const DUPLICATE_TRANSACTION_DATE_TOLERANCE_DAYS = 2;

// Named distinctly from app.js's own daysBetweenDateKeys (a signed day-shift
// helper for chore recurrence) — shared-logic.js and app.js are separate
// <script> tags in the same global scope, so two same-named top-level
// functions silently collide and the later-loaded one (app.js) wins,
// breaking whichever caller expected the other's behavior.
function absoluteDaysBetweenDateKeys(leftKey, rightKey) {
  const millisecondsPerDay = 24 * 60 * 60 * 1000;
  return Math.abs(parseDateKey(leftKey).getTime() - parseDateKey(rightKey).getTime()) / millisecondsPerDay;
}

// A CSV re-imported over an overlapping date range (or a bank stream item
// that was already accepted into the ledger) reproduces the same amount,
// with the date drifting a day or two — a pending charge often posts a
// couple days later/earlier than it first appeared. Payee text is not
// checked: a CSV row's payee is the bank's raw statement description while
// the same charge in the ledger may carry a short hand-typed or
// recurring-bill name, so matching on amount and date alone catches more
// real duplicates than payee text ever reliably would.
//
// Two rows from a linked bank each carry the bank's own transaction id (externalId): the same id is the same transaction, and two
// different ids are two real transactions (two $10 coffees in a day), so the amount-and-date guess only applies when at least one
// side has no bank id (a hand-entered ledger row or a statement file).
function isDuplicateTransaction(candidate, existingTransactions) {
  const candidateAmount = Number(candidate.amount);
  return (existingTransactions || []).some((transaction) => {
    if (candidate.externalId && transaction.externalId) return candidate.externalId === transaction.externalId;
    return bankAmountOf(transaction) === candidateAmount &&
      absoluteDaysBetweenDateKeys(transaction.date, candidate.date) <= DUPLICATE_TRANSACTION_DATE_TOLERANCE_DAYS;
  });
}

// Detects the *other side* of an account-to-account transfer (e.g. a
// checking account's "-500 Payment to Card" and the card's own "+500
// Payment Received"), so it can be offered as a Transfer instead of two
// unrelated expense/income transactions. Unlike isDuplicateTransaction
// (same amount, same account implied, catches re-imports), a transfer match
// needs the OPPOSITE amount on a DIFFERENT account within the same short
// date window - reuses the same tolerance constant and day-math rather than
// inventing a second one. Returns the matched record itself (like
// orderRefundMatch), not a boolean, since callers need its account/id to
// offer clearing both sides at once.
function findTransferCandidate(candidate, otherTransactions) {
  if (!candidate.accountId) return null;
  const candidateAmount = Number(candidate.amount);
  return (otherTransactions || []).find((other) =>
    other.accountId && other.accountId !== candidate.accountId &&
    Number(other.amount) === -candidateAmount &&
    absoluteDaysBetweenDateKeys(other.date, candidate.date) <= DUPLICATE_TRANSACTION_DATE_TOLERANCE_DAYS
  ) || null;
}

// Transfers: identical records (same date, from/to accounts, amount) are a hint, not proof - two real $500 payments on one day look the same.
// What separates them is the bank rows behind each: one outgoing and one incoming row make one transfer, two of each make two. Transfers
// made from rows remember them (`sourceIds`), so only copies with no distinct rows of their own are offered for removal, and a manual
// entry identical to an existing transfer is asked about first.
function transferSourceIds(...rows) {
  return rows.map((row) => row && (row.externalId || row.id)).filter(Boolean);
}

function transferKey(transfer) {
  return [transfer.date || "", transfer.fromAccountId || "", transfer.toAccountId || "", Math.round(Math.abs(Number(transfer.amount) || 0) * 100)].join("|");
}

function findDuplicateTransfer(transfers, candidate) {
  const key = transferKey(candidate);
  return (transfers || []).find((transfer) => transferKey(transfer) === key) || null;
}

// The extra copies in a transfer list: identical transfers (same date, accounts and amount) are copies unless each came from its own pair of
// bank rows (`sourceIds`, set when a transfer is made from waiting/Ledger rows) - two real $500 payments the same day are two transfers.
// The first of each group is kept; the rest are returned (the same objects, in list order).
function planDuplicateTransferRemoval(transfers) {
  const kept = new Map();
  const extras = [];
  const distinct = (a, b) => (a.sourceIds || []).length && (b.sourceIds || []).length && !(a.sourceIds || []).some((id) => (b.sourceIds || []).includes(id));
  (transfers || []).forEach((transfer) => {
    const key = transferKey(transfer);
    const group = kept.get(key) || [];
    if (group.some((other) => !distinct(other, transfer))) extras.push(transfer);
    else kept.set(key, [...group, transfer]);
  });
  return extras;
}

// Statement rows that are halves of transfers already recorded. Counted, not just matched: each recorded transfer accounts for ONE row
// leaving its from-account and ONE row reaching its to-account (same amount, within the duplicate window), so a file holding two real $500
// payments on one day, against one recorded transfer, brings the second one in. Returns the rows to leave out.
function rowsCoveredByTransfers(rows, accountId, transfers) {
  if (!accountId) return [];
  const usedOut = new Set();
  const usedIn = new Set();
  const covered = [];
  (rows || []).forEach((row) => {
    if (!Number(row.amount)) return;
    const cents = Math.round(Math.abs(Number(row.amount)) * 100);
    const leaving = Number(row.amount) > 0;
    const used = leaving ? usedOut : usedIn;
    const index = (transfers || []).findIndex((transfer, position) => !used.has(position)
      && Math.round(Math.abs(Number(transfer.amount) || 0) * 100) === cents
      && (leaving ? transfer.fromAccountId === accountId : transfer.toAccountId === accountId)
      && absoluteDaysBetweenDateKeys(transfer.date, row.date) <= DUPLICATE_TRANSACTION_DATE_TOLERANCE_DAYS);
    if (index < 0) return;
    used.add(index);
    covered.push(row);
  });
  return covered;
}

// ---- Check the records against the bank (a statement, or the bank asked again) ----
// Accounts for every row the source lists: in the ledger, waiting in Bank stream, removed by the household (a remembered removal, or a bank row imported
// once that is nowhere now), half of a recorded transfer, still pending at the bank, or MISSING (nothing accounts for it). The other way round, rows
// FamilyLoop holds for that account inside the source's dates that the source does not list come back as `extras`. Rows are { date, payee, amount
// (the app's convention: positive = money out), externalId? (a bank row), pending? }. Matching is by bank id when there is one, otherwise by amount
// and direction within four days, preferring the same day and a payee that reads alike; each record accounts for one row only.
function checkRowsAgainstRecords({ rows, accountId, transactions, drafts, removedSignatures, transfers, importedIds }) {
  const pool = [
    ...(transactions || []).map((row) => ({ kind: "ledger", row })),
    ...(drafts || []).map((row) => ({ kind: "stream", row }))
  ].filter(({ row }) => row && row.accountId === accountId);
  const byExternalId = new Map(pool.filter((entry) => entry.row.externalId).map((entry) => [entry.row.externalId, entry]));
  const imported = new Set(importedIds || []);
  const claimed = new Set();
  const sorted = [...(rows || [])].filter((row) => row && /^\d{4}-\d{2}-\d{2}/.test(String(row.date || "")) && Number.isFinite(Number(row.amount))).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const items = [];
  const open = [];
  sorted.forEach((row) => {
    const item = { row, status: "", match: null };
    items.push(item);
    if (row.pending) { item.status = "pending"; return; }
    const direct = row.externalId ? byExternalId.get(row.externalId) : null;
    if (direct && !claimed.has(direct.row)) { claimed.add(direct.row); item.status = direct.kind; item.match = direct.row; return; }
    if (row.externalId && imported.has(row.externalId) && !direct) { item.status = "removed"; return; }
    const cents = Math.round(Math.abs(Number(row.amount)) * 100);
    const leaving = Number(row.amount) > 0;
    const found = pool
      .filter(({ row: other }) => !claimed.has(other) && Math.round(Math.abs(bankAmountOf(other)) * 100) === cents && (bankAmountOf(other) > 0) === leaving && absoluteDaysBetweenDateKeys(other.date, row.date) <= 4)
      .map((entry) => ({ entry, days: absoluteDaysBetweenDateKeys(entry.row.date, row.date), alike: payeesFuzzyMatch(entry.row.payee, row.payee) }))
      .filter(({ days, alike }) => alike || days === 0)
      .sort((a, b) => (a.alike !== b.alike ? (a.alike ? -1 : 1) : a.days - b.days))[0];
    if (found) { claimed.add(found.entry.row); item.status = found.entry.kind; item.match = found.entry.row; return; }
    open.push(item);
  });
  const removed = new Set(rowsAlreadyRemoved(open.map((item) => item.row), removedSignatures));
  open.forEach((item) => { if (removed.has(item.row)) { item.status = "removed"; removed.delete(item.row); } });
  const stillOpen = open.filter((item) => !item.status);
  const transferRows = new Set(rowsCoveredByTransfers(stillOpen.map((item) => item.row), accountId, transfers));
  stillOpen.forEach((item) => { item.status = transferRows.has(item.row) ? "transfer" : "missing"; });
  const dates = sorted.filter((row) => !row.pending).map((row) => String(row.date).slice(0, 10));
  const from = dates[0] || "";
  const to = dates[dates.length - 1] || "";
  const extras = from ? pool.filter(({ row }) => !claimed.has(row) && String(row.date || "").slice(0, 10) >= from && String(row.date || "").slice(0, 10) <= to).map(({ kind, row }) => ({ kind, row })) : [];
  const counts = { total: items.length, ledger: 0, stream: 0, removed: 0, transfer: 0, pending: 0, missing: 0, extra: extras.length };
  items.forEach((item) => { counts[item.status] += 1; });
  return { items, extras, counts, range: { from, to }, complete: counts.missing === 0 };
}

// Bulk clean-up of Bank stream rows that wait for a yes/no. Both planners only decide which rows qualify; the caller shows the list
// and applies it after the household confirms. They never look at ledger rows except to recognise a duplicate of one.
//
// Transfers: a payment leaving one account and the matching credit arriving in another (opposite amounts, different accounts, within the
// duplicate window), both still waiting. Pairs are made greedily, nearest dates first, and a row is used once. A row whose other half is
// already in the ledger is left for a one-by-one look, because moving it would mean taking a ledger entry out.
// Never paired automatically: person-to-person payments and direct deposits (income, not a move between own accounts), and two card
// accounts (a card-to-card match is two unrelated purchases of the same amount). Those stay in Bank stream for a look.
const BULK_TRANSFER_EXCLUDED_PAYEE = /zelle|venmo|cash\s?app|paypal|direct\s?dep|payroll/i;

function planBulkTransfers(drafts, accounts) {
  const typeOf = (id) => ((accounts || []).find((account) => account.id === id) || {}).type;
  const open = (drafts || []).filter((draft) => draft.accountId && !draft.isPending && Number(draft.amount) !== 0 && !BULK_TRANSFER_EXCLUDED_PAYEE.test(String(draft.payee || "")));
  const used = new Set();
  const pairs = [];
  open.filter((draft) => Number(draft.amount) > 0).sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((out) => {
    let best = null;
    let bestGap = Infinity;
    open.forEach((other) => {
      if (used.has(other.id) || other.id === out.id || other.accountId === out.accountId || Number(other.amount) !== -Number(out.amount)) return;
      if (typeOf(out.accountId) === "credit_card" && typeOf(other.accountId) === "credit_card") return;
      const gap = absoluteDaysBetweenDateKeys(other.date, out.date);
      if (gap <= DUPLICATE_TRANSACTION_DATE_TOLERANCE_DAYS && gap < bestGap) { best = other; bestGap = gap; }
    });
    if (!best || used.has(out.id)) return;
    used.add(out.id);
    used.add(best.id);
    pairs.push({ out, in: best });
  });
  return pairs;
}

// Transfers where one half is still waiting and the other is already in the ledger (a payment entered by hand or accepted earlier, its
// match still in Bank stream). Moving the pair to Transfers takes the ledger entry out, so this is only offered with a list to confirm, and only
// where it is unambiguous: the waiting row has exactly one possible ledger partner and that ledger entry has exactly one possible waiting
// row. Rows already paired by planBulkTransfers (pass the remaining drafts), split rows, and the same excluded payees / card-to-card
// pairs are left out.
function planBulkLedgerTransfers(drafts, ledger, accounts) {
  const typeOf = (id) => ((accounts || []).find((account) => account.id === id) || {}).type;
  const open = (drafts || []).filter((draft) => draft.accountId && !draft.isPending && Number(draft.amount) !== 0 && !BULK_TRANSFER_EXCLUDED_PAYEE.test(String(draft.payee || "")));
  const rows = (ledger || []).filter((row) => row.accountId && Number(row.amount) !== 0 && !(row.splits && row.splits.length) && !BULK_TRANSFER_EXCLUDED_PAYEE.test(String(row.payee || "")));
  const candidates = (draft) => rows.filter((row) =>
    row.accountId !== draft.accountId && Number(row.amount) === -Number(draft.amount) &&
    !(typeOf(draft.accountId) === "credit_card" && typeOf(row.accountId) === "credit_card") &&
    absoluteDaysBetweenDateKeys(row.date, draft.date) <= DUPLICATE_TRANSACTION_DATE_TOLERANCE_DAYS);
  const draftsFor = (row) => open.filter((draft) => candidates(draft).includes(row));
  const pairs = [];
  open.forEach((draft) => {
    const options = candidates(draft);
    if (options.length !== 1 || draftsFor(options[0]).length !== 1) return;
    const row = options[0];
    pairs.push(Number(draft.amount) > 0 ? { out: draft, in: row, ledgerRow: row, draft } : { out: row, in: draft, ledgerRow: row, draft });
  });
  return pairs;
}

// Duplicates: a waiting row that is certainly the same transaction as one already recorded. Two linked-bank rows are the same only when
// they carry the same bank id; a row against a hand-entered ledger entry needs the same amount within the duplicate window and a payee
// that shares a word of four or more letters. Two waiting rows without bank ids are never judged against each other (two real $5 coffees).
function payeesShareAWord(a, b) {
  const words = (value) => new Set(String(value || "").toLowerCase().split(/[^a-z]+/).filter((word) => word.length >= 4));
  const left = words(a);
  return [...words(b)].some((word) => left.has(word));
}

function planBulkDuplicateSkips(drafts, ledger) {
  const seenIds = new Set((ledger || []).map((row) => row.externalId).filter(Boolean));
  const skips = [];
  (drafts || []).forEach((draft) => {
    if (draft.externalId && seenIds.has(draft.externalId)) { skips.push(draft); return; }
    if (draft.externalId) seenIds.add(draft.externalId);
    const sameAsLedger = (ledger || []).some((row) =>
      !(draft.externalId && row.externalId) &&
      bankAmountOf(row) === Number(draft.amount) &&
      absoluteDaysBetweenDateKeys(row.date, draft.date) <= DUPLICATE_TRANSACTION_DATE_TOLERANCE_DAYS &&
      payeesShareAWord(row.payee, draft.payee));
    if (sameAsLedger) skips.push(draft);
  });
  return skips;
}

// ---- Ask FamilyLoop (assistant) ----
// The household types a request ("my M1 account is closed and moved to Fidelity"); the AI only PLANS: it turns the request into a short list from a
// fixed set of actions that name real objects by id. Everything below is deterministic: the ids are checked against the household's own data, the
// confirmation text is written from the checked action (never taken from the AI), and nothing changes until the household confirms. The AI can
// never delete anything, touch ledger transactions, or run an action that is not in ASSISTANT_ACTIONS.
const ASSISTANT_ACTIONS = {
  close_account: ["accountId"],
  merge_holdings_group: ["fromGroupId", "intoGroupId"],
  rename_account: ["accountId", "name"],
  rename_holdings_group: ["groupId", "name"],
  set_payee_category: ["payee", "lineId"]
};

// The small, id-bearing picture of the household the AI plans against (no transactions, no balances beyond group totals).
function assistantContext(state) {
  const assets = (state.goals && state.goals.netWorth && state.goals.netWorth.assets) || [];
  return {
    accounts: (state.accounts || []).map((account) => ({ id: account.id, name: account.name, type: account.type, closed: Boolean(account.closedAt) })),
    groups: groupStockHoldings(assets).map((group) => ({ groupId: group.groupId, name: group.groupName, holdings: group.items.length })),
    lines: ((state.budget && state.budget.categories) || []).flatMap((category) => (category.lines || []).map((line) => ({ id: line.id, label: `${category.name} - ${line.name}` })))
  };
}

// What "spent this month" means when it is set against the budget: what went out on budget lines (a refund on a line nets against it), plus
// expenses not yet filed under a line. Rows with no line that are money in - a card payment received, a deposit, a transfer - are NOT spending, so
// they are reported separately and never subtract from it. (Adding up every amount in the month, credits included, understates spending by
// whatever came in.)
function monthSpendingSummary(transactions, categories, monthKey) {
  const lineIds = new Set((categories || []).flatMap((category) => (category.lines || []).map((line) => line.id)));
  let onLines = 0;
  let uncategorizedOut = 0;
  let moneyInNotCounted = 0;
  (transactions || []).forEach((transaction) => {
    if (dateKeyToMonthKey(transaction.date) !== monthKey) return;
    const parts = transaction.splits && transaction.splits.length ? transaction.splits : [{ lineId: transaction.lineId, amount: transaction.amount }];
    parts.forEach((part) => {
      const amount = Number(part.amount || 0);
      if (lineIds.has(part.lineId)) onLines += amount;
      else if (transaction.notSpending) return;
      else if (amount > 0) uncategorizedOut += amount;
      else moneyInNotCounted += -amount;
    });
  });
  return { onLines, uncategorizedOut, total: onLines + uncategorizedOut, moneyInNotCounted };
}

// The numbers the assistant may answer questions from ("summarize my wealth", "how much did I spend on food"): a compact plain-text read of the
// household's own tables - net worth, assets by type, investment accounts, other assets, liabilities, debts, account balances and this month's
// budget. Built on the device and sent with a question; the AI is told to answer from this text only, so it cannot quote a number that is not here.
function assistantFacts(state, todayKey, money) {
  const fmt = (value) => money(Number(value) || 0);
  const accounts = accountsWithBalances(state, todayKey);
  const assets = (state.goals && state.goals.netWorth && state.goals.netWorth.assets) || [];
  const liabilities = (state.goals && state.goals.netWorth && state.goals.netWorth.liabilities) || [];
  const debts = (state.goals && state.goals.debts) || [];
  const balanceOf = (field, id) => { const account = accounts.find((item) => item[field] === id); return account ? (field === "netWorthAssetId" ? account.cashBalance : account.balance) : null; };
  const valueOf = (asset) => { const linked = balanceOf("netWorthAssetId", asset.id); return linked === null ? assetValue(asset) : linked; };
  const liabilityOf = (liability) => { const linked = balanceOf("netWorthLiabilityId", liability.id); return linked === null ? Number(liability.value || 0) : linked; };
  const lines = [`Today is ${todayKey}. Money is in ${(state.household && state.household.currency) || "USD"}.`];
  const assetTotal = assets.reduce((sum, asset) => sum + valueOf(asset), 0);
  const liabilityTotal = liabilities.reduce((sum, liability) => sum + liabilityOf(liability), 0);
  lines.push(`NET WORTH: ${fmt(assetTotal - liabilityTotal)} (assets ${fmt(assetTotal)} minus liabilities ${fmt(liabilityTotal)})`);
  const byClass = new Map();
  assets.forEach((asset) => byClass.set(asset.assetClass || "other", (byClass.get(asset.assetClass || "other") || 0) + valueOf(asset)));
  if (byClass.size) lines.push(`ASSETS BY TYPE: ${[...byClass.entries()].sort((a, b) => b[1] - a[1]).map(([name, total]) => `${name} ${fmt(total)}`).join("; ")}`);
  const groups = groupStockHoldings(assets);
  if (groups.length) {
    lines.push("INVESTMENT ACCOUNTS (holdings groups):");
    groups.slice(0, 20).forEach((group) => lines.push(`- ${group.groupName}: ${group.items.length} holding${group.items.length === 1 ? "" : "s"}, ${fmt(group.items.reduce((sum, item) => sum + assetValue(item), 0))}${group.items.slice(0, 6).length ? ` (${group.items.slice(0, 6).map((item) => `${item.symbol || item.name} ${fmt(assetValue(item))}`).join(", ")}${group.items.length > 6 ? ", ..." : ""})` : ""}`));
  }
  const others = assets.filter((asset) => !isHoldingAssetClass(asset.assetClass));
  if (others.length) {
    lines.push("OTHER ASSETS:");
    others.slice(0, 25).forEach((asset) => lines.push(`- ${asset.name} (${asset.assetClass || "other"}): ${fmt(valueOf(asset))}`));
  }
  if (liabilities.length) {
    lines.push("LIABILITIES:");
    liabilities.slice(0, 20).forEach((liability) => lines.push(`- ${liability.name}: ${fmt(liabilityOf(liability))}`));
  }
  if (debts.length) {
    lines.push("DEBT PLANS:");
    debts.slice(0, 10).forEach((debt) => lines.push(`- ${debt.name}: balance ${fmt(debt.balance)}${debt.rate ? `, ${debt.rate}% interest` : ""}${debt.minimum ? `, minimum ${fmt(debt.minimum)}/month` : ""}`));
  }
  if (accounts.length) {
    lines.push("ACCOUNTS (balances now; a credit card shows what is owed):");
    accounts.slice(0, 30).forEach((account) => lines.push(`- ${account.name} (${account.type})${account.closedAt ? " [closed]" : ""}: ${fmt(account.balance)}`));
  }
  const month = (state.budget && state.budget.month) || todayKey.slice(0, 7);
  const categories = (state.budget && state.budget.categories) || [];
  const spentIn = (lineId) => spentByLineInMonth(state.transactions, lineId, month);
  const plannedTotal = categories.reduce((sum, category) => sum + (category.lines || []).reduce((inner, line) => inner + Number(line.planned || 0), 0), 0);
  const spending = monthSpendingSummary(state.transactions, categories, month);
  lines.push(`BUDGET ${month}: income ${fmt(state.budget && state.budget.income)}, planned ${fmt(plannedTotal)}, SPENT ${fmt(spending.total)} (${fmt(spending.onLines)} on budget lines + ${fmt(spending.uncategorizedOut)} of expenses with no category yet; ${fmt(spending.moneyInNotCounted)} of money-in rows such as card payments and deposits is not counted as spending)`);
  categories.slice(0, 25).forEach((category) => {
    const planned = (category.lines || []).reduce((sum, line) => sum + Number(line.planned || 0), 0);
    const spent = (category.lines || []).reduce((sum, line) => sum + spentIn(line.id), 0);
    if (planned || spent) lines.push(`- ${category.name}: planned ${fmt(planned)}, spent ${fmt(spent)}${spent > planned && planned ? " (OVER)" : ""}`);
  });
  const waiting = (state.transactionInboxDrafts || []).length;
  const uncategorized = (state.transactions || []).filter((row) => !row.lineId && !row.notSpending && !(row.splits || []).length).length;
  lines.push(`WAITING: ${waiting} bank row${waiting === 1 ? "" : "s"} in Bank stream; ${uncategorized} ledger transaction${uncategorized === 1 ? "" : "s"} without a category.`);
  return lines.join("\n").slice(0, 9000);
}

// Reads the model's reply: keeps only whole actions of a known type whose required fields are present and whose ids appear in the context.
function parseAssistantPlan(text, context) {
  let data;
  try { data = JSON.parse(String(text || "").replace(/^```(?:json)?\s*|\s*```$/g, "").trim()); } catch (_error) { return null; }
  if (!data || typeof data !== "object") return null;
  const ids = {
    accountId: new Set((context.accounts || []).map((item) => item.id)),
    groupId: new Set((context.groups || []).map((item) => item.groupId)),
    lineId: new Set((context.lines || []).map((item) => item.id))
  };
  const actions = [];
  (Array.isArray(data.actions) ? data.actions : []).slice(0, 8).forEach((raw) => {
    const required = ASSISTANT_ACTIONS[raw && raw.type];
    if (!required) return;
    const action = { type: raw.type };
    for (const field of required) {
      const value = String(raw[field] === undefined || raw[field] === null ? "" : raw[field]).trim().slice(0, 120);
      if (!value) return;
      const kind = field === "fromGroupId" || field === "intoGroupId" ? "groupId" : field;
      if (ids[kind] && !ids[kind].has(value)) return;
      action[field] = value;
    }
    if (raw.type === "close_account" && /^\d{4}-\d{2}-\d{2}$/.test(String(raw.closedAt || ""))) action.closedAt = raw.closedAt;
    actions.push(action);
  });
  return { say: String(data.say || "").trim().slice(0, 400), answer: String(data.answer || "").trim().slice(0, 2500), clarify: String(data.clarify || "").trim().slice(0, 300), actions };
}

// Why an action cannot run against the household's current data ("" when it can).
function assistantActionProblem(action, state, todayKey) {
  const assets = (state.goals && state.goals.netWorth && state.goals.netWorth.assets) || [];
  const groups = groupStockHoldings(assets);
  const account = (state.accounts || []).find((item) => item.id === action.accountId);
  const group = groups.find((item) => item.groupId === (action.groupId || action.fromGroupId));
  if (action.type === "close_account") {
    if (!account) return "That account no longer exists.";
    if (account.closedAt) return `${account.name} is already closed.`;
    return action.closedAt && action.closedAt > todayKey ? "A close date cannot be in the future." : "";
  }
  if (action.type === "merge_holdings_group") {
    if (!group) return "The group to move no longer exists.";
    if (!groups.some((item) => item.groupId === action.intoGroupId)) return "The group to move into no longer exists.";
    return action.fromGroupId === action.intoGroupId ? "Those are the same group." : "";
  }
  if (action.type === "rename_account") {
    if (!account) return "That account no longer exists.";
    const name = String(action.name || "").trim();
    return !name || name.length > 80 ? "Use a name of 1 to 80 characters." : (state.accounts || []).some((item) => item.id !== account.id && String(item.name).toLowerCase() === name.toLowerCase()) ? `Another account is already called ${name}.` : "";
  }
  if (action.type === "rename_holdings_group") {
    if (!group) return "That group no longer exists.";
    const name = String(action.name || "").trim();
    return !name || name.length > 80 ? "Use a name of 1 to 80 characters." : "";
  }
  if (action.type === "set_payee_category") {
    const lines = ((state.budget && state.budget.categories) || []).flatMap((category) => category.lines || []);
    return lines.some((line) => line.id === action.lineId) ? (String(action.payee || "").trim() ? "" : "No payee given.") : "That Subcategory no longer exists.";
  }
  return "That kind of change is not supported.";
}

// The confirmation sentence for an action, written from the household's own data. money(n) formats an amount.
function describeAssistantAction(action, state, money, todayKey) {
  const assets = (state.goals && state.goals.netWorth && state.goals.netWorth.assets) || [];
  const groups = groupStockHoldings(assets);
  const account = (state.accounts || []).find((item) => item.id === action.accountId);
  const groupName = (id) => (groups.find((item) => item.groupId === id) || {}).groupName || "that group";
  if (action.type === "close_account") {
    const closedAt = action.closedAt || todayKey;
    const later = (state.transactions || []).filter((row) => row.accountId === account.id && row.date > closedAt).length;
    return `Mark "${account.name}" closed as of ${closedAt}. Its history stays; nothing new can be dated after that day.${later ? ` ${later} existing transaction${later === 1 ? " is" : "s are"} dated after it and stay${later === 1 ? "s" : ""} as they are.` : ""}`;
  }
  if (action.type === "merge_holdings_group") {
    const from = groups.find((item) => item.groupId === action.fromGroupId);
    const total = from.items.reduce((sum, item) => sum + Number(assetValue(item) || 0), 0);
    return `Move all ${from.items.length} holding${from.items.length === 1 ? "" : "s"} (about ${money(total)}) from "${from.groupName}" into "${groupName(action.intoGroupId)}". "${from.groupName}" disappears as a separate group; your net worth stays the same.`;
  }
  if (action.type === "rename_account") return `Rename the account "${account.name}" to "${String(action.name).trim()}".`;
  if (action.type === "rename_holdings_group") return `Rename the holdings group "${groupName(action.groupId)}" to "${String(action.name).trim()}".`;
  const line = ((state.budget && state.budget.categories) || []).flatMap((category) => (category.lines || []).map((item) => ({ ...item, category: category.name }))).find((item) => item.id === action.lineId);
  return `From now on, file "${String(action.payee).trim()}" under ${line ? `${line.category} - ${line.name}` : "that Subcategory"} (new imports and the overnight sync; earlier transactions stay as they are).`;
}

// Applies checked actions. Returns { patch, undo, applied, skipped }: patch holds the household-state keys that change (the caller assigns them),
// undo holds those same keys as they were, applied/skipped list what happened. Nothing in the household state is mutated here.
function applyAssistantActions(state, actions, todayKey) {
  const draft = { accounts: state.accounts, goals: state.goals, transactionCategorizationRules: state.transactionCategorizationRules, transactionCategorizationRuleLabels: state.transactionCategorizationRuleLabels };
  const undo = {};
  const keep = (...keys) => keys.forEach((key) => { if (!(key in undo)) undo[key] = draft[key]; });
  const applied = [];
  const skipped = [];
  actions.forEach((action) => {
    const problem = assistantActionProblem(action, { ...state, ...draft }, todayKey);
    if (problem) { skipped.push({ action, reason: problem }); return; }
    if (action.type === "close_account") {
      keep("accounts");
      draft.accounts = draft.accounts.map((account) => (account.id === action.accountId ? { ...account, closedAt: action.closedAt || todayKey } : account));
    } else if (action.type === "rename_account") {
      keep("accounts");
      draft.accounts = draft.accounts.map((account) => (account.id === action.accountId ? { ...account, name: String(action.name).trim() } : account));
    } else if (action.type === "merge_holdings_group" || action.type === "rename_holdings_group") {
      keep("goals");
      const assets = draft.goals.netWorth.assets;
      const groups = groupStockHoldings(assets);
      const target = action.type === "merge_holdings_group" ? groups.find((item) => item.groupId === action.intoGroupId) : null;
      const ids = new Set((groups.find((item) => item.groupId === (action.fromGroupId || action.groupId)) || { items: [] }).items.map((item) => item.id));
      const patchAsset = (asset) => (action.type === "merge_holdings_group"
        ? { ...asset, groupId: target.groupId, groupName: target.groupName }
        : { ...asset, groupName: String(action.name).trim() });
      draft.goals = { ...draft.goals, netWorth: { ...draft.goals.netWorth, assets: assets.map((asset) => (ids.has(asset.id) ? patchAsset(asset) : asset)) } };
    } else if (action.type === "set_payee_category") {
      keep("transactionCategorizationRules", "transactionCategorizationRuleLabels");
      const temp = { transactionCategorizationRules: { ...(draft.transactionCategorizationRules || {}) }, transactionCategorizationRuleLabels: { ...(draft.transactionCategorizationRuleLabels || {}) } };
      setCategorizationRule(temp, action.payee, action.lineId);
      draft.transactionCategorizationRules = temp.transactionCategorizationRules;
      draft.transactionCategorizationRuleLabels = temp.transactionCategorizationRuleLabels;
    }
    applied.push(action);
  });
  const patch = {};
  Object.keys(undo).forEach((key) => { patch[key] = draft[key]; });
  return { patch, undo, applied, skipped };
}

// A refund/return often lands in a separate statement import weeks after the
// original purchase, so this checks against every real ledger transaction
// by default (not just the current import batch) - the same orderNumber
// persisted on the original purchase is how the two get reconnected across
// sessions. Callers with a pending Bank Stream (transactions not yet
// accepted into the ledger) should pass a wider pool - otherwise an order
// and its return both still sitting in the inbox (e.g. a same-statement
// purchase+return, or a return imported before its purchase was accepted)
// never show as matched even though both are already sitting right there.
// Recomputed live (never cached on the draft) for the same reason
// possibleDuplicate is: a match that appears after the fact - because the
// original purchase was accepted into the ledger later - must not stay
// stuck showing "no match" forever.
function orderRefundMatch(candidate, pool) {
  if (!candidate.orderNumber || Number(candidate.amount) >= 0) return null;
  return (pool || []).find((transaction) => transaction.orderNumber === candidate.orderNumber && Number(transaction.amount) > 0) || null;
}

function normalizeForPayeeMatch(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// A statement's refund line rarely reads identically to its purchase line -
// "TARGET.COM" vs "TARGET STORE 1147", "AMZN MKTP US" vs "AMAZON.COM" - so
// plain containment (either side being a full substring of the other, the
// way matchAccountByFilename compares a filename to an account name) misses
// most real pairs: neither string contains the other, they just share a
// merchant-name prefix. Containment is checked first since it costs nothing
// extra and does catch cases like an orderNumber-suffixed purchase line
// ("AMAZON.COM*A1B2C3") containing the shorter refund line ("AMAZON.COM")
// outright; the prefix check is what actually carries "TARGET"-style pairs.
const PAYEE_FUZZY_MATCH_PREFIX_LENGTH = 4;

function payeesFuzzyMatch(payeeA, payeeB) {
  const a = normalizeForPayeeMatch(payeeA);
  const b = normalizeForPayeeMatch(payeeB);
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  if (a.length < PAYEE_FUZZY_MATCH_PREFIX_LENGTH || b.length < PAYEE_FUZZY_MATCH_PREFIX_LENGTH) return false;
  return a.slice(0, PAYEE_FUZZY_MATCH_PREFIX_LENGTH) === b.slice(0, PAYEE_FUZZY_MATCH_PREFIX_LENGTH);
}

// Most returns never carry an orderNumber at all (a walk-in store return, or
// a statement that just doesn't itemize one) - orderRefundMatch alone leaves
// these permanently unmatched. This is the fallback for exactly that case:
// a fuzzy payee match (see payeesFuzzyMatch) and the exact opposite amount.
// A return can never precede its own purchase, so the window only looks
// backward in time from the refund's date, bounded by
// REFUND_FUZZY_MATCH_DATE_WINDOW_DAYS - wide enough to cover a slow
// return/price-adjustment, not so wide that two unrelated same-payee,
// same-amount charges months apart falsely pair up.
const REFUND_FUZZY_MATCH_DATE_WINDOW_DAYS = 180;

function refundFuzzyMatch(candidate, pool) {
  const candidateAmount = Number(candidate.amount);
  if (candidateAmount >= 0) return null;
  if (!normalizeForPayeeMatch(candidate.payee)) return null;
  return (pool || []).find((transaction) =>
    bankAmountOf(transaction) === -candidateAmount &&
    transaction.date <= candidate.date &&
    absoluteDaysBetweenDateKeys(transaction.date, candidate.date) <= REFUND_FUZZY_MATCH_DATE_WINDOW_DAYS &&
    sameOrUnknownAccount(candidate, transaction) &&
    payeesFuzzyMatch(candidate.payee, transaction.payee)
  ) || null;
}

// A return lands on the card or account that made the purchase, so a fuzzy payee+amount guess only counts when the two rows are on the
// same account (or one of them doesn't say which account yet). An exact order number is strong enough to pair across accounts.
function sameOrUnknownAccount(a, b) {
  return !a?.accountId || !b?.accountId || a.accountId === b.accountId;
}

// The one entry point callers should use: an orderNumber match is the
// stronger, more specific signal (two unrelated purchases could coincidentally
// share a payee/amount, but not a real order id), so it's tried first. The
// fuzzy fallback also runs whenever the order match comes up empty - not just
// when the candidate has no orderNumber at all - since a refund/purchase pair
// doesn't always carry the same order id on both lines (one side truncated
// by the statement, or simply not itemized on one of the two), so requiring
// an exact id match on both ends left real same-payee/opposite-amount pairs
// unmatched even though the fuzzy fallback would have caught them.
function refundMatch(candidate, pool) {
  return orderRefundMatch(candidate, pool) || refundFuzzyMatch(candidate, pool);
}

// Files a return under the category (and account) of the purchase it reverses, so it nets against that line rather than getting a
// fresh guess. Only a row with a purchase match and no category of its own is touched; returns whether it changed anything.
function adoptRefundMatch(draft, match) {
  if (!draft || !match?.lineId || Number(draft.amount) >= 0) return false;
  let changed = false;
  if (!draft.lineId || draft.lineSource === "ai-low") { draft.lineId = match.lineId; draft.lineSource = "refund"; changed = true; }
  if (!draft.accountId && match.accountId) { draft.accountId = match.accountId; draft.accountHistoryMatch = false; changed = true; }
  return changed;
}

function refundMemo(match) {
  return `Refund of the ${Number(match.amount).toFixed(2)} purchase on ${match.date}`;
}

// Learns from the household's own categorization history rather than
// requiring a fresh pick every time: an exact-normalized-payee match against
// already-categorized transactions. The single most *recently* categorized
// transaction for a payee wins outright - not whichever line has the most
// historical hits - so a household that changed how it categorizes a payee
// (moved "Netflix" from Entertainment to a new Subscriptions line) gets the
// newer choice immediately, rather than staying stuck suggesting the old
// line until it eventually outnumbers the new one. Only already-categorized
// transactions (a real lineId) count as history - an unassigned or
// still-pending row teaches this nothing.
//
// Deliberately exact-match only, no fuzzy fallback: payeesFuzzyMatch's
// same-first-4-characters rule (built for refund pairing, where it's always
// corroborated by an exact opposite amount within a date window - two
// independent signals, not one) is unsafe here on payee text alone. Real
// statements are full of generic shared prefixes across completely
// unrelated transactions - "Zelle payment to X" and "Zelle payment from Y"
// both normalize to the same "zell..." prefix regardless of who's on the
// other end. A confirmed real-world failure: fuzzy matching on prefix alone
// collapsed dozens of unrelated Zelle transfers onto whichever one of them
// happened to be categorized last, mis-suggesting the same wrong
// subcategory across an entire statement import.
function suggestSubcategoryFromHistory(payee, transactions) {
  const targetKey = normalizeForPayeeMatch(payee);
  if (!targetKey) return null;
  let best = null;
  (transactions || []).forEach((transaction) => {
    if (!transaction.lineId) return;
    if (normalizeForPayeeMatch(transaction.payee) !== targetKey) return;
    const date = String(transaction.date || "");
    if (!best || date > best.date) best = { lineId: transaction.lineId, date };
  });
  if (best) return best.lineId;
  // Nothing under this exact payee: the same merchant written differently (a different store or reference number) counts.
  const looseKey = payeeLearnKey(payee);
  if (!looseKey) return null;
  (transactions || []).forEach((transaction) => {
    if (!transaction.lineId || payeeLearnKey(transaction.payee) !== looseKey) return;
    const date = String(transaction.date || "");
    if (!best || date > best.date) best = { lineId: transaction.lineId, date };
  });
  return best ? best.lineId : null;
}

// ---- Learning from category changes ----
// When the household moves a transaction to another Subcategory, that choice becomes a rule for the payee ("always categorize this way"):
// rules already win over the history guess, and the overnight sync uses them too. A rule is stored under the payee's exact key and, when it
// is a merchant written with varying store numbers or reference codes, also under a looser key (payeeLearnKey) so the next
// "AMAZON MKTPL*XYZ" finds the rule made from "AMAZON MKTPL*ABC". Person-to-person payments and transfers only ever match exactly.
const LEARN_EXACT_ONLY_PAYEE = /zelle|venmo|cash\s?app|paypal|transfer|withdrawal|deposit|payroll|check\s?#|\bpayment\b|\batm\b/i;
const LEARN_PROCESSOR_PREFIX = /^(sq|tst|sp|pp|paypal|pos|ach|dbt|debit|purchase)\s*[*:\-]\s*/i;

function payeeLearnKey(payee) {
  const raw = String(payee || "");
  if (!raw.trim() || LEARN_EXACT_ONLY_PAYEE.test(raw)) return "";
  const text = raw.toLowerCase().replace(LEARN_PROCESSOR_PREFIX, "").split(/[*#]/)[0];
  const words = text.split(/[^a-z.]+/).filter((word) => word.replace(/[^a-z]/g, "").length >= 2);
  if (!words.length) return "";
  const picked = words[0].includes(".") ? [words[0]] : words.slice(0, 2);
  const key = picked.join("").replace(/[^a-z]/g, "");
  return key.length >= 4 ? key : "";
}

// The rule for a payee, or "": under its exact key first, then its looser key.
function lookupCategorizationRule(rules, payee) {
  if (!rules) return "";
  const exact = normalizeForPayeeMatch(payee);
  if (exact && rules[exact]) return rules[exact];
  const loose = payeeLearnKey(payee);
  return (loose && rules[loose]) || "";
}

// Sets (lineId) or clears ("") the rule for a payee under both keys, and remembers how the payee was written so a rules list can show it.
// Mutates and returns state.
function setCategorizationRule(state, payee, lineId) {
  const keys = [...new Set([normalizeForPayeeMatch(payee), payeeLearnKey(payee)].filter(Boolean))];
  if (!keys.length) return state;
  state.transactionCategorizationRules ||= {};
  state.transactionCategorizationRuleLabels ||= {};
  // Rules made earlier from other writings of the same merchant (their exact keys) would win over this one, so they are retired first.
  const loose = payeeLearnKey(payee);
  if (loose) {
    Object.keys(state.transactionCategorizationRuleLabels).forEach((key) => {
      if (payeeLearnKey(state.transactionCategorizationRuleLabels[key]) === loose) { delete state.transactionCategorizationRules[key]; delete state.transactionCategorizationRuleLabels[key]; }
    });
  }
  keys.forEach((key) => {
    if (lineId) { state.transactionCategorizationRules[key] = lineId; state.transactionCategorizationRuleLabels[key] = String(payee).trim().slice(0, 80); }
    else { delete state.transactionCategorizationRules[key]; delete state.transactionCategorizationRuleLabels[key]; }
  });
  return state;
}

// Earlier ledger transactions of the same payee (exact or loose match) filed under a different Subcategory than the one just chosen:
// the ones to offer to move. Returns indexes into `transactions`; the changed row itself is never included.
function planCategoryRelearn(transactions, changedIndex, lineId) {
  const changed = (transactions || [])[changedIndex];
  if (!changed || !lineId) return [];
  const exact = normalizeForPayeeMatch(changed.payee);
  const loose = payeeLearnKey(changed.payee);
  const matches = [];
  (transactions || []).forEach((transaction, index) => {
    if (index === changedIndex || transaction.lineId === lineId) return;
    if ((exact && normalizeForPayeeMatch(transaction.payee) === exact) || (loose && payeeLearnKey(transaction.payee) === loose)) matches.push(index);
  });
  return matches;
}

// A real, computed confidence for suggestSubcategoryFromHistory's pick: what
// fraction of this payee's past categorized transactions actually used the
// same lineId as the most-recent one it's about to suggest. Never a
// fabricated score - a payee categorized the same way every time reads
// 100%, one that's been split across two different subcategories reads
// something lower.
function payeeCategorizationConfidence(payee, transactions) {
  const lineId = suggestSubcategoryFromHistory(payee, transactions);
  if (!lineId) return null;
  const targetKey = normalizeForPayeeMatch(payee);
  let total = 0;
  let matching = 0;
  (transactions || []).forEach((transaction) => {
    if (!transaction.lineId) return;
    if (normalizeForPayeeMatch(transaction.payee) !== targetKey) return;
    total += 1;
    if (transaction.lineId === lineId) matching += 1;
  });
  if (!total) return null;
  return { lineId, confidence: Math.round((matching / total) * 100), sampleSize: total };
}

// Mirrors suggestSubcategoryFromHistory exactly, but for which Wealth
// account a payee's transactions have actually been linked to - same
// exact-payee-match-only rule, same reasoning: a shared generic prefix
// ("Zelle payment to X" vs "Zelle payment from Y") must never
// cross-contaminate an unrelated transaction's real account, and there's no
// amount+date corroboration here the way refundMatch has to make a fuzzy
// guess safe. The single most recently used account for an exact payee
// match wins outright, so a household that moved a payee to a different
// account gets the newer choice immediately.
function suggestAccountFromHistory(payee, transactions) {
  const targetKey = normalizeForPayeeMatch(payee);
  if (!targetKey) return null;
  let best = null;
  (transactions || []).forEach((transaction) => {
    if (!transaction.accountId) return;
    if (normalizeForPayeeMatch(transaction.payee) !== targetKey) return;
    const date = String(transaction.date || "");
    if (!best || date > best.date) best = { accountId: transaction.accountId, date };
  });
  return best ? best.accountId : null;
}

const STATEMENT_DATE_HEADER = /(?:Statement Date|Opening\/Closing Date)[:\s]+(\d{1,2})\/(\d{1,2})\/(\d{2,4})/i;
// No whitespace is guaranteed between the description and the amount - real
// PDF text extraction often runs them together (e.g. "...Amzn.com/bill WA-74.40"
// or "...Amzn.com/bill WA26.28") - so the amount is captured as whatever
// trailing signed-decimal token reaches the end of the line, and the
// description is trimmed afterward to drop any run-together whitespace.
const STATEMENT_TRANSACTION_LINE = /^(\d{2})\/(\d{2})\s+(.+?)(-?[\d,]+\.\d{2})$/;
const STATEMENT_ORDER_NUMBER_LINE = /Order Number\s+([\w-]+)/i;
// A credit-card statement's own payoff ("AUTOMATIC PAYMENT - THANK YOU", "ONLINE
// PAYMENT, THANK YOU") is money moving from a bank account to pay down the
// card, not a purchase or a refund of one - it belongs in a transfer between
// accounts (if the household tracks that), never as a spend/refund line item.
const STATEMENT_PAYMENT_DESCRIPTION = /payment.*thank you|automatic payment|online payment|electronic payment|internet payment|autopay|auto-pmt/i;

function statementReferenceYear(text) {
  const match = String(text || "").match(STATEMENT_DATE_HEADER);
  if (!match) return new Date().getFullYear();
  const year = match[3];
  return year.length === 2 ? Number(`20${year}`) : Number(year);
}

function statementReferenceMonth(text) {
  const match = String(text || "").match(STATEMENT_DATE_HEADER);
  return match ? Number(match[1]) : new Date().getMonth() + 1;
}

// A statement dated e.g. January can list a December transaction (prior
// year) or, less commonly, a very early-in-cycle statement can list a
// transaction that already rolled into the next year - handles both
// directions of the wraparound rather than assuming the statement's own year.
function statementTransactionYear(month, referenceYear, referenceMonth) {
  if (month - referenceMonth > 6) return referenceYear - 1;
  if (referenceMonth - month > 6) return referenceYear + 1;
  return referenceYear;
}

// Extracts transactions from a credit-card statement's plain text (already
// run through PDF-to-text extraction upstream). Unlike a checking-account
// CSV (parseBankCsvTransactions), a credit card's sign convention is
// inverted: a purchase increases what's owed (kept positive, same as this
// app's normal spend amount), while a refund reduces it (kept negative) -
// spentByLine() and accountBalance() both sum transaction.amount directly,
// so a negative refund nets against its original purchase automatically,
// with no special cancellation logic needed. Every "Order Number" line
// immediately following a transaction row is captured as that row's
// orderNumber, so a refund landing in a LATER, separately-imported statement
// can still be matched back to its original purchase by order number alone
// (the caller is expected to cross-reference orderNumber against previously
// imported/accepted transactions - this function only extracts rows).
function parseCreditCardStatementText(text) {
  const source = String(text || "");
  const referenceYear = statementReferenceYear(source);
  const referenceMonth = statementReferenceMonth(source);
  const lines = source.split("\n").map((line) => line.trim());
  const results = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(STATEMENT_TRANSACTION_LINE);
    if (!match) continue;
    const [, month, day, description, amountText] = match;
    const payee = description.trim();
    if (!payee) continue;
    const amount = Number(amountText.replace(/,/g, ""));
    if (!Number.isFinite(amount) || amount === 0) continue;
    const year = statementTransactionYear(Number(month), referenceYear, referenceMonth);
    const date = `${year}-${month}-${day}`;
    let orderNumber = "";
    const nextLine = lines[i + 1];
    const orderMatch = nextLine && nextLine.match(STATEMENT_ORDER_NUMBER_LINE);
    if (orderMatch) {
      orderNumber = orderMatch[1];
      i += 1;
    }
    // A payoff/autopay row (money moving from a bank account to pay this
    // card down, not a purchase or refund) used to be dropped here entirely
    // - kept now, flagged, so it lands in Bank Stream where Move to
    // Transfers is the correct next step instead of the row vanishing with
    // no way to see or reconcile it.
    const flags = STATEMENT_PAYMENT_DESCRIPTION.test(payee) ? { isPayment: true } : {};
    results.push({ date, payee, amount, orderNumber, ...flags });
  }
  return results;
}

// A checking/deposit account's "Account Activity" print export (e.g. Bank of
// America's Online Banking > Deposit > Print Transaction Details) is a
// completely different shape from a credit-card monthly statement: a Posting
// date/Description/Type/Amount/Available balance table printed straight from
// a web page, so every page repeats the column header plus a footer/URL/
// page-number line, and a not-yet-posted item shows the literal word
// "Processing" instead of a date. PDF text extraction also wraps a long
// description onto its own line before the Type/Amount columns reach it
// (rejoined below with a single space), but real-world extraction (verified
// against pdf-parse's actual output, not just how a PDF viewer renders it)
// glues adjacent table cells with NO whitespace at all when they land on the
// same source line - "ProcessingPAYMENT TO ACCT #1657Debit-$59.99$2,107.53"
// - so every cell boundary below is \s* (zero-or-more), never \s+, and
// records are recovered by scanning the whole (noise-stripped, rejoined)
// text for "date-or-Processing ... Type Amount Balance" rather than
// assuming one record per source line or any guaranteed separator.
const CHECKING_ACTIVITY_HEADER = /Posting date\s*Description\s*Type\s*Amount\s*Available balance/i;
const CHECKING_ACTIVITY_NOISE_LINE = /^(Posting date\s*Description\s*Type\s*Amount\s*Available balance|Statement as of \d{1,2}\/\d{1,2}\/\d{4}|Balance Summary:.*|View:\s*today:.*|Transactions|BANK OF AMERICA|https?:\/\/\S+.*|.*Bank of America \| Online Banking.*|.*:\s*Account Activity)$/i;
// Multi-word type values are listed first so the alternation can't stop
// early on a shared prefix with a later, shorter alternative.
const CHECKING_ACTIVITY_TYPES = ["Bill Pay", "Other Payment", "Virtual Card", "Bank Charge", "Debit", "Credit", "Transfer", "Deposit", "Withdrawal"];
const CHECKING_ACTIVITY_RECORD = new RegExp(
  `(Processing|\\d{2}\\/\\d{2}\\/\\d{4})\\s*([\\s\\S]+?)\\s*(${CHECKING_ACTIVITY_TYPES.join("|")})\\s*(-?\\$[\\d,]+\\.\\d{2})\\s*\\$[\\d,]+\\.\\d{2}`,
  "g"
);

function usSlashDateToDateKey(value) {
  const match = String(value || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return "";
  const [, month, day, year] = match;
  return `${year}-${month}-${day}`;
}

// A "Processing" row hasn't posted yet, so it carries no real date at all -
// rather than dropping it (invisible until the household happens to
// re-upload once it posts, an easy transaction to simply lose track of) it's
// imported now dated today and flagged isPending, so Bank Stream can badge
// it and the household can correct the date once the bank assigns one.
function parseCheckingAccountActivityText(text, todayDateKey) {
  const today = todayDateKey || new Date().toISOString().slice(0, 10);
  const source = String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !CHECKING_ACTIVITY_NOISE_LINE.test(line))
    .join(" ");
  const results = [];
  CHECKING_ACTIVITY_RECORD.lastIndex = 0;
  let match;
  while ((match = CHECKING_ACTIVITY_RECORD.exec(source))) {
    const [, postingToken, descriptionRaw, , amountText] = match;
    const payee = descriptionRaw.replace(/\s+/g, " ").trim();
    if (!payee) continue;
    const rawAmount = Number(amountText.replace(/[$,]/g, ""));
    if (!Number.isFinite(rawAmount) || rawAmount === 0) continue;
    const isPending = postingToken === "Processing";
    const date = isPending ? today : usSlashDateToDateKey(postingToken);
    if (!date) continue;
    // This app's own sign convention is spend-positive/income-negative (the
    // opposite of the printed table, which is money-out-negative) - the same
    // flip parseBankCsvTransactions above makes for a checking CSV export.
    const amount = -rawAmount;
    const flags = {
      ...(rawAmount > 0 ? { isDeposit: true } : {}),
      ...(STATEMENT_PAYMENT_DESCRIPTION.test(payee) ? { isPayment: true } : {}),
      ...(isPending ? { isPending: true } : {})
    };
    results.push(Object.keys(flags).length ? { date, payee, amount, ...flags } : { date, payee, amount });
  }
  return results;
}

// Auto-detects which statement shape a PDF's extracted text is (a checking/
// deposit account's "Account Activity" print export vs. a credit-card
// monthly statement) from the column-header signature alone, so the same
// upload button/endpoint handles either without the household having to know
// or pick a statement type up front.
function parseBankStatementPdfText(text) {
  return CHECKING_ACTIVITY_HEADER.test(String(text || ""))
    ? parseCheckingAccountActivityText(text)
    : parseCreditCardStatementText(text);
}

function normalizeTag(tag) {
  return String(tag || "").trim().toLowerCase();
}

// Groups every transaction that has at least one tag by that tag, across all
// months and categories - the whole point of a tag like "Florida trip" is to
// cut across the normal category/subcategory split. Matching is case/whitespace
// insensitive ("Florida Trip" and "florida trip" are the same group) so a typo
// on a later entry doesn't silently split one trip into two groups; the first
// casing seen is kept as the display label. A transaction with multiple tags
// counts toward each of its groups.
function groupTransactionsByTag(transactions) {
  const groups = new Map();
  (transactions || []).forEach((transaction) => {
    (transaction.tags || []).forEach((rawTag) => {
      const key = normalizeTag(rawTag);
      if (!key) return;
      if (!groups.has(key)) groups.set(key, { key, label: String(rawTag).trim(), total: 0, transactions: [] });
      const group = groups.get(key);
      group.total += Number(transaction.amount || 0);
      group.transactions.push(transaction);
    });
  });
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}

const recurringBudgetFrequencyMonths = {
  monthly: 1,
  quarterly: 3,
  yearly: 12
};

function compareMonthKeys(left, right) {
  return String(left || "").localeCompare(String(right || ""));
}

function dateKeyToMonthKey(value) {
  return String(value || "").slice(0, 7);
}

// Every calendar month key (YYYY-MM) touched by [startDateKey, endDateKey],
// inclusive - the one function a "month", "date range", and "whole year"
// report scope can all funnel through: a single month is just the
// one-element case, and a year is startDateKey/endDateKey set to Jan 1/Dec 31.
function monthKeysInRange(startDateKey, endDateKey) {
  const startMonth = dateKeyToMonthKey(startDateKey);
  const endMonth = dateKeyToMonthKey(endDateKey);
  if (!startMonth || !endMonth || compareMonthKeys(startMonth, endMonth) > 0) return [];
  const keys = [];
  let [year, month] = startMonth.split("-").map(Number);
  let cursor = `${year}-${String(month).padStart(2, "0")}`;
  while (compareMonthKeys(cursor, endMonth) <= 0) {
    keys.push(cursor);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
    cursor = `${year}-${String(month).padStart(2, "0")}`;
  }
  return keys;
}

// Same accounting spentByLine has always done (sum transactions on a line,
// no sign/abs assumptions so a refund still nets correctly), just for an
// arbitrary month instead of always the currently-viewed one - lets a report
// compute actual spend for any past month without touching app state.
//
// A split transaction (transaction.splits: [{lineId, amount}]) has no single
// lineId of its own - each split's own amount counts toward its own line
// instead of the whole transaction counting toward one line, so splitting a
// $120 grocery run into $80 Food + $40 Household correctly credits each
// category its own share rather than double-counting or picking one line
// arbitrarily.
function spentByLineInMonth(transactions, lineId, monthKey) {
  return (transactions || [])
    .filter((transaction) => dateKeyToMonthKey(transaction.date) === monthKey)
    .reduce((sum, transaction) => {
      if (transaction.splits?.length) {
        return sum + transaction.splits.filter((split) => split.lineId === lineId).reduce((splitSum, split) => splitSum + Number(split.amount || 0), 0);
      }
      return transaction.lineId === lineId ? sum + Number(transaction.amount || 0) : sum;
    }, 0);
}

function addMonthsClamped(date, months) {
  const lastDay = new Date(date.getFullYear(), date.getMonth() + months + 1, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + months, Math.min(date.getDate(), lastDay));
}

function monthsUntilDueInclusive(selectedMonth, dueDateKey) {
  if (!selectedMonth || !dueDateKey) return 1;
  const [selectedYear, selectedMonthNumber] = selectedMonth.split("-").map(Number);
  const [dueYear, dueMonthNumber] = dueDateKey.slice(0, 7).split("-").map(Number);
  if (!selectedYear || !selectedMonthNumber || !dueYear || !dueMonthNumber) return 1;
  return Math.max(1, (dueYear - selectedYear) * 12 + (dueMonthNumber - selectedMonthNumber) + 1);
}

function nextRecurringBudgetDueDate(bill, selectedMonth) {
  if (!bill?.dueDate || !selectedMonth) return "";
  const interval = recurringBudgetFrequencyMonths[bill.frequency] || 12;
  const anchor = parseDateKey(bill.dueDate);
  let cursor = anchor;
  while (compareMonthKeys(dateKeyToMonthKey(formatDateKeyFromDate(cursor)), selectedMonth) < 0) {
    cursor = addMonthsClamped(cursor, interval);
  }
  // A stored due date can also sit more than one interval ahead of the
  // selected month (e.g. someone picked the wrong year) - pull it back to
  // the nearest occurrence on or after selectedMonth instead of leaving it
  // wherever the anchor happened to land, so "months to save" reflects the
  // bill that's actually coming up next rather than some future repeat.
  let earlier = addMonthsClamped(cursor, -interval);
  while (compareMonthKeys(dateKeyToMonthKey(formatDateKeyFromDate(earlier)), selectedMonth) >= 0) {
    cursor = earlier;
    earlier = addMonthsClamped(cursor, -interval);
  }
  return formatDateKeyFromDate(cursor);
}

function recurringBudgetSetAside(bill, selectedMonth) {
  const amountDue = Math.max(0, Number(bill?.amount || 0));
  const frequency = recurringBudgetFrequencyMonths[bill?.frequency] ? bill.frequency : "yearly";
  const nextDueDate = nextRecurringBudgetDueDate({ ...bill, frequency }, selectedMonth);
  const monthsRemaining = monthsUntilDueInclusive(selectedMonth, nextDueDate);
  return {
    amountDue,
    frequency,
    nextDueDate,
    monthsRemaining,
    monthlyAmount: Number((amountDue / Math.max(monthsRemaining, 1)).toFixed(2))
  };
}

// Balances are always computed from an account's opening balance plus every
// movement that references it, never stored as a separately-mutable number,
// so a linked pair (e.g. Checking + Credit Card) can never drift apart.
// referenceDateKey bounds every movement type (transactions, transfers, and
// paycheck occurrences), not just deposits, so this can also answer "what was
// this account worth as of a past date" for a historical trend, not only
// "what is it worth right now" (its only caller until the Reports net worth
// trend needed a real past-date query).
// Money taken out of a payslip before it reaches the bank (a 401(k), an ESPP) and paid into another account. A paycheck lists them as
// contributions: { id, accountId, amount, since }. Each pay date on or after "since" adds the amount to that account; the paycheck's own
// amount stays what lands in the bank. A skipped pay date (a deleted occurrence) adds nothing.
function paycheckContributionsInto(accountId, paychecks, paycheckOccurrences, referenceDateKey) {
  let total = 0;
  (paychecks || []).forEach((paycheck) => {
    (paycheck.contributions || []).forEach((contribution) => {
      if (contribution.accountId !== accountId) return;
      const since = contribution.since || "";
      const amount = Number(contribution.amount || 0);
      if (!(amount > 0)) return;
      if (["once", "bonus"].includes(paycheck.recurrence || "once")) {
        if (paycheck.date && paycheck.date <= referenceDateKey && (!since || paycheck.date >= since)) total += amount;
        return;
      }
      (paycheckOccurrences || []).forEach((occurrence) => {
        if (occurrence.seriesId === paycheck.id && occurrence.date <= referenceDateKey && (!since || occurrence.date >= since)) total += amount;
      });
    });
  });
  return total;
}

// The account's own money: opening balance plus its ledger, deposits and transfers. For a plain account this is the whole balance; for one that
// holds investments (account.holdingsGroupId) it is only the uninvested cash.
function accountCashBalance(accountId, { accounts, transactions, paychecks, paycheckOccurrences, transfers, ious }, referenceDateKey) {
  const account = (accounts || []).find((item) => item.id === accountId);
  if (!account) return 0;
  const isLiability = account.type === "credit_card";

  const purchases = (transactions || [])
    .filter((transaction) => transaction.accountId === accountId && transaction.date <= referenceDateKey)
    .reduce((sum, transaction) => sum + bankAmountOf(transaction), 0);
  // Recurring paychecks deposit through materialized occurrence rows (one per
  // actual payday, individually editable/deletable), not recurrence math -
  // only genuinely one-time/bonus paychecks still use paycheckOccurrencesSince.
  const oneTimeDeposits = (paychecks || [])
    .filter((paycheck) => paycheck.depositAccountId === accountId && ["once", "bonus"].includes(paycheck.recurrence || "once"))
    .reduce((sum, paycheck) => sum + Number(paycheck.amount || 0) * paycheckOccurrencesSince(paycheck, referenceDateKey), 0);
  const recurringDeposits = (paycheckOccurrences || [])
    .filter((occurrence) => occurrence.depositAccountId === accountId && occurrence.date <= referenceDateKey)
    .reduce((sum, occurrence) => sum + Number(occurrence.amount || 0), 0);
  const deposits = oneTimeDeposits + recurringDeposits + paycheckContributionsInto(accountId, paychecks, paycheckOccurrences, referenceDateKey);
  const transfersOut = (transfers || [])
    .filter((transfer) => transfer.fromAccountId === accountId && transfer.date <= referenceDateKey)
    .reduce((sum, transfer) => sum + Number(transfer.amount || 0), 0);
  const transfersIn = (transfers || [])
    .filter((transfer) => transfer.toAccountId === accountId && transfer.date <= referenceDateKey)
    .reduce((sum, transfer) => sum + Number(transfer.amount || 0), 0);
  const opening = Number(account.openingBalance || 0);

  if (isLiability) {
    // Owed = opening + purchases charged to the card - payments received (a transfer INTO the card pays it down).
    return opening + purchases - transfersIn;
  }
  // Borrowing money is real cash landing in this account the moment it's
  // recorded (you now hold it, and owe it back); a split expense you already
  // paid separately doesn't touch this account until the friend actually
  // pays you back. Settling either direction is the matching opposite
  // movement, dated by settledDate rather than the IOU's original date.
  const iouCashFlow = (ious || [])
    .filter((iou) => iou.accountId === accountId)
    .reduce((sum, iou) => {
      let effect = 0;
      if (iou.direction === "i_owe" && iou.date && iou.date <= referenceDateKey) effect += Number(iou.amount || 0);
      if (iou.settled && iou.settledDate && iou.settledDate <= referenceDateKey) {
        effect += iou.direction === "i_owe" ? -Number(iou.amount || 0) : Number(iou.amount || 0);
      }
      return sum + effect;
    }, 0);
  // Cash = opening + deposits - purchases paid directly from this account - transfers out + transfers in + IOU cash flow.
  return opening + deposits - purchases - transfersOut + transfersIn + iouCashFlow;
}

// Current market value of a holdings group (the stocks/funds that share a groupId), including any bank "balance adjustment" line in it.
function holdingsGroupTotal(assets, groupId) {
  if (!groupId) return 0;
  return (assets || [])
    .filter((item) => isHoldingAssetClass(item.assetClass) && (item.groupId || item.id) === groupId)
    .reduce((sum, item) => sum + assetValue(item), 0);
}

// An Investment account can hold its own stocks and funds: account.holdingsGroupId points at the holdings group inside it. Its balance is what it
// holds plus its cash, so a contribution lands as cash and raises the total, and buying shares moves cash into holdings without changing it.
// Holdings carry only today's price, so a past date still sees today's holdings (same as every other holding in the net worth trend).
function accountBalance(accountId, context, referenceDateKey) {
  const cash = accountCashBalance(accountId, context, referenceDateKey);
  const account = ((context && context.accounts) || []).find((item) => item.id === accountId);
  if (!account || !account.holdingsGroupId || account.type === "credit_card") return cash;
  return cash + holdingsGroupTotal(context.assets, account.holdingsGroupId);
}

// What the account's own net worth line is worth. The holdings inside an account are already net worth lines of their own, so only the cash
// is carried on the account's line - using the full balance there would count the holdings twice.
function accountNetWorthValue(accountId, context, referenceDateKey) {
  const account = ((context && context.accounts) || []).find((item) => item.id === accountId);
  if (account && account.holdingsGroupId && account.type !== "credit_card") return accountCashBalance(accountId, context, referenceDateKey);
  return accountBalance(accountId, context, referenceDateKey);
}

function accountsWithBalances(state, referenceDateKey) {
  const accounts = state?.accounts || [];
  const context = {
    accounts,
    transactions: state?.transactions || [],
    paychecks: state?.paychecks || [],
    paycheckOccurrences: state?.paycheckOccurrences || [],
    transfers: state?.transfers || [],
    ious: state?.ious || [],
    assets: state?.goals?.netWorth?.assets || []
  };
  return accounts.map((account) => ({ ...account, balance: accountBalance(account.id, context, referenceDateKey), cashBalance: accountNetWorthValue(account.id, context, referenceDateKey) }));
}

function monthEndDateKey(monthKey) {
  const [year, month] = monthKey.split("-").map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return `${monthKey}-${String(lastDay).padStart(2, "0")}`;
}

// Holding-class items (stock/retirement) normally price out as shares *
// price, but a retirement account can also be a flat legacy entry from
// before grouped holdings existed (just a dollar value, no shares field at
// all) - those still need to read .value directly, so this only takes the
// shares * price path once shares is actually set to something.
function assetValue(item) {
  if (isHoldingAssetClass(item.assetClass) && Number(item.shares || 0) > 0) {
    return Math.max(0, Number(item.shares || 0)) * Math.max(0, Number(item.price || 0));
  }
  return Math.max(0, Number(item.value || 0));
}

function computeTrailingMonthKeys(currentMonthKey, count) {
  const [year, month] = currentMonthKey.split("-").map(Number);
  const keys = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const date = new Date(year, month - 1 - i, 1);
    keys.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}

// The Reports page's own scope-aware version of a per-category spend report:
// sums spentByLineInMonth across every month in the given range (falling
// back to the trailing 6 months when the scope covers everything), and
// breaks each category down into its subcategory (line) totals for
// drilldown - zero-spend subcategories are left out as noise.
function computeReportCategoriesForScope(state, monthKeys) {
  const categories = state?.budget?.categories || [];
  const transactions = state?.transactions || [];
  const effectiveMonthKeys = monthKeys.length ? monthKeys : computeTrailingMonthKeys(state?.budget?.month, 6);
  const lineTotal = (lineId) => effectiveMonthKeys.reduce((sum, monthKey) => sum + spentByLineInMonth(transactions, lineId, monthKey), 0);
  const withLines = categories.map((category) => {
    const lines = category.lines
      .map((line) => ({ id: line.id, name: line.name, value: lineTotal(line.id) }))
      .filter((line) => line.value !== 0);
    const value = category.lines.reduce((sum, line) => sum + lineTotal(line.id), 0);
    return { name: category.name, color: category.color, value, lines };
  });
  const max = Math.max(...withLines.map((category) => category.value), 1);
  return withLines.map((category) => ({ ...category, percent: Math.max(2, Math.round((category.value / max) * 100)) }));
}

// Net worth "as of" a past date, reconstructed rather than stored: a linked
// account's historical balance comes straight from accountBalance (real
// transaction/paycheck/transfer history), while an unlinked net-worth item
// (e.g. property, no transaction history behind it) has no way to know what
// it was worth in the past, so its current value is carried flat across the
// whole trend - an honest approximation given what data actually exists.
function computeNetWorthAtDate(state, referenceDateKey) {
  const context = {
    accounts: state?.accounts || [],
    transactions: state?.transactions || [],
    paychecks: state?.paychecks || [],
    paycheckOccurrences: state?.paycheckOccurrences || [],
    transfers: state?.transfers || [],
    ious: state?.ious || [],
    assets: state?.goals?.netWorth?.assets || []
  };
  const assets = state?.goals?.netWorth?.assets || [];
  const liabilities = state?.goals?.netWorth?.liabilities || [];
  const assetTotal = assets.reduce((sum, asset) => {
    const linkedAccount = context.accounts.find((account) => account.netWorthAssetId === asset.id);
    return sum + (linkedAccount ? accountNetWorthValue(linkedAccount.id, context, referenceDateKey) : assetValue(asset));
  }, 0);
  const liabilityTotal = liabilities.reduce((sum, liability) => {
    const linkedAccount = context.accounts.find((account) => account.netWorthLiabilityId === liability.id);
    return sum + (linkedAccount ? accountBalance(linkedAccount.id, context, referenceDateKey) : Number(liability.value || 0));
  }, 0);
  return assetTotal - liabilityTotal;
}

function computeNetWorthTrend(state, monthKeys) {
  return monthKeys.map((monthKey) => ({ month: monthKey, value: computeNetWorthAtDate(state, monthEndDateKey(monthKey)) }));
}

// Money moving inside an investment account - shares transferred in or out, buys, sells, reinvestments, sweeps - is neither spending nor income.
const INVESTMENT_MOVEMENT_WORDS = /\b(received from you|delivered to you|transfer(?:red)? of (?:assets|shares)|shares? (?:transferred|received|delivered)|in[- ]kind transfer|you bought|you sold|reinvest(?:ment|ed)?|(?:purchase into|redemption from) core account)\b/i;
const holdsInvestments = (account) => Boolean(account) && (account.type === "investment" || Boolean(account.holdingsGroupId));

// Marks those rows (changing the state) and takes off any category the app filled in, so nothing counts them. A row is looked at once: a category
// the household picks afterwards stays and counts. Returns how many were newly marked.
function markInvestmentMovements(state) {
  const investment = new Set((state?.accounts || []).filter(holdsInvestments).map((account) => account.id));
  if (!investment.size) return 0;
  let marked = 0;
  (state.transactions || []).forEach((row) => {
    if (row.notSpending !== undefined || !investment.has(row.accountId) || row.splits?.length) return;
    if (!INVESTMENT_MOVEMENT_WORDS.test(String(row.payee || ""))) return;
    row.notSpending = true;
    row.lineId = "";
    row.categoryName = "";
    row.subcategoryName = "";
    marked += 1;
  });
  return marked;
}

function computeCashFlowByMonth(state, monthKeys) {
  const transactions = state?.transactions || [];
  const paychecks = state?.paychecks || [];
  const paycheckOccurrences = state?.paycheckOccurrences || [];
  const investment = new Set((state?.accounts || []).filter(holdsInvestments).map((account) => account.id));
  // Spending is what is on a category (a refund there takes away from it) plus money out that has none yet. Money in with no category (a transfer
  // in, a deposit already counted as a paycheck) is not a refund of anything, and neither is an uncategorized row inside an investment account.
  const spendingOf = (transaction) => {
    if (transaction.lineId || transaction.splits?.length) return Number(transaction.amount || 0);
    if (transaction.notSpending || investment.has(transaction.accountId)) return 0;
    return Math.max(0, Number(transaction.amount || 0));
  };
  return monthKeys.map((monthKey) => {
    const monthStart = `${monthKey}-01`;
    const monthEnd = monthEndDateKey(monthKey);
    const expenses = transactions
      .filter((transaction) => transaction.date >= monthStart && transaction.date <= monthEnd)
      .reduce((sum, transaction) => sum + spendingOf(transaction), 0);
    const oneTimeIncome = paychecks
      .filter((paycheck) => ["once", "bonus"].includes(paycheck.recurrence || "once"))
      .reduce((sum, paycheck) => sum + Number(paycheck.amount || 0) * paycheckOccurrencesInRange(paycheck, monthStart, monthEnd), 0);
    const recurringIncome = paycheckOccurrences
      .filter((occurrence) => occurrence.date >= monthStart && occurrence.date <= monthEnd)
      .reduce((sum, occurrence) => sum + Number(occurrence.amount || 0), 0);
    return { month: monthKey, income: oneTimeIncome + recurringIncome, expenses };
  });
}

// Builds the ordered list of destinations a Sankey-style breakdown flows
// income into: each category with real spend (largest first), plus a
// trailing "Savings" segment for whatever's left of income after expenses -
// omitted entirely (not shown as zero/negative) once spend meets or exceeds
// income, since there's nothing left to show.
// Budget categories have no id of their own (only their lines do), and
// category names aren't guaranteed unique, so a segment's own set of line
// ids doubles as its drill-down key - naturally unique per segment and
// exactly the set needed to filter matching transactions anyway.
function sankeyFlowSegments(categories, totalIncome, totalExpenses) {
  const segments = categories
    .filter((category) => category.value > 0)
    .map((category) => ({
      label: category.name,
      value: category.value,
      color: category.color,
      lineIds: category.lines.map((line) => line.id),
      children: category.lines
        .filter((line) => line.value > 0)
        .map((line) => ({ label: line.name, value: line.value, lineId: line.id }))
        .sort((a, b) => b.value - a.value)
    }))
    .sort((a, b) => b.value - a.value);
  // Never more than the income itself: refunds larger than the spending would otherwise read as "111% saved".
  const savings = Math.min(totalIncome, totalIncome - totalExpenses);
  // Savings has no backing category/lines - it's whatever's left of income
  // after expenses, not a real spending bucket - so it's shown but not
  // drill-down-able like the real category segments above it, and has no
  // subcategory breakdown of its own.
  if (savings > 0) segments.push({ label: "Savings", value: savings, color: "#13936d", lineIds: [], children: [] });
  return segments;
}

// --- Calendar export/import (ICS + CSV) ---
//
// Hand-rolled rather than a library: the app only ever needs to round-trip
// its own small, fixed set of recurrence enums (see
// CHORE_MONTH_STEP_BY_RECURRENCE above), so a full RRULE engine is more than
// this needs. Chores/reminders use a floating (no timezone/offset) local
// DATE-TIME for DTSTART, matching how the rest of the app already stores
// wall-clock times with no explicit zone; birthdays/anniversaries use a
// DATE-only DTSTART with FREQ=YEARLY, the conventional way calendar apps
// represent an annual date.

function icsEscapeText(text) {
  return String(text || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

function icsUnescapeText(text) {
  return String(text || "").replace(/\\n/g, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");
}

// RFC 5545 requires folding lines longer than 75 octets; folded per
// character (not per UTF-8 octet) since this app's titles/locations are
// short enough that the distinction never matters in practice.
function foldIcsLine(line) {
  if (line.length <= 73) return line;
  let result = line.slice(0, 73);
  let rest = line.slice(73);
  while (rest.length) {
    result += "\r\n " + rest.slice(0, 72);
    rest = rest.slice(72);
  }
  return result;
}

function icsDateOnly(dateKeyValue) {
  return String(dateKeyValue || "").replace(/-/g, "");
}

function icsDateTimeFloating(dateKeyValue, time) {
  const [hour, minute] = String(time || "09:00").split(":");
  return `${icsDateOnly(dateKeyValue)}T${String(hour).padStart(2, "0")}${String(minute).padStart(2, "0")}00`;
}

function icsStampNow() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

// Chores repeat on the same month-multiple grid the rest of the app already
// uses (CHORE_MONTH_STEP_BY_RECURRENCE), so RRULE mirrors that exactly
// rather than using a calendar-YEARLY rule for the "yearly" chore cadence -
// consistent with how nextPendingChoreOccurrence itself walks the grid.
function choreIcsRRule(chore) {
  const recurrence = chore.recurrence || "once";
  let rule = null;
  if (recurrence === "weekly") rule = "FREQ=WEEKLY";
  else if (recurrence === "biweekly") rule = "FREQ=WEEKLY;INTERVAL=2";
  else if (recurrence === "triweekly") rule = "FREQ=WEEKLY;INTERVAL=3";
  else if (CHORE_MONTH_STEP_BY_RECURRENCE[recurrence]) rule = `FREQ=MONTHLY;INTERVAL=${CHORE_MONTH_STEP_BY_RECURRENCE[recurrence]}`;
  if (!rule) return "";
  if (chore.endDate) rule += `;UNTIL=${icsDateOnly(chore.endDate)}T235959`;
  return rule;
}

function reminderIcsRRule(recurrence) {
  if (recurrence === "weekly") return "FREQ=WEEKLY";
  if (recurrence === "monthly") return "FREQ=MONTHLY";
  if (recurrence === "yearly") return "FREQ=YEARLY";
  return "";
}

function calendarItemToIcsLines(kind, item) {
  const lines = ["BEGIN:VEVENT"];
  const id = item.id || "";
  lines.push(`UID:${kind}-${id}@familyloop`);
  lines.push(`DTSTAMP:${icsStampNow()}`);
  lines.push(foldIcsLine(`SUMMARY:${icsEscapeText(item.title)}`));
  if (kind === "chore") {
    lines.push(`DTSTART:${icsDateTimeFloating(item.startDate, item.time)}`);
    const rrule = choreIcsRRule(item);
    if (rrule) lines.push(`RRULE:${rrule}`);
    if (item.location) lines.push(foldIcsLine(`LOCATION:${icsEscapeText(item.location)}`));
    lines.push("X-FAMILYLOOP-KIND:chore");
    lines.push("X-FAMILYLOOP-TYPE:chore");
    lines.push(`X-FAMILYLOOP-RECURRENCE:${item.recurrence || "once"}`);
    if (item.endDate) lines.push(`X-FAMILYLOOP-ENDDATE:${item.endDate}`);
  } else if (item.annual) {
    lines.push(`DTSTART;VALUE=DATE:${icsDateOnly(item.date)}`);
    lines.push("RRULE:FREQ=YEARLY");
    lines.push("X-FAMILYLOOP-KIND:event");
    lines.push(`X-FAMILYLOOP-TYPE:${item.type}`);
    lines.push("X-FAMILYLOOP-RECURRENCE:yearly");
    if (item.reminderDays !== undefined && item.reminderDays !== null) lines.push(`X-FAMILYLOOP-REMINDERDAYS:${item.reminderDays}`);
  } else {
    lines.push(`DTSTART:${icsDateTimeFloating(item.date, item.dateTime?.slice(11, 16))}`);
    const rrule = reminderIcsRRule(item.recurrence);
    if (rrule) lines.push(`RRULE:${rrule}`);
    if (item.location) lines.push(foldIcsLine(`LOCATION:${icsEscapeText(item.location)}`));
    lines.push("X-FAMILYLOOP-KIND:event");
    lines.push(`X-FAMILYLOOP-TYPE:${item.type || "reminder"}`);
    lines.push(`X-FAMILYLOOP-RECURRENCE:${item.recurrence || "once"}`);
  }
  const assigneeKeys = (item.assignees || []).map((assignee) => assignee.key).filter(Boolean);
  if (assigneeKeys.length) lines.push(foldIcsLine(`X-FAMILYLOOP-ASSIGNEES:${icsEscapeText(assigneeKeys.join("|"))}`));
  lines.push(`X-FAMILYLOOP-ID:${id}`);
  lines.push("END:VEVENT");
  return lines;
}

function buildCalendarIcs(events, chores) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FamilyLoop//Calendar//EN", "CALSCALE:GREGORIAN"];
  (chores || []).forEach((chore) => lines.push(...calendarItemToIcsLines("chore", chore)));
  (events || []).forEach((event) => lines.push(...calendarItemToIcsLines("event", event)));
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

// Unfolds continuation lines (RFC 5545: a line starting with a space or tab
// is a continuation of the previous line), then groups BEGIN:VEVENT/
// END:VEVENT blocks into raw {summary, dtstart:{date,time}, rrule, location,
// xProps} objects - no interpretation of what the event "means" happens
// here, that's icsEventsToCalendarDrafts's job.
function parseIcsText(text) {
  const rawLines = String(text || "").split(/\r\n|\n|\r/);
  const unfolded = [];
  rawLines.forEach((line) => {
    if ((line.startsWith(" ") || line.startsWith("\t")) && unfolded.length) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  });
  const events = [];
  let current = null;
  unfolded.forEach((line) => {
    if (line === "BEGIN:VEVENT") {
      current = { summary: "", dtstart: null, rrule: null, location: "", xProps: {} };
      return;
    }
    if (line === "END:VEVENT") {
      if (current) events.push(current);
      current = null;
      return;
    }
    if (!current) return;
    const match = line.match(/^([A-Za-z0-9-]+)(;[^:]*)?:(.*)$/);
    if (!match) return;
    const [, rawName, rawParams, rawValue] = match;
    const name = rawName.toUpperCase();
    if (name === "SUMMARY") current.summary = icsUnescapeText(rawValue);
    else if (name === "DTSTART") {
      const isDateOnly = /VALUE=DATE(?!-TIME)/i.test(rawParams || "") || /^\d{8}$/.test(rawValue);
      const digits = rawValue.replace(/Z$/i, "");
      const date = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
      const time = isDateOnly || digits.length < 13 ? null : `${digits.slice(9, 11)}:${digits.slice(11, 13)}`;
      current.dtstart = { date, time };
    } else if (name === "RRULE") {
      const parts = Object.fromEntries(rawValue.split(";").map((pair) => pair.split("=")));
      current.rrule = { freq: parts.FREQ || "", interval: Number(parts.INTERVAL || 1) };
    } else if (name === "LOCATION") current.location = icsUnescapeText(rawValue);
    else if (name.startsWith("X-FAMILYLOOP-")) current.xProps[name] = icsUnescapeText(rawValue);
  });
  return events;
}

// Maps parsed VEVENTs into a flat draft shape ready for insertion into
// state.calendar. When X-FAMILYLOOP-* markers are present (this app's own
// export, being re-imported) the original kind/type/recurrence round-trips
// exactly. Otherwise (a real external .ics, e.g. from Google/Apple/Outlook)
// this falls back to a safe, generic mapping - everything becomes a
// "reminder" rather than guessing at chore/birthday/anniversary semantics
// that an external calendar has no reliable way to signal.
function icsEventsToCalendarDrafts(icsEvents) {
  return (icsEvents || [])
    .filter((icsEvent) => icsEvent.dtstart && icsEvent.dtstart.date && icsEvent.summary)
    .map((icsEvent) => {
      const assigneeKeys = icsEvent.xProps["X-FAMILYLOOP-ASSIGNEES"] ? icsEvent.xProps["X-FAMILYLOOP-ASSIGNEES"].split("|").filter(Boolean) : [];
      if (icsEvent.xProps["X-FAMILYLOOP-KIND"]) {
        return {
          kind: icsEvent.xProps["X-FAMILYLOOP-KIND"],
          type: icsEvent.xProps["X-FAMILYLOOP-TYPE"] || icsEvent.xProps["X-FAMILYLOOP-KIND"],
          title: icsEvent.summary,
          date: icsEvent.dtstart.date,
          time: icsEvent.dtstart.time || "09:00",
          recurrence: icsEvent.xProps["X-FAMILYLOOP-RECURRENCE"] || "once",
          endDate: icsEvent.xProps["X-FAMILYLOOP-ENDDATE"] || "",
          location: icsEvent.location || "",
          assigneeKeys,
          reminderDays: icsEvent.xProps["X-FAMILYLOOP-REMINDERDAYS"] !== undefined ? Number(icsEvent.xProps["X-FAMILYLOOP-REMINDERDAYS"]) : undefined
        };
      }
      const freq = icsEvent.rrule?.freq || "";
      const recurrence = freq === "YEARLY" ? "yearly" : freq === "MONTHLY" ? "monthly" : freq === "WEEKLY" ? "weekly" : "once";
      return {
        kind: "event",
        type: "reminder",
        title: icsEvent.summary,
        date: icsEvent.dtstart.date,
        time: icsEvent.dtstart.time || "09:00",
        recurrence,
        endDate: "",
        location: icsEvent.location || "",
        assigneeKeys: [],
        reminderDays: undefined
      };
    });
}

const CALENDAR_CSV_HEADERS = ["Kind", "Type", "Title", "Date", "Time", "Recurrence", "EndDate", "Location", "Assignees", "ReminderDays"];

function calendarCsvField(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildCalendarCsv(events, chores) {
  const rows = [CALENDAR_CSV_HEADERS.join(",")];
  (chores || []).forEach((chore) => {
    rows.push([
      "chore", "chore", chore.title, chore.startDate, chore.time || "", chore.recurrence || "once", chore.endDate || "",
      chore.location || "", (chore.assignees || []).map((assignee) => assignee.key).join("|"), ""
    ].map(calendarCsvField).join(","));
  });
  (events || []).forEach((event) => {
    rows.push([
      "event", event.type || "reminder", event.title, event.date, event.dateTime?.slice(11, 16) || "", event.annual ? "yearly" : (event.recurrence || "once"),
      "", event.location || "", (event.assignees || []).map((assignee) => assignee.key).join("|"), event.reminderDays ?? ""
    ].map(calendarCsvField).join(","));
  });
  return rows.join("\r\n");
}

function parseCalendarCsv(text) {
  const rows = parseDelimitedText(text).filter((row) => row.some((cell) => String(cell || "").trim() !== ""));
  if (!rows.length) return [];
  const header = rows[0].map((cell) => String(cell || "").trim().toLowerCase());
  const indexOf = (name) => header.indexOf(name.toLowerCase());
  const indices = { kind: indexOf("Kind"), type: indexOf("Type"), title: indexOf("Title"), date: indexOf("Date"), time: indexOf("Time"), recurrence: indexOf("Recurrence"), endDate: indexOf("EndDate"), location: indexOf("Location"), assignees: indexOf("Assignees"), reminderDays: indexOf("ReminderDays") };
  if (indices.title === -1 || indices.date === -1) return [];
  return rows.slice(1)
    .filter((row) => row[indices.title] && row[indices.date])
    .map((row) => ({
      kind: row[indices.kind] || "event",
      type: row[indices.type] || "reminder",
      title: row[indices.title],
      date: row[indices.date],
      time: row[indices.time] || "09:00",
      recurrence: row[indices.recurrence] || "once",
      endDate: row[indices.endDate] || "",
      location: row[indices.location] || "",
      assigneeKeys: row[indices.assignees] ? row[indices.assignees].split("|").filter(Boolean) : [],
      reminderDays: indices.reminderDays !== -1 && row[indices.reminderDays] !== "" && row[indices.reminderDays] !== undefined ? Number(row[indices.reminderDays]) : undefined
    }));
}

// The vision model is instructed to reply with ONLY a JSON object, but
// models routinely wrap it in a ```json fence anyway - strips that before
// parsing. Never throws: a garbled/non-JSON reply degrades to an
// all-blank draft (the caller shows an empty, editable form) rather than
// failing the whole request over a single field the model got wrong.
function parseImageReminderDraft(rawText) {
  const blank = { title: "", date: "", time: "", location: "" };
  const stripped = String(rawText || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  let parsed;
  try {
    parsed = JSON.parse(stripped);
  } catch (_error) {
    return blank;
  }
  if (!parsed || typeof parsed !== "object") return blank;
  const title = String(parsed.title || "").trim().slice(0, 200);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date || "")) ? parsed.date : "";
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(parsed.time || "")) ? parsed.time : "";
  const location = String(parsed.location || "").trim().slice(0, 300);
  return { title, date, time, location };
}

// Mirrors server/index.js's `pool` constructor: Cloud SQL is reached over
// the Unix socket Cloud Run mounts at /cloudsql/<connection-name> (no
// connection string for pg_dump to take), while an external database
// (Neon, Supabase, ...) is a plain DATABASE_URL. A pg_dump invocation
// built for the wrong one silently no-ops against an unset/empty
// DATABASE_URL rather than erroring loudly, which is exactly how the
// nightly backup went stale after the 2026-08-30 Cloud SQL cutover until
// this was split out and caught.
function pgDumpArgs({ cloudSqlConnectionName, dbUser, dbName, databaseUrl }) {
  return cloudSqlConnectionName
    ? ["-h", `/cloudsql/${cloudSqlConnectionName}`, "-U", dbUser || "household_hub", "-d", dbName || "household_hub", "--no-owner", "--no-privileges", "-Fc"]
    : [databaseUrl, "--no-owner", "--no-privileges", "-Fc"];
}

// SimpleFIN reports no account type - only a name, the institution and a balance - so a newly linked account's Type is guessed from those
// words. It only pre-fills the picker in "Where should each account go?"; the person can correct it before the account is created.
// Explicit words win over the institution (a "Schwab Savings" is savings), and a negative balance is the last hint for a card.
const GUESS_INVESTMENT_WORDS = /\b(brokerage|ira|roth|rollover|retirement|investments?|investing|stocks?)\b|\b(401\s?\(?k|403\s?\(?b|457|529)/;
const GUESS_SAVINGS_WORDS = /\b(savings|money market|mma)\b/;
const GUESS_CHECKING_WORDS = /\b(checking|chequing|everyday|spending)\b/;
const GUESS_CARD_WORDS = /\b(credit|cards?|visa|mastercard|amex|american express|discover|quicksilver|savor|venture|sapphire|freedom|rewards)\b/;
const GUESS_INVESTMENT_INSTITUTIONS = /\b(vanguard|fidelity|schwab|e\*?trade|robinhood|betterment|wealthfront|merrill|tiaa|empower|t\.? rowe|interactive brokers)\b/;

function guessAccountType({ name = "", orgName = "", balance = null } = {}) {
  const text = `${orgName || ""} ${name || ""}`.toLowerCase();
  if (GUESS_INVESTMENT_WORDS.test(text)) return "investment";
  if (GUESS_SAVINGS_WORDS.test(text)) return "savings";
  if (GUESS_CHECKING_WORDS.test(text)) return "checking";
  if (GUESS_CARD_WORDS.test(text)) return "credit_card";
  if (GUESS_INVESTMENT_INSTITUTIONS.test(text)) return "investment";
  if (balance !== null && balance !== undefined && Number(balance) < 0) return "credit_card";
  return "checking";
}

// ---- Learning why a row was removed ----
// Removing a row from the Ledger or skipping it in Bank stream asks why. The answer is kept as a rule for that payee (and direction, money in
// or out): next time a row like it arrives it is either held in Bank stream with the reason shown ("hold": never posted automatically), or
// left out altogether ("skip"). The reason is free text; the ones the household typed are remembered and offered again. Rules sit in
// state.removalRules ({ id, keys, direction, reason, effect, payee, count, at }) and can be removed from a list in Transactions.
const REMOVAL_RULE_LIMIT = 300;
const REMOVAL_CUSTOM_REASON_LIMIT = 8;
const REMOVAL_REASONS = [
  { id: "transfer", label: "It's a transfer between my accounts", effect: "hold" },
  { id: "duplicate", label: "It's a duplicate of another row", effect: "none" },
  { id: "untracked", label: "I don't want this tracked", effect: "skip" }
];

function removalDirection(row) {
  return Number(row && row.amount) < 0 ? "in" : "out";
}

function removalRuleKeys(payee) {
  return [...new Set([normalizeForPayeeMatch(payee), payeeLearnKey(payee)].filter(Boolean))];
}

// The rule for a row (same payee by its exact or looser key, same direction), or null.
function lookupRemovalRule(rules, row) {
  const keys = removalRuleKeys(row && row.payee);
  if (!keys.length) return null;
  const direction = removalDirection(row);
  return (rules || []).find((rule) => rule.direction === direction && (rule.keys || []).some((key) => keys.includes(key))) || null;
}

// Records (or updates) the rule on a household state (mutating). effect is "hold" or "skip"; anything else records nothing. Returns the rule.
function setRemovalRule(state, row, { reason, effect }, todayKey) {
  const text = String(reason || "").trim().replace(/\s+/g, " ").slice(0, 80);
  const keys = removalRuleKeys(row && row.payee);
  if (!text || !keys.length || !["hold", "skip"].includes(effect)) return null;
  const direction = removalDirection(row);
  const rules = state.removalRules || [];
  const existing = lookupRemovalRule(rules, row);
  if (existing) {
    Object.assign(existing, { keys: [...new Set([...(existing.keys || []), ...keys])], reason: text, effect, count: (existing.count || 1) + 1, at: todayKey });
    state.removalRules = rules;
    return existing;
  }
  const rule = { id: `${direction}|${keys[0]}`, keys, direction, reason: text, effect, payee: String((row && row.payee) || "").trim().replace(/\s+/g, " ").slice(0, 60), count: 1, at: todayKey };
  state.removalRules = [rule, ...rules].slice(0, REMOVAL_RULE_LIMIT);
  return rule;
}

function removeRemovalRule(state, id) {
  state.removalRules = (state.removalRules || []).filter((rule) => rule.id !== id);
  return state;
}

// A reason the household typed itself, kept (newest first, a few) so it can be picked again instead of retyped.
function rememberRemovalReason(state, label) {
  const text = String(label || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!text || REMOVAL_REASONS.some((reason) => reason.label.toLowerCase() === text.toLowerCase())) return state;
  state.removalReasons = [text, ...(state.removalReasons || []).filter((item) => item.toLowerCase() !== text.toLowerCase())].slice(0, REMOVAL_CUSTOM_REASON_LIMIT);
  return state;
}

// Rows a "skip" rule says to leave out of an import or sync.
function rowsSkippedByRemovalRules(rows, rules) {
  return (rows || []).filter((row) => lookupRemovalRule(rules, row)?.effect === "skip");
}

// A debt linked to a budget subcategory applies each ledger transaction posted there as a payment and remembers its signature. If that
// transaction later leaves the category (re-categorised, e.g. a Tesla EMI first filed under Mortgage) or is deleted, the payment it caused
// must come off again: the payment is removed from the history (matched by its date and amount), the principal it took is added back to the
// balance, and the signature is forgotten so the transaction can be applied to whichever debt it now belongs to. A signature with no payment
// left in the history (bank-matched, or removed by hand) is only forgotten. Does not mutate its input.
function unapplyOrphanedDebtPayments(debt, transactions, signatureOf) {
  if (!debt || !debt.lineId) return { debt, undone: 0, changed: false };
  const live = new Set((transactions || []).filter((transaction) => transaction.lineId === debt.lineId).map((transaction) => signatureOf(transaction)));
  const applied = debt.appliedPaymentSignatures || [];
  const orphans = applied.filter((signature) => !live.has(signature));
  if (!orphans.length) return { debt, undone: 0, changed: false };
  const payments = [...(debt.payments || [])];
  let balance = Number(debt.balance || 0);
  let undone = 0;
  orphans.forEach((signature) => {
    const index = payments.findIndex((payment) => `${payment.date}|${payment.amount}` === signature);
    if (index < 0) return;
    balance += Number(payments[index].principal || 0);
    payments.splice(index, 1);
    undone += 1;
  });
  const next = { ...debt, balance: Math.round(balance * 100) / 100, payments, appliedPaymentSignatures: applied.filter((signature) => live.has(signature)) };
  return { debt: next, undone, changed: true };
}

// Keeps every debt in the payoff tracker paired with a liability of the same id in Wealth. A debt with no liability (older data, a
// liability deleted by hand, an import that only made the debt) gets one: an unclaimed liability with the same name is adopted
// (renumbered to the debt's id, and any account pointing at it follows), otherwise a new liability is created at the debt's balance.
// The debt's balance wins because EMI payments and bank syncs update it first. Never removes anything, and a liability with no debt
// stays as it is (plain liabilities are legitimate). Returns { liabilities, accounts, changed } without mutating its input.
function pairDebtsWithLiabilities({ debts, liabilities, accounts }, createId) {
  const debtIds = new Set((debts || []).map((debt) => debt.id).filter(Boolean));
  let nextLiabilities = (liabilities || []).map((item) => ({ ...item }));
  let nextAccounts = accounts || [];
  let changed = false;
  (debts || []).forEach((debt) => {
    if (!debt.id) return;
    const balance = Math.max(0, Number(debt.balance || 0));
    const paired = nextLiabilities.find((item) => item.id === debt.id);
    if (paired) return;
    const name = String(debt.name || "").trim().toLowerCase();
    const adopt = name ? nextLiabilities.find((item) => !debtIds.has(item.id) && String(item.name || "").trim().toLowerCase() === name) : null;
    if (adopt) {
      const oldId = adopt.id;
      adopt.id = debt.id;
      adopt.value = balance;
      if (oldId) nextAccounts = nextAccounts.map((account) => (account.netWorthLiabilityId === oldId ? { ...account, netWorthLiabilityId: debt.id } : account));
    } else {
      nextLiabilities.push({ id: debt.id, name: debt.name || "Untitled debt", value: balance });
    }
    changed = true;
  });
  return { liabilities: changed ? nextLiabilities : liabilities, accounts: changed ? nextAccounts : accounts, changed };
}

// ---- Undo: each one reverses only its own change, so that anything done since is kept ----

// Puts items back into a checklist as it is now: each after the nearest item that used to come before it and is still there.
// `latest` carries text or ticks an item picked up while it was somewhere else.
function restoreChecklistItems(current, before, ids, latest = new Map()) {
  const wanted = new Set(ids);
  const next = [...current];
  before.forEach((original, position) => {
    if (!wanted.has(original.id) || next.some((item) => item.id === original.id)) return;
    let at = 0;
    for (let index = position - 1; index >= 0; index -= 1) {
      const found = next.findIndex((item) => item.id === before[index].id);
      if (found >= 0) { at = found + 1; break; }
    }
    // A top-level item does not land between another item and its sub-items.
    if (!original.parentId) while (next[at] && next[at].parentId && next[at].parentId !== original.id) at += 1;
    next.splice(at, 0, { ...original, ...(latest.get(original.id) || {}) });
  });
  return next.map((item) => {
    const wasUnder = before.find((entry) => entry.id === item.id)?.parentId || "";
    // Sub-items that moved up a level when their item went are tucked back under it, unless they were re-homed since.
    if (wasUnder && wanted.has(wasUnder) && !item.parentId && next.some((entry) => entry.id === wasUnder)) return { ...item, parentId: wasUnder };
    // A restored sub-item whose item has gone since stands on its own.
    if (wanted.has(item.id) && item.parentId && !next.some((entry) => entry.id === item.parentId && !entry.parentId)) return { ...item, parentId: "" };
    return item;
  });
}

// The ledger row an Undo was about, in the ledger as it is now: the same object or, after a reload, the only row that reads the same.
function findLedgerRow(transactions, row) {
  if (!row) return null;
  if (transactions.includes(row)) return row;
  const signature = removedRowSignature(row);
  const same = signature ? transactions.filter((item) => removedRowSignature(item) === signature) : [];
  return same.length === 1 ? same[0] : null;
}

// Takes back planned figures an action set, on the lines still holding them: a figure edited since stays.
function revertPlannedLines(categories, changes) {
  const byId = new Map(changes.map((change) => [change.id, change]));
  (categories || []).forEach((category) => (category.lines || []).forEach((line) => {
    const change = byId.get(line.id);
    if (change && Number(line.planned) === Number(change.set)) line.planned = change.before;
  }));
}

// The lists a restore from backup adds to. Taken before and after, the difference is what its Undo takes out.
function restorableLists(state) {
  return {
    categories: state.budget?.categories || [],
    lines: (state.budget?.categories || []).flatMap((category) => category.lines || []),
    transactions: state.transactions || [],
    ious: state.ious || [],
    notes: state.notes?.entries || [],
    recipes: state.meals?.recipes || [],
    assets: state.goals?.netWorth?.assets || [],
    liabilities: state.goals?.netWorth?.liabilities || []
  };
}

function addedSince(had, state) {
  return Object.fromEntries(Object.entries(restorableLists(state)).map(([key, items]) => [key, items.filter((item) => !had.has(item))]));
}

function removeAdded(state, added) {
  const without = (list, gone) => {
    const ids = new Set(gone.map((item) => item.id).filter(Boolean));
    return (list || []).filter((item) => !gone.includes(item) && !(item.id && ids.has(item.id)));
  };
  (state.budget?.categories || []).forEach((category) => { category.lines = without(category.lines, added.lines); });
  // A category the restore created goes too, unless something was put in it since.
  const newNames = new Set(added.categories.map((category) => category.name));
  if (state.budget) state.budget.categories = state.budget.categories.filter((category) => !newNames.has(category.name) || category.lines.length);
  const rows = new Set(added.transactions.map((row) => findLedgerRow(state.transactions, row)).filter(Boolean));
  state.transactions = state.transactions.filter((row) => !rows.has(row));
  if (state.ious) state.ious = without(state.ious, added.ious);
  if (state.notes?.entries) state.notes.entries = without(state.notes.entries, added.notes);
  if (state.meals?.recipes) state.meals.recipes = without(state.meals.recipes, added.recipes);
  if (state.goals?.netWorth) {
    state.goals.netWorth.assets = without(state.goals.netWorth.assets, added.assets);
    state.goals.netWorth.liabilities = without(state.goals.netWorth.liabilities, added.liabilities);
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    depositLooksLikePay, addIncomeCheck, dropIncomeCheck, forgetPayer, restoreChecklistItems, findLedgerRow, revertPlannedLines, restorableLists, addedSince, removeAdded,
    pairDebtsWithLiabilities, unapplyOrphanedDebtPayments, findCrossConnectionDuplicates, crossConnectionTwinsOf, findRowsAlreadyShared, bankAmountOf, shareLedgerRow, unshareLedgerRow, transactionForIou, shareCandidates, rankPaychecksForDeposit, paydayNear, REMOVAL_REASONS, lookupRemovalRule, setRemovalRule, removeRemovalRule, rememberRemovalReason, rowsSkippedByRemovalRules,
    normalizeCsvDate, transactionsSinceWatermark, selectNewLinkedTransactions, updateAccountsSyncedFrom, accountImportedFrom, whatsNewVisible, historyGapCovered, historyGapMissingMonths, historyGapSummary, plannedCarryByLine, linesMissingPlan, fixedBillLines, fixedBillHistoryGaps, budgetWatchRows, openHistoryGapNotices, sharedLinkFromShare, paybackLineOf, paybackSummary, paybackCandidates, paybackChargesFor, capActivityLog, capHouseholdState, householdSizeInfo, explainSyncFailure, DONE_IDS_KEEP, HOUSEHOLD_STATE_LIMIT, HOUSEHOLD_STATE_BODY_LIMIT_BYTES, ACTIVITY_LOG_KEEP, checkRowsAgainstRecords, foundRepayments, stuckPendingAccounts, householdSizeBreakdown, bankSyncOkText, paybackNameToken, paybackMemoHits, paybackMemoHint, paybackAutoMatch, autoLinkedPaybacks, statementGaps, monthRunsLabel, newUserTemplateReminder, paybackSiblings, applyPayback, removePayback, syncPaybackLines, markAccountsSynced, markAccountsPending, rememberLinkedImportedIds, pendingDraftEffect, learnedExamples, learnedAccountExamples, removedRowSignature, rememberRemovedRow, rowsAlreadyRemoved, matchesRecordedPaycheck, depositPayerKey, planPaycheckLearning, applyPaycheckLearning, openingShiftForPostedRow, cleanSuggestedTags, reconcileOpeningBalance, applyBalanceToHoldingsGroup, matchDebtToBankBalance, previewTransactionCleanup, applyTransactionCleanup, removedTransactionsCsv, mergeBrokeragePositions, parseBatchSuggestions, autoAcceptDecision, noteContentSignature, stampChangedNotes, resetNoteBaseline, convertCurrencyAmount, splitEditorSummary,
    applyChecklistToggle, bucketChecklistItems, findChecklistDuplicate, moveChecklistItem, moveArrayItemById, moveNetWorthAssetBlock, groupStockHoldings, isHoldingAssetClass, assetClassLabelForHoldings, holdingGainLoss, groupGainLoss, debtPayoffProgressPercent, mealWeeksForMonth, currentMealWeekNumber, groupPlanTasksByBucket, validateJournalPayload,
    dailyTaskOccursOnDate, isDailyTaskDoneOnDate, toggleDailyTaskDoneOnDate, planShiftDateKey, unfinishedEarlierTasks, rollTasksToDate, undoRollTasks, planDaySuggestions, compareNotes, reorderNotes, moveNoteBy, noteMatchLocations, planCalendarTaskKey, planCalendarItemsNotAdded, planTaskFromCalendarItem, calendarItemCanSyncDone, applyPlanDoneToCalendar, localDateTimeToUtcIso, planNoteItems, planTaskFromNoteItem, applyPlanDoneToNote, planReminderCandidates, PLAN_REMINDER_MINUTES, mergeRecipeDrafts, mergeRecipeDraftsWithAi, recipeIngredientKey, recipeIngredientQuantity, recipeDraftFromRecipe,
    timeToMinutes, minutesToTime, snapMinutes, layoutTimelineBlocks, comparePlannedToActual,
    sanitizeFilename, buildDocumentObjectPath, wouldCreateFolderCycle, buildFolderTree, collectDescendantFolderIds,
    SMS_CARRIERS, smsGatewayAddress,
    paycheckOccurrencesSince, paycheckOccurrencesInRange, paycheckAllOccurrenceDatesInRange, recurringExpenseOccurrenceDates, accountBalance, accountCashBalance, holdingChipLabel, assetClassLabelForHoldings, accountNetWorthValue, holdingsGroupTotal, accountsWithBalances,
    monthEndDateKey, assetValue, computeTrailingMonthKeys, computeReportCategoriesForScope, computeNetWorthAtDate, computeNetWorthTrend, computeCashFlowByMonth, markInvestmentMovements, sankeyFlowSegments,
    splitAmountEvenly, splitBillByPercentages, splitBillByShares, normalizePersonName, netBalancesByPerson, computeBillSplitAmounts, settleUpPersonIous, isValidEmail,
    parseDelimitedText, parseBankCsvTransactions, planPostDateFixes, normalizeForAccountMatch, matchAccountByFilename, matchAccountByHints, extractAccountActivityLabel, isDuplicateTransaction, findTransferCandidate, ASSISTANT_ACTIONS, assistantContext, assistantFacts, monthSpendingSummary, parseAssistantPlan, assistantActionProblem, describeAssistantAction, applyAssistantActions, payeeLearnKey, lookupCategorizationRule, setCategorizationRule, planCategoryRelearn, planBulkTransfers, planBulkLedgerTransfers, planBulkDuplicateSkips, transferKey, findDuplicateTransfer, planDuplicateTransferRemoval, rowsCoveredByTransfers, transferSourceIds,
    orderRefundMatch, normalizeForPayeeMatch, payeesFuzzyMatch, refundFuzzyMatch, refundMatch, parseHomeBriefing, salaryPayeeKey, detectSalaryDeposits, applyDetectedSalariesToState, salaryDepositMatchesPaycheck, salaryAlreadyRecorded, adoptRefundMatch, refundMemo, refundCanPost, suggestSubcategoryFromHistory, suggestAccountFromHistory, payeeCategorizationConfidence,
    parseCreditCardStatementText, parseCheckingAccountActivityText, parseBankStatementPdfText,
    normalizeTag, groupTransactionsByTag,
    monthKeysInRange, spentByLineInMonth, planFromLastMonth, moveChecklistItemToNote, stepChecklistItem, toggleChecklistIndent,
    recurringBudgetSetAside, nextRecurringBudgetDueDate, monthsUntilDueInclusive,
    annualEventDate, nextAnnualEventDate, annualEventNotifyAt, rollAnnualNotifyAtForward,
    formatDateKeyFromDate, isChoreOccurrenceComplete, isChoreOccurrencePendingFor, nextPendingChoreOccurrence, currentChoreOccurrenceDate, zonedTimeToUtcIso, choreNotifyAt,
    CHORE_MONTH_STEP_BY_RECURRENCE,
    buildCalendarIcs, parseIcsText, icsEventsToCalendarDrafts, buildCalendarCsv, parseCalendarCsv, icsEscapeText, foldIcsLine,
    parseImageReminderDraft, pgDumpArgs, guessAccountType
  };
}
