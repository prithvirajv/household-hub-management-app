// Changes made to a shared note by someone who is not saving the whole household: the public link page and "shared with me".
//
// The household's own screens (web and phone) save the whole household at once, from a copy that may be minutes old. Without a record of what
// guests changed since that copy was loaded, such a save silently puts the old checklist back. So every guest change is stamped with a
// revision number on the note (note.guestRev) and on the thing it touched; a save that has not seen that revision has the guest's changes
// laid over it, and everything else in the save is kept as the person made it.

const REMOVED_LIMIT = 200;

function revOf(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

function nextRev(note) {
  note.guestRev = revOf(note.guestRev) + 1;
  return note.guestRev;
}

// what: "added", "text" or "done"
function markItem(note, item, what) {
  item.guest = { ...(item.guest || {}), [what]: nextRev(note) };
}

function markRemoved(note, itemId) {
  const rev = nextRev(note);
  note.guestRemoved = [...(Array.isArray(note.guestRemoved) ? note.guestRemoved : []), { id: itemId, rev }].slice(-REMOVED_LIMIT);
}

// field: "title" or "body"
function markField(note, field) {
  note.guest = { ...(note.guest || {}), [field]: nextRev(note) };
}

// Lays the guest changes this save has not seen over one note. Mutates `incoming`. Returns true when something in it changed.
function mergeNote(incoming, stored) {
  const seen = revOf(incoming.guestRev);
  const current = revOf(stored.guestRev);
  if (seen >= current) return false;

  let changed = false;
  let checklist = Array.isArray(incoming.checklist) ? incoming.checklist : [];

  const removed = new Set((stored.guestRemoved || []).filter((entry) => revOf(entry?.rev) > seen).map((entry) => entry.id));
  if (checklist.some((item) => removed.has(item?.id))) {
    checklist = checklist.filter((item) => !removed.has(item?.id)).map((item) => (removed.has(item?.parentId) ? { ...item, parentId: "" } : item));
    changed = true;
  }

  const byId = new Map(checklist.map((item) => [item?.id, item]));
  for (const theirs of Array.isArray(stored.checklist) ? stored.checklist : []) {
    if (!theirs?.guest) continue;
    const mine = byId.get(theirs.id);
    if (!mine) {
      // Missing from the save: new since it was loaded, or deleted by the person saving (who had seen it). Only the first comes back.
      if (revOf(theirs.guest.added) > seen) {
        checklist = [...checklist, { ...theirs }];
        changed = true;
      }
      continue;
    }
    for (const field of ["text", "done"]) {
      if (revOf(theirs.guest[field]) > seen && mine[field] !== theirs[field]) {
        mine[field] = theirs[field];
        changed = true;
      }
    }
    mine.guest = { ...theirs.guest };
  }

  for (const field of ["title", "body"]) {
    if (revOf(stored.guest?.[field]) > seen && incoming[field] !== stored[field]) {
      incoming[field] = stored[field];
      changed = true;
    }
  }

  incoming.checklist = checklist;
  incoming.guestRev = current;
  if (stored.guest) incoming.guest = { ...stored.guest };
  if (stored.guestRemoved) incoming.guestRemoved = stored.guestRemoved.map((entry) => ({ ...entry }));
  // The save was behind even when nothing visible differed, so its screen should still catch up.
  return true;
}

// `incomingNotes` is the notes object of a household save; `storedNotes` what the server holds now. A note the save no longer has was deleted
// by the person saving and stays deleted.
function mergeGuestNotes(incomingNotes, storedNotes) {
  if (!Array.isArray(incomingNotes?.entries) || !Array.isArray(storedNotes?.entries)) return false;
  const stored = new Map(storedNotes.entries.filter((note) => revOf(note?.guestRev) > 0).map((note) => [note.id, note]));
  if (!stored.size) return false;
  let merged = false;
  for (const note of incomingNotes.entries) {
    const theirs = note && stored.get(note.id);
    if (theirs && mergeNote(note, theirs)) merged = true;
  }
  return merged;
}

// One number that moves whenever a guest changes any live note, so an open screen knows to reload. app.js computes the same sum.
function guestRevTotal(notes) {
  return (Array.isArray(notes?.entries) ? notes.entries : []).reduce((total, note) => total + (note?.trashed ? 0 : revOf(note?.guestRev)), 0);
}

module.exports = { markItem, markRemoved, markField, mergeNote, mergeGuestNotes, guestRevTotal };
