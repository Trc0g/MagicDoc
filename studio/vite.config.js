import {defineConfig} from 'vite';
// The standalone Markdown canvas lives with the other editors; resolve its
// CodeMirror packages from this build so all extensions share one state class.
export default defineConfig({
  build: {rollupOptions: {input: ['index.html', 'document.html']}},
  resolve:{dedupe:['mermaid','@radix-ui/react-dropdown-menu','@radix-ui/react-popover','omml2mathml','mathml-to-latex','temml','mathml2omml','@tiptap/extension-list','@tiptap/core','@tiptap/pm','prosemirror-collab','prosemirror-state','prosemirror-transform','prosemirror-model','prosemirror-view','@tiptap/starter-kit','@tiptap/extension-table','@tiptap/extension-image','@tiptap/extension-highlight','@tiptap/extension-text-align','@tiptap/extension-text-style','docx','mammoth','fflate','react','react-dom','lucide-react','@codemirror/state','@codemirror/view','@codemirror/collab','@codemirror/commands','@codemirror/lang-markdown','@codemirror/language','@lezer/highlight','refractor','micromark','micromark-extension-gfm']}});
