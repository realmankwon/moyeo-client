const { validId } = require('./client.cjs');
const semver = require('semver');

const routes = Object.freeze({ incoming: '/hooks/incoming', outgoing: '/hooks/outgoing', commands: '/commands', bots: '/bots' });
const pageSize = 40;
const teamPermissions = {
  incoming: ['EnableIncomingWebhooks', 'manage_own_incoming_webhooks', 'manage_incoming_webhooks'],
  outgoing: ['EnableOutgoingWebhooks', 'manage_own_outgoing_webhooks', 'manage_outgoing_webhooks'],
  commands: ['EnableCommands', 'manage_own_slash_commands', 'manage_slash_commands'],
};

async function integrationAccess(client) {
  if (!client.me) throw Error('먼저 로그인해 주세요.');
  const id = validId(client.me.id), epoch = client.mediaKey;
  const request = path => client.request(path).then(result => result.data);
  const [user, members, config] = await Promise.all([
    request('/users/me'), request(`/users/${id}/teams/members`), request('/config/client?format=old'),
  ]);
  if (epoch !== client.mediaKey || user?.id !== id) throw Error('계정이 변경되었습니다. 다시 시도해 주세요.');
  if (!Array.isArray(members) || !config || typeof config !== 'object') throw Error('통합 관리 권한을 확인할 수 없습니다.');
  const activeMemberships = members.filter(member => member?.user_id === id && !member.delete_at);
  const names = roles => typeof roles === 'string' ? roles.split(/\s+/).filter(Boolean) : [];
  const systemRoles = names(user.roles);
  const roleNames = [...new Set([...systemRoles, ...activeMemberships.flatMap(member => names(member.roles))])];
  const roles = roleNames.length ? (await client.request('/roles/names', { method: 'POST', body: roleNames })).data : [];
  if (epoch !== client.mediaKey) throw Error('계정이 변경되었습니다. 다시 시도해 주세요.');
  if (!Array.isArray(roles)) throw Error('통합 관리 권한을 확인할 수 없습니다.');
  const permissions = new Map(roles.filter(role => role && !role.delete_at && Array.isArray(role.permissions)).map(role => [role.name, role.permissions]));
  const system = new Set(systemRoles.flatMap(role => permissions.get(role) || []));
  const enabled = name => config[name] === 'true' || config[name] === true;
  // Mattermost 11.2 renamed the three permissions for managing one's own integrations.
  const version = semver.coerce(config.Version);
  const legacy = version && semver.lt(version, '11.2.0');
  const teams = { incoming: [], outgoing: [], commands: [] };
  for (const member of activeMemberships) {
    const allowed = new Set([...system, ...names(member.roles).flatMap(role => permissions.get(role) || [])]);
    for (const [kind, [setting, currentPermission, legacyPermission]] of Object.entries(teamPermissions)) {
      if (enabled(setting) && allowed.has(legacy ? legacyPermission : currentPermission) && (kind !== 'commands' || allowed.has('view_team'))) {
        teams[kind].push(validId(member.team_id));
      }
    }
  }
  const botCreate = enabled('EnableBotAccountCreation') && system.has('create_bot');
  const botManage = system.has('manage_bots') || system.has('manage_others_bots');
  const bots = (system.has('read_bots') || system.has('read_others_bots')) && (botCreate || botManage);
  return { teams, bots, botCreate, botManage };
}
const text = (value, limit, required = false) => {
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) throw Error('입력한 항목을 확인해 주세요.');
  return value.trim();
};
const url = value => {
  const address = text(value, 2048, true);
  let parsed;
  try { parsed = new URL(address); } catch { throw Error('HTTP 또는 HTTPS 주소를 입력해 주세요.'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) throw Error('HTTP 또는 HTTPS 주소를 확인해 주세요.');
  return address;
};
const optionalUrl = value => value ? url(value) : '';
const lines = (value, split) => [...new Set(text(value, 10000).split(split).map(item => item.trim()).filter(Boolean))];

function settings(kind, values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('통합 설정을 확인해 주세요.');
  const details = { display_name: text(values.display_name, 128), description: text(values.description, 1024) };
  if (kind === 'bots') return { ...details, username: text(values.username, 64, true) };
  const appearance = { username: text(values.username ?? '', 64), icon_url: optionalUrl(values.icon_url) };
  if (kind === 'incoming') return { ...details, ...appearance, channel_id: validId(values.channel_id), channel_locked: values.channel_locked === true };
  if (kind === 'commands') {
    const trigger = text(values.trigger, 128, true).toLowerCase();
    if (!/^[\w.-][\w./-]*$/.test(trigger) || !['P', 'G'].includes(values.method)) throw Error('실행 키워드와 요청 방식을 확인해 주세요.');
    return { ...details, ...appearance, trigger, method: values.method, url: url(values.url),
      auto_complete: values.auto_complete === true, auto_complete_hint: text(values.auto_complete_hint ?? '', 1024),
      auto_complete_desc: text(values.auto_complete_desc ?? '', 1024) };
  }
  const channelId = values.channel_id ? validId(values.channel_id) : '';
  const triggerWords = lines(values.trigger_words, /[\n,]+/);
  const callbackUrls = lines(values.callback_urls, /\r?\n/).map(url);
  if (!details.display_name || !callbackUrls.length || (!channelId && !triggerWords.length)) throw Error('표시 이름과 콜백 주소를 입력하고, 채널이나 실행 키워드를 지정해 주세요.');
  if (!['application/json', 'application/x-www-form-urlencoded'].includes(values.content_type) || ![0, 1].includes(values.trigger_when)) throw Error('콘텐츠 유형과 실행 조건을 확인해 주세요.');
  return { ...details, ...appearance, channel_id: channelId, trigger_words: triggerWords, trigger_when: values.trigger_when,
    callback_urls: callbackUrls, content_type: values.content_type };
}

function publicItem(kind, item) {
  const keys = ['display_name', 'description', 'username', 'icon_url', 'team_id', 'channel_id', 'channel_locked', 'trigger', 'method',
    'url', 'auto_complete', 'auto_complete_hint', 'auto_complete_desc', 'trigger_words', 'trigger_when', 'callback_urls', 'content_type', 'delete_at'];
  const values = Object.fromEntries(keys.filter(key => Object.hasOwn(item, key)).map(key => [key, item[key]]));
  return { ...values, id: validId(kind === 'bots' ? item.user_id : item.id) };
}

async function manageIntegration(client, kind, action, params = {}) {
  if (!client.me) throw Error('먼저 로그인해 주세요.');
  if (!Object.hasOwn(routes, kind)) throw Error('통합 항목을 확인해 주세요.');
  const base = routes[kind], epoch = client.mediaKey;
  const request = async (path, options) => {
    if (epoch !== client.mediaKey) throw Error('계정이 변경되었습니다. 다시 시도해 주세요.');
    const { data } = await client.request(path, options);
    if (epoch !== client.mediaKey) throw Error('계정이 변경되었습니다. 다시 시도해 주세요.');
    return data;
  };
  const { id, team, page = 0, values } = params;
  if (action === 'list') {
    if (!Number.isInteger(page) || page < 0 || page > 10000) throw Error('목록 페이지를 확인해 주세요.');
    const query = new URLSearchParams({ page, per_page: pageSize });
    if (kind === 'bots') query.set('include_deleted', 'true');
    else query.set('team_id', validId(team));
    if (kind === 'commands') query.set('custom_only', 'true');
    const items = await request(`${base}?${query}`) ?? [];
    if (!Array.isArray(items)) throw Error('서버에서 통합 목록을 읽을 수 없습니다.');
    return { items: items.map(item => publicItem(kind, item)), more: kind !== 'commands' && items.length === pageSize };
  }
  if (action === 'save') {
    const body = settings(kind, values);
    const path = id ? `${base}/${validId(id)}` : base;
    if (kind === 'commands' || kind === 'outgoing') body.team_id = validId(team);
    if (id && kind !== 'bots') body.id = id;
    const saved = await request(path, { method: id ? 'PUT' : 'POST', body });
    return publicItem(kind, saved);
  }
  const path = `${base}/${validId(id)}`;
  if (action === 'remove' && kind !== 'bots') {
    await request(path, { method: 'DELETE' });
    return;
  }
  if (kind !== 'bots' && (action === 'secret' || (action === 'rotate' && kind !== 'incoming'))) {
    const data = action === 'rotate' ? await request(`${path}/regen_token`, { method: kind === 'commands' ? 'PUT' : 'POST' }) : await request(path);
    if (kind === 'incoming') return `${client.server}/hooks/${validId(data.id)}`;
    if (typeof data?.token !== 'string' || !data.token) throw Error('서버에서 토큰을 확인할 수 없습니다.');
    return data.token;
  }
  if (kind === 'bots' && ['enable', 'disable'].includes(action)) {
    await request(`${path}/${action}`, { method: 'POST' });
    return;
  }
  if (kind === 'bots' && ['listTokens', 'createToken', 'revokeToken'].includes(action)) {
    const bot = await request(`${path}?include_deleted=true`);
    if (bot?.user_id !== id) throw Error('봇 계정을 확인할 수 없습니다.');
    const tokenPath = `/users/${id}/tokens`;
    if (action === 'listTokens') {
      const items = await request(`${tokenPath}?page=0&per_page=200`) ?? [];
      if (!Array.isArray(items)) throw Error('서버에서 봇 토큰 목록을 읽을 수 없습니다.');
      return items.filter(item => item.user_id === id).map(item => ({ id: validId(item.id), description: item.description, active: item.is_active === true }));
    }
    if (action === 'createToken') {
      const body = { description: text(values?.description, 255, true) };
      if (Buffer.byteLength(body.description, 'utf8') > 255) throw Error('토큰 설명은 UTF-8 기준 255바이트 이하여야 합니다.');
      if (values.days != null) {
        if (!Number.isInteger(values.days) || values.days < 1 || values.days > 36500) throw Error('토큰 만료 기간을 확인해 주세요.');
        body.expires_at = Date.now() + values.days * 86400000;
      }
      const token = await request(tokenPath, { method: 'POST', body });
      if (token?.user_id !== id || typeof token.token !== 'string' || !token.token) throw Error('발급된 봇 토큰을 확인할 수 없습니다.');
      return token.token;
    }
    const tokenId = validId(values?.tokenId);
    const token = await request(`/users/tokens/${tokenId}`);
    if (token?.user_id !== id || token.id !== tokenId) throw Error('선택한 봇의 토큰만 폐기할 수 있습니다.');
    await request('/users/tokens/revoke', { method: 'POST', body: { token_id: tokenId } });
    return;
  }
  throw Error('지원하지 않는 통합 관리 작업입니다.');
}

module.exports = { integrationAccess, manageIntegration };
