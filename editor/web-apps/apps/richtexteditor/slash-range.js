const SLASH_TRIGGER = /(?:^|[\s\uFFFC])\/([^\s\uFFFC/]{0,24})$/;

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
