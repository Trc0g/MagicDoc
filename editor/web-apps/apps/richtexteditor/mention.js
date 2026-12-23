import {Node} from '@tiptap/core';
import {Plugin, PluginKey} from '@tiptap/pm/state';
import {Decoration, DecorationSet} from '@tiptap/pm/view';

const MENTION_TRIGGER = /(?:^|[^A-Za-z0-9._%+-])@([^\s\uFFFC@]{0,40})$/;

export const Mention = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return {
      id: {
        default: '',
        parseHTML: el => el.getAttribute('data-mention-id') || '',
        renderHTML: attrs => ({'data-mention-id': attrs.id || ''}),
      },
      label: {
        default: '',
        parseHTML: el => el.getAttribute('data-mention-label') || el.textContent?.replace(/^@/, '') || '',
        renderHTML: attrs => ({'data-mention-label': attrs.label || ''}),
      },
    };
  },
  parseHTML() {
    return [{tag: 'span[data-mention-id]'}];
  },
  renderHTML({node, HTMLAttributes}) {
    return ['span', {...HTMLAttributes, class: 'rich-mention'}, '@' + (node.attrs.label || '用户')];
  },
  renderText({node}) {
    return '@' + (node.attrs.label || '');
  },
});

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

export function hasMentionOf(doc, userId) {
  if (!doc || !userId) return false;
  let found = false;
  doc.descendants(node => {
    if (found) return false;
    if (node.type.name === 'mention' && node.attrs?.id === userId) {
      found = true;
      return false;
    }
  });
  return found;
}

const selfMentionKey = new PluginKey('richSelfMention');

function buildSelfMentionDecorations(doc, accountId) {
  if (!accountId) return DecorationSet.empty;
  const decorations = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'mention' && node.attrs?.id === accountId) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, {class: 'rich-mention-self'}));
    }
  });
  return DecorationSet.create(doc, decorations);
}

export function selfMentionHighlight(accountId) {
  return new Plugin({
    key: selfMentionKey,
    state: {
      init: (_, {doc}) => buildSelfMentionDecorations(doc, accountId),
      apply: (tr, old) => (tr.docChanged ? buildSelfMentionDecorations(tr.doc, accountId) : old),
    },
    props: {
      decorations(state) {
        return selfMentionKey.getState(state);
      },
    },
  });
}
