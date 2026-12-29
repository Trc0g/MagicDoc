const documentPath = /^\/studio\/docs\/([a-f0-9]{32})$/;
const blockId = /^[a-zA-Z0-9_-]{4,64}$/;

export function documentId(path) {
  return documentPath.exec(path)?.[1];
}

function singleBlock(params, key) {
  const values = params.getAll(key);
  return values.length === 1 && blockId.test(values[0]) ? values[0] : '';
}

export function hashBlock(hash) {
  if (hash.startsWith('#block-')) {
    const id = hash.slice('#block-'.length);
    return blockId.test(id) ? id : '';
  }
  const params = new URLSearchParams(hash.slice(1));
  return params.get('share') ? singleBlock(params, 'block') : '';
}

export function documentFragment(block, token) {
  if (!token) return block ? '#block-' + block : '';
  const params = new URLSearchParams({ share: token });
  if (block) params.set('block', block);
  return '#' + params;
}

// Copy the canonical document path, without any login, embed or editor options.
export function blockURL(id, current = location) {
  if (!documentId(current.pathname) || typeof id !== 'string' || !blockId.test(id)) return '';
  const token = new URLSearchParams(current.hash.slice(1)).get('share');
  return current.origin + current.pathname + documentFragment(id, token);
}

// The OIDC return path cannot carry a fragment. Only the validated block ID
// travels with this particular login, so two tabs can resume independently.
export function loginDestination(current, next, resumeShare) {
  const url = new URL(next, current.origin);
  if (url.origin !== current.origin) return '/studio/';
  url.searchParams.delete('share');
  if (documentId(current.pathname) && current.pathname === url.pathname) {
    const block = hashBlock(current.hash) || singleBlock(current.searchParams, 'resumeBlock');
    if (block) url.searchParams.set('resumeBlock', block);
    else url.searchParams.delete('resumeBlock');
    if (resumeShare) url.searchParams.set('resumeShare', '1');
  }
  return url.pathname + url.search;
}

export function restoredDocumentURL(current, token) {
  const url = new URL(current);
  if (!documentId(url.pathname)) return url;
  const block = hashBlock(url.hash) || singleBlock(url.searchParams, 'resumeBlock');
  url.searchParams.delete('resumeShare');
  url.searchParams.delete('resumeBlock');
  url.hash = documentFragment(block, token);
  return url;
}
