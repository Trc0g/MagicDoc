import {defineConfig} from 'vite';
// The standalone Markdown canvas lives with the other editors; resolve its
// CodeMirror packages from this build so all extensions share one state class.
export default defineConfig({resolve:{dedupe:['@radix-ui/react-popover','omml2mathml','mathml-to-latex','temml','mathml2omml','@tiptap/extension-list','@tiptap/core','@tiptap/starter-kit','@tiptap/extension-table','@tiptap/extension-image','@tiptap/extension-highlight','@tiptap/extension-text-align','@tiptap/extension-text-style','docx','mammoth','fflate','react','lucide-react','@codemirror/state','@codemirror/view','@codemirror/collab','@codemirror/commands','@codemirror/lang-markdown','@codemirror/language','@lezer/highlight','refractor','micromark','micromark-extension-gfm']}});
