const SLASH_TRIGGER = /(?:^|[\s\uFFFC])\/([^\s\uFFFC/]{0,24})$/;
const MENTION_TRIGGER = /(?:^|[^A-Za-z0-9._%+-])@([^\s\uFFFC@]{0,40})$/;

export function findSlashTrigger(state) {
  const {empty, $from} = state.selection;
  if (!empty || !$from.parent.inlineContent || $from.parent.type.spec.code) return null;
  const text = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
  const match = SLASH_TRIGGER.exec(text);
  if (!match) return null;
  const query = match[1];
  const slashOffset = text.length - query.length - 1;
  return {
    from: $from.start() + slashOffset,
    to: $from.pos,
    query,
    text: '/' + query,
  };
}

// Inspect text before the caret in the current textblock. Inline atoms occupy
// one position and are mapped to \uFFFC so string offsets match ProseMirror offsets.
export function findMentionTrigger(state) {
  const {empty, $from} = state.selection;
  if (!empty || !$from.parent.inlineContent || $from.parent.type.spec.code) return null;
  const text = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
  const match = MENTION_TRIGGER.exec(text);
  if (!match) return null;
  const query = match[1];
  const atOffset = text.length - query.length - 1;
  return {
    from: $from.start() + atOffset,
    to: $from.pos,
    query,
  };
}

export function validateSlashRange(doc, range) {
  if (!doc || !range || !range.text) return null;
  const max = doc.content.size;
  if (range.from < 0 || range.to > max || range.from >= range.to) return null;
  if (doc.textBetween(range.from, range.to, '\uFFFC', '\uFFFC') !== range.text) return null;
  return {from: range.from, to: range.to, text: range.text};
}

// Track a captured /command span across concurrent remote or local transactions.
// Invalidate if any character inside the command span was deleted or modified.
export function mapSlashRange(range, transaction) {
  if (!range || !transaction?.docChanged) return range;
  const start = transaction.mapping.mapResult(range.from, 1);
  const end = transaction.mapping.mapResult(range.to, -1);
  if (start.deleted || end.deleted || start.pos >= end.pos) return null;
  return validateSlashRange(transaction.doc, {
    from: start.pos,
    to: end.pos,
    text: range.text,
  });
}

// Return true only when a fresh local editing transaction inserted or replaced
// the trigger character at `triggerFrom` (not cursor moves, paste/drop, undo, or remote sync).
export function wasTriggerInserted(transaction, triggerFrom) {
  if (!transaction?.docChanged || triggerFrom == null) return false;
  if (
    transaction.getMeta('remoteSync') ||
    transaction.getMeta('history$') ||
    transaction.getMeta('paste') ||
    ['paste', 'drop'].includes(transaction.getMeta('uiEvent'))
  ) {
    return false;
  }
  const inv = transaction.mapping.invert();
  const start = inv.mapResult(triggerFrom, 1);
  const end = inv.mapResult(triggerFrom + 1, -1);
  return start.deleted || end.deleted || start.pos >= end.pos;
}

// Track a point insertion anchor (e.g., opened via left '+' handle) across transactions.
// Returns null if the surrounding content at the anchor was deleted.
export function mapInsertAnchor(anchor, transaction) {
  if (anchor == null || !transaction?.docChanged) return anchor;
  const res = transaction.mapping.mapResult(anchor, 1);
  if (res.deleted) return null;
  const max = transaction.doc?.content?.size;
  if (typeof max === 'number' && (res.pos < 0 || res.pos > max)) return null;
  return res.pos;
}

// Track an explicitly armed inline trigger anchor ('/' or '@') across transactions.
export function advanceTriggerSession(armedFrom, transaction, nextTrigger, explicitMeta) {
  let mapped = armedFrom;
  if (mapped != null && transaction?.docChanged) {
    const res = transaction.mapping.mapResult(mapped, 1);
    mapped = res.deleted ? null : res.pos;
  }
  if (!nextTrigger) return null;
  if (mapped != null && nextTrigger.from === mapped) return mapped;
  if (explicitMeta && transaction?.getMeta(explicitMeta)) return nextTrigger.from;
  if (wasTriggerInserted(transaction, nextTrigger.from)) return nextTrigger.from;
  return null;
}
