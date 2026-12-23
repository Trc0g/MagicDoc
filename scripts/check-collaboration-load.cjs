// Run via TestCollaborationLoad. No credentials or documents from a deployment.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {DOC_URL:url, KIND:kind, TEST_COOKIES} = process.env;
const cookies = JSON.parse(TEST_COOKIES);
const rich = kind === 'rich';
const root = rich ? '.tiptap' : '.cm-content';
const row = rich ? '.tiptap > p' : '.cm-content > .cm-line';
const keys = 'abcdefghijkl';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function stats(values) {
  values.sort((a,b) => a-b);
  const at = q => values[Math.ceil(values.length*q)-1];
  return {count:values.length, p50:at(.5), p95:at(.95), max:at(1)};
}

async function run() {
  const browser = await chromium.launch({channel:'chrome', args:['--no-proxy-server',
    '--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
  const pages = [], errors = [];
  try {
    for (const [i, value] of cookies.entries()) {
      const p = await browser.newPage();
      pages.push(p);
      p.on('pageerror', error => errors.push(error.message));
      await p.context().addCookies([{name:'test',value,url:new URL(url).origin+'/'}]);
      await p.goto(url);
      await p.locator(row).nth(i).waitFor();
      await p.evaluate(root => {
        window.lines = () => {
          const node = document.querySelector(root).cloneNode(true);
          node.querySelectorAll('.rich-peer-caret,.md-peer-caret').forEach(el => el.remove());
          return Array.from(node.children, el => el.textContent);
        };
        window.samples = [];
        let previous = '';
        setInterval(() => {
          const lines = window.lines(), now = Date.now(), key = lines.join('\n');
          if (previous !== key) window.samples.push([now,lines]);
          previous = key;
        },25);
      },root);
    }
    for (const [i,p] of pages.entries()) {
      await p.bringToFront();
      await p.locator(row).nth(i).click();
      await p.keyboard.press('End');
    }
    await Promise.all(pages.map(p => p.keyboard.press('z')));
    const check = async suffix => Promise.all(pages.map(p => p.waitForFunction(({count,suffix}) =>
      lines().length === count && lines().every((s,i) => s === i+'..z'+suffix), {count:pages.length,suffix})));
    await check('');
    await sleep(700);
    const start = Date.now(), times = pages.map(() => []);
    for (let j=0; j<keys.length; j++) {
      await sleep(Math.max(0,start+500*j-Date.now()));
      await Promise.all(pages.map((p,i) => {
        times[i].push(Date.now());
        return p.keyboard.press(keys[j]);
      }));
    }
    await check(keys);
    await sleep(100);
    const local = [], peer = [];
    for (const [i,p] of pages.entries()) {
      const samples = await p.evaluate(() => window.samples);
      for (const [source, stamps] of times.entries()) {
        for (const [j,time] of stamps.entries()) {
          const sample = samples.find(([,lines]) => lines[source]?.includes(keys[j]));
          assert(sample, 'missing keystroke');
          (i === source ? local : peer).push(sample[0]-time);
        }
      }
    }
    await pages[0].reload();
    await pages[0].locator(row).last().waitFor();
    const persisted = await pages[0].locator(root).evaluate(node => {
      const copy = node.cloneNode(true);
      copy.querySelectorAll('.rich-peer-caret,.md-peer-caret').forEach(el => el.remove());
      return Array.from(copy.children, el => el.textContent);
    });
    assert.deepEqual(persisted,pages.map((_,i) => i+'..z'+keys));
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({kind,users:pages.length,local:stats(local),peer:stats(peer)}));
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
