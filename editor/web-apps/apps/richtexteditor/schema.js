import {Mark} from '@tiptap/core';
import {TaskItem,TaskList} from '@tiptap/extension-list';
import {ParagraphLayout,Formula,Callout,Contents,PageDivider,LayoutColumns,LayoutColumn} from './blocks';
import StarterKit from '@tiptap/starter-kit';
import {TableKit} from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import {TextStyleKit} from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';

const verticalMarks = ['sup', 'sub'].map(tag => Mark.create({
  name: tag, excludes: tag === 'sup' ? 'sub' : 'sup',
  parseHTML: () => [{tag}], renderHTML: () => [tag, 0],
}));

export const extensions = [
  ...verticalMarks, ParagraphLayout, Formula, Callout, Contents, PageDivider, LayoutColumns, LayoutColumn, TaskList, TaskItem.configure({nested:true}),
  StarterKit.configure({link: {openOnClick: false}, trailingNode: false}),
  TextStyleKit, Highlight.configure({multicolor: true}),
  TextAlign.configure({types: ['heading', 'paragraph']}),
  TableKit, Image.configure({inline: true, allowBase64: true}),
];
