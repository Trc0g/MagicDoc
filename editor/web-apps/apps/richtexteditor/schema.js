import {Diagrams} from './diagram';
import {Plugin} from '@tiptap/pm/state';
import {Decoration, DecorationSet} from '@tiptap/pm/view';
import {Extension, Mark} from '@tiptap/core';
import {TaskItem,TaskList} from '@tiptap/extension-list';
import {BlockMeta,ParagraphLayout,Formula,Callout,Contents,PageDivider,LayoutColumns,LayoutColumn,Toggle,ToggleSummary,ToggleBody,EnhancedCodeBlock,FileCard} from './blocks';
import {ImageBlock} from './image-block';
import {Mention} from './mention';
import StarterKit from '@tiptap/starter-kit';
import {TableKit, TableView} from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import { storedImage } from './media';
import TextAlign from '@tiptap/extension-text-align';
import {TextStyleKit} from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';

const verticalMarks = ['sup', 'sub'].map(tag => Mark.create({
  name: tag, excludes: tag === 'sup' ? 'sub' : 'sup',
  parseHTML: () => [{tag}], renderHTML: () => [tag, 0],
}));

// Tiptap sets the new col style but leaves the previous width or min-width in place.
class DocumentTableView extends TableView {
  update(node) {
    if (!super.update(node)) return false;
    let index = 0;
    node.firstChild?.forEach(cell => {
      for (let col = 0; col < cell.attrs.colspan; col++) {
        this.colgroup.children[index++].style.removeProperty(cell.attrs.colwidth?.[col] ? 'min-width' : 'width');
      }
    });
    return true;
  }
}

const tableCaretHint = Extension.create({
  name:'tableCaretHint',
  addProseMirrorPlugins() {
    return [new Plugin({props:{decorations(state) {
      const {empty, $from} = state.selection;
      if (!empty || $from.depth < 2 || $from.parent.content.size) return null;
      const cell = $from.node(-1);
      if (!['cell','header_cell'].includes(cell.type.spec.tableRole) || cell.childCount !== 1) return null;
      return DecorationSet.create(state.doc, [Decoration.node($from.before(-1), $from.after(-1), {class:'table-caret-hint'})]);
    }}})];
  },
});

export const extensions = [
  tableCaretHint, Diagrams,
  ...verticalMarks, BlockMeta, ParagraphLayout, Formula, Mention, Callout, Contents, PageDivider, LayoutColumns, LayoutColumn, Toggle, ToggleSummary, ToggleBody, ImageBlock, FileCard, EnhancedCodeBlock, TaskList, TaskItem.configure({nested:true}),
  StarterKit.configure({codeBlock: false, link: {openOnClick: false}, trailingNode: false}),
  TextStyleKit, Highlight.configure({multicolor: true}),
  TextAlign.configure({types: ['heading', 'paragraph']}),
  TableKit.configure({table:{resizable:true,cellMinWidth:25,View:DocumentTableView}}), Image.extend({
    renderHTML({HTMLAttributes: attrs}) {
      const src = attrs.src;
      if (!storedImage.test(src)) return ['img', attrs];
      return ['img', {...attrs, loading:'lazy', decoding:'async', srcset:src+'?thumbnail=1'}];
    },
  }).configure({inline: true, allowBase64: true}),
];
