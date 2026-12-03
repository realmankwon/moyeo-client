function httpsAddress(value) {
  if (typeof value !== 'string' || value.length > 2048) throw Error('HTTPS 주소를 확인해 주세요.');
  let url;
  try { url = new URL(value); } catch { throw Error('HTTPS 주소를 확인해 주세요.'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('HTTPS 주소를 확인해 주세요.');
  return url.href;
}

function validateTools(tools) {
  if (!Array.isArray(tools) || tools.length > 20) throw Error('도구는 최대 20개까지 등록할 수 있습니다.');
  const sources = new Set();
  return tools.map(tool => {
    const name = typeof tool?.name === 'string' ? tool.name.trim() : '';
    if (!name || name.length > 60) throw Error('도구 이름을 확인해 주세요.');
    const url = httpsAddress(tool.url);
    const source = tool.source ? httpsAddress(tool.source) : '';
    if (source && sources.has(source)) throw Error('같은 알림 링크를 두 번 등록할 수 없습니다.');
    if (source) sources.add(source);
    return { name, url, source };
  });
}

function resolveToolLink(address, tools) {
  return tools.find(tool => tool.source === address)?.url || address;
}

module.exports = { httpsAddress, validateTools, resolveToolLink };
