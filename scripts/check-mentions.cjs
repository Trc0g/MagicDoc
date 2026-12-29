// Invoked by TestChatMentionBrowser against local Studio and an isolated DB.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function run() {
  const { DOC_URL, LEFT } = process.env;
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  try {
    const page = await browser.newPage(), errors = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => errors.push(e.message));
    await page.context().addCookies([{ url: new URL(DOC_URL).origin + '/', name: 'test', value: LEFT }]);
    await page.goto(DOC_URL);
    const body = page.locator('.tiptap');
    const candidate = name => page.getByRole('option', { name });
    const target = candidate('协作乙');
    const toggle = page.getByLabel('发送即应通知', { exact: true });
    const card = page.locator('.rich-mention-card');
    const success = page.locator('.toast[data-tone="success"]');
    const isMentionPost = (request, notify) =>
      request.method() === 'POST' && request.url().endsWith(notify ? '/mentions' : '/mentions/access');
    const sent = (notify = true) => page.waitForResponse(r => isMentionPost(r.request(), notify));
    let notifications = 0;
    page.on('request', request => { if (isMentionPost(request, true)) notifications++; });
    const saveAndReload = async text => {
      await page.keyboard.type(' ' + text);
      await page.waitForFunction(async ([url, text]) => {
        const doc = await (await fetch(url)).json();
        return JSON.stringify(doc.content).includes(text);
      }, [DOC_URL.replace('/docs/', '/api/documents/'), text], { polling: 150 });
      await page.reload();
      await body.filter({ hasText: text }).waitFor();
    };
    await body.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' @');
    await target.waitFor();
    assert.equal(await toggle.isChecked(), false);
    await toggle.check();
    await page.keyboard.insertText('协作乙');
    await page.getByText('搜索 “协作乙”').waitFor();
    assert.equal(await toggle.isChecked(), true);
    const [optedIn] = await Promise.all([sent(), target.click()]);
    assert.equal((await optedIn.json()).queued, 1);
    await page.keyboard.type(' again @');
    await target.waitFor();
    assert.equal(await success.count(), 0);
    // Opting in for one occurrence must not notify on the next one.
    assert.equal(await toggle.isChecked(), false);
    await toggle.check();
    await page.keyboard.type('@');
    await toggle.filter({ visible: true }).waitFor();
    await page.keyboard.insertText('协作乙');
    await page.getByText('搜索 “协作乙”').waitFor();
    assert.equal(await toggle.isChecked(), false);
    const [check] = await Promise.all([sent(false), page.keyboard.press('Enter')]);
    assert.equal((await check.json()).hasAccess, true);
    assert.equal(await card.count(), 0);
    await saveAndReload('done');
    assert.equal(notifications, 1);
    const mentions = body.locator('.rich-mention');
    assert.equal(await mentions.count(), 2);
    await mentions.last().click();
    const [manual] = await Promise.all([sent(), page.locator('.rich-mention-send').click()]);
    assert.equal((await manual.json()).queued, 1);
    assert.notEqual(optedIn.request().postDataJSON().occurrence, manual.request().postDataJSON().occurrence);
    await card.waitFor({ state: 'hidden' });
    assert.equal(await success.count(), 0);

    const button = name => card.getByRole('button', { name, exact: true });
    const endOfText = async () => {
      await card.waitFor({ state: 'hidden' });
      await body.locator('p').first().click({ position: { x: 4, y: 8 } });
      await page.keyboard.press('End');
    };
    const expectGrantPrompt = async (name, action, notify = true) => {
      const [response] = await Promise.all([sent(notify), action.click()]);
      const result = await response.json();
      assert.equal(result.notificationError, 'access_required');
      assert.equal(result.canGrant, true);
      const request = response.request().postDataJSON();
      assert.ok(request.occurrence);
      assert.equal(request.grantRole, undefined);
      await card.filter({ hasText: name }).waitFor();
      assert.equal(await button('可查看').getAttribute('aria-pressed'), 'true');
      assert.equal(await toggle.isChecked(), notify);
      return request;
    };
    const insertMention = async (name, notify = true) => {
      await endOfText();
      await page.keyboard.type(' @');
      await candidate(name).waitFor();
      assert.equal(await toggle.isChecked(), false);
      if (notify) await toggle.check();
      return expectGrantPrompt(name, candidate(name), notify);
    };
    const grant = async (request, value, notify = true) => {
      if (value === 'editor') {
        await button('可编辑').click();
        assert.equal(await button('可编辑').getAttribute('aria-pressed'), 'true');
      }
      const [response] = await Promise.all([sent(notify), button(notify ? '授权并通知' : '确认授权').click()]);
      const result = await response.json();
      assert.equal(result.granted, value);
      assert.equal(result.queued ?? 0, notify ? 1 : 0);
      const posted = response.request().postDataJSON();
      assert.equal(posted.grantRole, value);
      assert.deepEqual(posted.ids, request.ids);
      assert.equal(posted.occurrence, request.occurrence);
      await card.waitFor({ state: 'hidden' });
      assert.equal(await success.count(), 0);
    };

    // Declining a grant must preserve the mention without granting or notifying.
    const cancelled = await insertMention('协作丙');
    await button('仅提及').click();
    await endOfText();
    await saveAndReload('kept');
    const existing = await expectGrantPrompt('协作丙', mentions.filter({ hasText: '协作丙' }), false);
    assert.equal(existing.occurrence, cancelled.occurrence);
    await toggle.check();
    await grant(existing, 'viewer');

    // The editable role requires an explicit choice on the newly inserted mention.
    await grant(await insertMention('协作丁'), 'editor');

    // Granting access is independent of whether the recipient gets a reminder.
    const beforeGrant = notifications;
    const silent = await insertMention('协作戊', false);
    await button('仅提及').waitFor();
    await button('可编辑').waitFor();
    await button('确认授权').waitFor();
    await toggle.check();
    await button('授权并通知').waitFor();
    await toggle.uncheck();
    await grant(silent, 'viewer', false);
    await endOfText();
    await saveAndReload('finished');
    assert.equal(await mentions.count(), 5);
    assert.equal(await mentions.filter({ hasText: '协作戊' }).count(), 1);
    assert.equal(notifications, beforeGrant);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
