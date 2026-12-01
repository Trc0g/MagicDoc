import {defineConfig} from 'vite';
// The standalone Markdown canvas lives with the other editors; resolve its
// CodeMirror packages from this build so all extensions share one state class.
export default defineConfig({resolve:{dedupe:['@codemirror/state','@codemirror/view','@codemirror/collab','@codemirror/commands','@codemirror/lang-markdown','@codemirror/language','@lezer/highlight','refractor','micromark','micromark-extension-gfm']}});
