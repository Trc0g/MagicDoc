#!/bin/sh
set -eu
rm -f public/studio-source.zip
zip -q -r public/studio-source.zip src server index.html nginx.conf package.json package-lock.json public/templates public/about.html public/appearance.js public/desktop.css public/writing-surface.css public/jiying-logo.webp public/NOTICE public/LICENSE.txt public/LICENSE-CC.txt README.md build.sh
npm run build
