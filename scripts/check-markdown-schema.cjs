// Check converted JSON with the actual ProseMirror schema, without mounting a UI.
const fs = require('node:fs');
const path = require('node:path');
const studio = path.resolve(__dirname, '../studio');
const esbuild = require(path.join(studio, 'node_modules/esbuild'));
const docs = JSON.parse(fs.readFileSync(0,'utf8'));
(async () => {
  const result = await esbuild.build({
    absWorkingDir: studio, bundle: true, write: false, platform: 'node',
    nodePaths: [path.join(studio, 'node_modules')],
    stdin: {resolveDir: studio, contents: `
      import {getSchema} from '@tiptap/core';
      import {extensions} from '../editor/web-apps/apps/richtexteditor/schema.js';
      module.exports = getSchema(extensions);
    `},
    plugins: [{name:'asset-url',setup(build){
      build.onResolve({filter:/\?url$/},args=>({path:args.path,namespace:'asset'}));
      build.onLoad({filter:/.*/,namespace:'asset'},()=>({contents:'export default ""'}));
    }}],
  });
  const mod={};
  new Function('module','require',result.outputFiles[0].text)(mod,require);
  docs.forEach((doc,i)=>{
    try {mod.exports.nodeFromJSON(doc).check()}
    catch(e){console.error('Example',Math.floor(i/2)+1,'pass',i%2,e.message,JSON.stringify(doc).slice(0,260));process.exitCode=1}
  });
})().catch(e=>{console.error(e);process.exitCode=1});
