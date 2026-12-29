// Started by TestDocumentAddressBrowser against an isolated Studio server.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { ROOT, PRIVATE_DOC, PROTECTED_DOC, CREATED_DOC, LEFT, RIGHT, CREATOR } = process.env;

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  const errors = [];
  const owner = await browser.newPage();
  const reader = await browser.newPage();
  const creator = await browser.newPage();
  const pages = [owner, reader, creator];
  const login = (page, value) => page.context().addCookies([{ url: ROOT + '/', name: 'test', value }]);
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const address = id => ROOT + '/studio/docs/' + id + '#block-target123';
  const checkTarget = async (page, id, editable) => {
    await page.locator('.rich-block-flash').filter({ hasText: '目标段落' }).waitFor();
    assert.equal(page.url(), address(id));
    assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'), String(editable));
  };
  for (const page of pages) {
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
  }
  try {
    // Follow the exact return URL produced by the login page using a test issuer session.
    await reader.goto(address(PROTECTED_DOC));
    const href = await reader.locator('a.studio-sign-in-action').getAttribute('href');
    const next = new URL(href, ROOT).searchParams.get('next');
    assert.equal(next, '/studio/docs/' + PROTECTED_DOC + '?resumeBlock=target123');
    await login(reader, RIGHT);
    await reader.goto(ROOT + next);
    await reader.getByLabel('访问密码').fill('wrong');
    await button(reader, '打开文档').click();
    await reader.getByText('访问密码不正确').waitFor();
    await reader.getByLabel('访问密码').fill('test-password');
    await button(reader, '打开文档').click();
    await checkTarget(reader, PROTECTED_DOC, true);

    await reader.goto(address(PRIVATE_DOC));
    await button(reader, '申请访问').click();
    await reader.getByText('已提交访问申请').waitFor();
    await login(owner, LEFT);
    await owner.goto(ROOT + '/studio/');
    const inbox = button(owner, '访问申请');
    await inbox.click();
    assert.equal(await owner.locator('.access-inbox a').getAttribute('href'), '/studio/docs/' + PRIVATE_DOC);
    await button(owner, '同意').click();
    await inbox.waitFor({ state: 'detached' });
    await button(reader, '重新检查权限').click();
    await checkTarget(reader, PRIVATE_DOC, false);

    // A library editor can decide requests on their own document without gaining admin controls.
    await reader.goto(address(CREATED_DOC));
    await button(reader, '申请访问').click();
    await reader.getByText('已提交访问申请').waitFor();
    await login(creator, CREATOR);
    await creator.goto(ROOT + '/studio/');
    const creatorInbox = button(creator, '访问申请');
    await creatorInbox.click();
    const list = creator.locator('.access-inbox');
    assert.equal(await list.locator('a').getAttribute('href'), '/studio/docs/' + CREATED_DOC);
    await list.getByText('申请查看').waitFor();
    await button(list, '拒绝').click();
    await creatorInbox.waitFor({ state: 'detached' });

    await button(reader, '重新检查权限').click();
    await reader.getByRole('combobox', { name: '申请权限' }).click();
    await reader.getByRole('option', { name: '申请编辑' }).click();
    await button(reader, '申请访问').click();
    await reader.getByText('已提交访问申请').waitFor();
    await creator.goto(address(CREATED_DOC));
    await button(creator, '分享').click();
    const panel = creator.locator('.md-sharing');
    await panel.locator('.md-pending').getByText('协作乙 · 申请编辑').waitFor();
    assert.equal(await button(panel, '高级权限设置').count(), 0);
    assert.equal(await panel.locator('button.md-scope-card').count(), 0);
    await button(panel, '同意').click();
    await panel.locator('.md-pending').waitFor({ state: 'detached' });
    await button(reader, '重新检查权限').click();
    await checkTarget(reader, CREATED_DOC, true);
    assert.deepEqual(errors, []);
  } catch (error) {
    for (const page of pages) console.error(page.url(), (await page.locator('body').innerText()).slice(0, 250));
    throw error;
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
