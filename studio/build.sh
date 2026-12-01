#!/bin/sh
set -eu
zip -q -r public/studio-source.zip src index.html templates.py nginx.conf package.json package-lock.json public/templates public/about.html public/desktop.css public/writing-surface.css public/NOTICE public/LICENSE.txt public/LICENSE-CC.txt README.md build.sh
npm run build
