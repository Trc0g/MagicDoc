/* SPDX-License-Identifier: AGPL-3.0-only */
import {micromark} from 'micromark';
import {gfm,gfmHtml} from 'micromark-extension-gfm';

const options={extensions:[gfm()],htmlExtensions:[gfmHtml()]};
// Retain the default safe handling of raw HTML and URL protocols.
export const renderMarkdown=text=>micromark(text,options);
