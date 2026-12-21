// Studio normally mounts DocsAPI directly. The recovery path still hosts it
// inside /example/editor, so locate the SDK frame after the shell has mounted.
module.exports = async function officeFrame(page) {
  const frame = page.locator('iframe[name="frameEditor"], iframe[title="Office 编辑器"]').first();
  await frame.waitFor({ state: 'attached' });
  const outer = await frame.getAttribute('name') === 'frameEditor' ? page : page.frameLocator('iframe[title="Office 编辑器"]');
  return outer.frameLocator('iframe[name="frameEditor"]');
};
