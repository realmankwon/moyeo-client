const ID = /^[a-z0-9]{26}$/;
const { randomUUID } = require('node:crypto');
function validId(value) {
  if (!ID.test(value)) throw new Error('올바르지 않은 식별자입니다.');
  return value;
}
function normalizeServer(value) {
  const address = String(value || '').trim();
  if (!address) throw new Error('Mattermost 서버 주소를 입력해 주세요.');
  // Internal servers are commonly entered as 192.168.0.10:8065 or localhost:8065.
  const local = /^(localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[a-f\d:]+\])(?=[:/]|$)/i.test(address);
  let url;
  try { url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(address) ? address : `${local ? 'http' : 'https'}://${address}`); }
  catch { throw new Error('서버 주소를 확인해 주세요. 예: http://192.168.0.10:8065'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('http 또는 https 서버 주소를 입력해 주세요.');
  }
  return url.href.replace(/\/$/, '');
}
class MattermostClient {
  constructor(fetcher = fetch) { this.fetcher = fetcher; this.clear(); }
  clear() { this.server = ''; this.token = ''; this.me = null; this.ownedSession = false; this.mediaKey = randomUUID(); }
  async request(path, { method = 'GET', body, signal } = {}) {
    if (!this.server) throw new Error('서버에 먼저 연결해 주세요.');
    let response;
    try { response = await this.fetcher(`${this.server}/api/v4${path}`, {
      method, redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    }); } catch (error) {
      const code = error.cause?.code || error.code || '';
      if (error.name === 'TimeoutError' || error.name === 'AbortError' || code.includes('TIMEOUT')) throw new Error('서버 응답 시간이 초과되었습니다. 서버 주소와 포트, VPN 연결을 확인해 주세요.');
      if (/CERT|TLS|SSL|SELF_SIGNED/.test(code)) throw new Error('서버 인증서를 신뢰할 수 없습니다. 서버 인증서 또는 사내 인증서 설정을 확인해 주세요.');
      if (/ENOTFOUND|EAI_AGAIN/.test(code)) throw new Error('서버 이름을 찾을 수 없습니다. 서버 주소나 사내 DNS/VPN 연결을 확인해 주세요.');
      if (/ECONNREFUSED/.test(code)) throw new Error('서버가 연결을 거부했습니다. 서버 주소와 포트, Mattermost 실행 상태를 확인해 주세요.');
      throw new Error('서버에 연결할 수 없습니다. 서버 주소와 포트, 네트워크/VPN 연결을 확인해 주세요.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { const error = new Error(data.message || `서버 요청에 실패했습니다 (${response.status}).`); error.status = response.status; throw error; }
    return { data, headers: response.headers };
  }
  async connect({ server, login, password, mfa, token }) {
    this.clear();
    this.server = normalizeServer(server);
    try {
      if (token) { this.token = token.trim(); }
      else {
        const result = await this.request('/users/login', { method: 'POST', body: { login_id: login, password, ...(mfa ? { token: mfa } : {}) } });
        this.token = result.headers.get('token');
        this.ownedSession = true;
        if (!this.token) throw new Error('로그인 토큰을 받지 못했습니다. 서버 설정을 확인해 주세요.');
      }
      this.me = (await this.request('/users/me')).data;
      return this.withAvatar(this.me);
    } catch (error) { this.clear(); throw error; }
  }
  async channels() {
    return (await this.request(`/users/me/channels?page=0&per_page=200`)).data;
  }
  withAvatar(user) {
    return { ...user, avatar_url: `moyeo-media://${this.mediaKey}/avatars/${validId(user.id)}/${Math.max(0, Number(user.last_picture_update) || 0)}` };
  }
  async avatarResponse(id, signal) {
    if (!this.server || !this.token) throw new Error('서버에 먼저 연결해 주세요.');
    return this.fetcher(`${this.server}/api/v4/users/${validId(id)}/image`, {
      headers: { Authorization: `Bearer ${this.token}` }, redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000)
    });
  }
  async teams() { return (await this.request('/users/me/teams')).data; }
  async favorites() {
    const preferences = (await this.request('/users/me/preferences')).data;
    return preferences.filter(p => p.category === 'favorite_channel' && p.value === 'true').map(p => p.name);
  }
  async setFavorite(id, enabled) {
    if (!this.me) throw new Error('서버에 먼저 연결해 주세요.');
    if (typeof enabled !== 'boolean') throw new Error('즐겨찾기 설정값이 올바르지 않습니다.');
    return (await this.request('/users/me/preferences', { method: 'PUT', body: [{ user_id: this.me.id, category: 'favorite_channel', name: validId(id), value: String(enabled) }] })).data;
  }
  async users(ids) {
    if (!Array.isArray(ids) || ids.length > 200) throw new Error('사용자 요청 범위를 초과했습니다.');
    ids.forEach(validId);
    if (!ids.length) return [];
    return (await this.request('/users/ids', { method: 'POST', body: ids })).data.map(user => this.withAvatar(user));
  }
  async posts(id, before) {
    return (await this.request(`/channels/${validId(id)}/posts?per_page=60${before ? `&before=${validId(before)}` : ''}`)).data;
  }
  async searchContent(options={}) {
    const {terms,page=0,mode='posts',team='',or=false,archived=false,timeZoneOffset=0}=options;
    if(typeof terms!=='string'||!terms.trim()||terms.length>2000||!Number.isInteger(page)||page<0||page>1000||!['posts','files'].includes(mode)||typeof or!=='boolean'||typeof archived!=='boolean'||!Number.isInteger(timeZoneOffset)||Math.abs(timeZoneOffset)>86400)throw Error('검색 조건을 확인해 주세요.');
    if(team)validId(team);
    const body={terms:terms.trim(),page,per_page:60,is_or_search:or,include_deleted_channels:archived,time_zone_offset:timeZoneOffset};
    const route=team?`/teams/${team}/${mode}/search`:`/${mode}/search`;
    try{return (await this.request(route,{method:'POST',body})).data;}
    catch(error){
      if(team||![404,405,501].includes(error.status))throw error;
      const teams=await this.teams();
      if(!teams.length)throw error;
      const results=await Promise.allSettled(teams.map(item=>this.request(`/teams/${validId(item.id)}/${mode}/search`,{method:'POST',body}).then(result=>result.data)));
      const values=results.filter(result=>result.status==='fulfilled').map(result=>result.value);
      if(!values.length)throw results.find(result=>result.status==='rejected').reason;
      if(mode==='posts'){const posts=Object.assign({},...values.map(result=>result.posts||{})),matches=Object.assign({},...values.map(result=>result.matches||{}));return {posts,matches,order:Object.keys(posts).sort((a,b)=>posts[b].create_at-posts[a].create_at),partial:values.length<teams.length};}
      const infos=Object.assign({},...values.map(result=>result.file_infos||{}));return {file_infos:infos,order:Object.keys(infos).sort((a,b)=>infos[b].create_at-infos[a].create_at),partial:values.length<teams.length};
    }
  }
  async mentionUsers(channel,term='',team='') {
    validId(channel);if(team)validId(team);
    if(typeof term!=='string'||term.length>100)throw Error('추천할 계정 이름을 확인해 주세요.');
    const query=new URLSearchParams({in_channel:channel,name:term,limit:'20',...(team?{in_team:team}:{})});
    const data=(await this.request('/users/autocomplete?'+query)).data;
    return {users:(data.users||[]).map(user=>this.withAvatar(user)),out_of_channel:(data.out_of_channel||[]).map(user=>this.withAvatar(user))};
  }
  async userByUsername(name) {
    if(typeof name!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(name))throw Error('사용자 이름을 확인해 주세요.');
    const epoch=this.mediaKey,user=(await this.request('/users/username/'+encodeURIComponent(name))).data;
    if(epoch!==this.mediaKey)throw Error('계정이 변경되었습니다.');return this.withAvatar(user);
  }
  async linkPreviewImageResponse(address,signal) {
    const safe=require('../src/link-preview-data.js').address(address,this.server);if(!safe)throw Error('미리보기 이미지 주소를 확인해 주세요.');
    if(!this.server||!this.token)throw Error('서버에 먼저 연결해 주세요.');
    const origin=new URL(this.server),image=new URL(safe),proxy=origin.pathname.replace(/\/$/,'')+'/api/v4/image';
    const target=image.origin===origin.origin&&image.pathname===proxy?safe:this.server+'/api/v4/image?'+new URLSearchParams({url:safe});
    return this.fetcher(target,{headers:{Authorization:'Bearer '+this.token},redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)});
  }
  async fileInfo(id, signal) {
    const info = (await this.request(`/files/${validId(id)}/info`, {signal})).data;
    return { ...info, id, url: `moyeo-media://${this.mediaKey}/${id}/original`, thumbnail: `moyeo-media://${this.mediaKey}/${id}/thumbnail`, preview: `moyeo-media://${this.mediaKey}/${id}/preview` };
  }
  async fileResponse(id, variant = 'original', range, signal) {
    validId(id);
    if (!['original', 'thumbnail', 'preview'].includes(variant)) throw new Error('지원하지 않는 미디어 요청입니다.');
    if (!this.token || !this.server) throw new Error('서버에 먼저 연결해 주세요.');
    if (range && !/^bytes=\d*-\d*$/.test(range)) throw new Error('올바르지 않은 미디어 범위입니다.');
    const headers = { Authorization: `Bearer ${this.token}` };
    if (range) headers.Range = range;
    return this.fetcher(`${this.server}/api/v4/files/${id}${variant === 'original' ? '' : `/${variant}`}`, {
      headers, redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000)
    });
  }
  async send(id, message, fileIds = [], rootId = '') {
    if (!Array.isArray(fileIds) || fileIds.length > 10) throw new Error('한 메시지에 최대 10개 파일을 보낼 수 있습니다.');
    fileIds.forEach(validId);
    if (typeof message !== 'string' || (!message.trim() && !fileIds.length) || message.length > 16000) throw new Error('메시지 또는 첨부 파일을 입력해 주세요. 텍스트는 16,000자까지 보낼 수 있습니다.');
    return (await this.request('/posts', { method: 'POST', body: { channel_id: validId(id), message, ...(fileIds.length ? { file_ids: fileIds } : {}), ...(rootId ? { root_id: validId(rootId) } : {}) } })).data;
  }
  async post(id) { return (await this.request(`/posts/${validId(id)}`)).data; }
  async resolvePostLink(address) {
    let url; try { url = new URL(address); } catch { return null; }
    if (!this.server || url.username || url.password) return null;
    const server = new URL(this.server), base = server.pathname.replace(/\/$/, '');
    if (url.origin !== server.origin || !url.pathname.startsWith(base + '/')) return null;
    const match = /^\/(?:[^/]+\/)?pl\/([a-z0-9]{26})\/?$/.exec(url.pathname.slice(base.length));
    if (!match) return null;
    const post = await this.post(match[1]);
    if (post.delete_at) throw new Error('삭제된 메시지입니다.');
    const channelId = validId(post.channel_id);
    const [channel, before, after] = await Promise.all([
      this.request(`/channels/${channelId}`).then(result => result.data),
      this.request(`/channels/${channelId}/posts?before=${post.id}&per_page=30`).then(result => result.data),
      this.request(`/channels/${channelId}/posts?after=${post.id}&per_page=30`).then(result => result.data)
    ]);
    return { post, channel, posts: [...new Map([...Object.values(before.posts), post, ...Object.values(after.posts)].filter(item => item.channel_id === channelId && !item.delete_at).map(item => [item.id,item])).values()] };
  }
  async reactions(id) { const data = (await this.request(`/posts/${validId(id)}/reactions`)).data; if (data === null) return []; if (!Array.isArray(data)) throw new Error('반응 목록을 읽을 수 없습니다.'); return data; }
  async setReaction(id, name, enabled) {
    validId(id);
    if (!this.me) throw new Error('먼저 로그인해 주세요.');
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_+-]{1,64}$/.test(name) || typeof enabled !== 'boolean') throw new Error('올바르지 않은 이모지 반응입니다.');
    if (enabled) return (await this.request('/reactions', { method: 'POST', body: { post_id: id, user_id: this.me.id, emoji_name: name } })).data;
    return (await this.request(`/users/${validId(this.me.id)}/posts/${id}/reactions/${encodeURIComponent(name)}`, { method: 'DELETE' })).data;
  }
  async thread(id) { return (await this.request(`/posts/${validId(id)}/thread`)).data; }
  async editPost(id, message) {
    const post = await this.post(id);
    if (post.user_id !== this.me?.id) throw new Error('내 메시지만 수정할 수 있습니다.');
    if (typeof message !== 'string' || message.length > 16000 || (!message.trim() && !post.file_ids?.length)) throw new Error('수정할 내용을 입력해 주세요.');
    return (await this.request(`/posts/${validId(id)}/patch`, { method: 'PUT', body: { message } })).data;
  }
  async deletePost(id) {
    const epoch = this.mediaKey;
    const post = await this.post(id);
    if (epoch !== this.mediaKey) throw new Error('계정이 변경되었습니다.');
    if (post.user_id !== this.me?.id) throw new Error('내 메시지만 삭제할 수 있습니다.');
    return (await this.request(`/posts/${validId(id)}`, { method: 'DELETE' })).data;
  }
  postLink(id) { validId(id); if (!this.me) throw new Error('먼저 로그인해 주세요.'); return `${this.server}/_redirect/pl/${id}`; }
  async sharePost(id, channel) {
    const post = await this.post(id);
    const message = `**공유된 메시지**\n${(post.message || '(첨부 파일 메시지)').slice(0, 14000).split('\n').map(line => `> ${line}`).join('\n')}\n${post.file_ids?.length ? `첨부 ${post.file_ids.length}개는 원문에서 확인하세요.\n` : ''}[원본 메시지 보기](${this.postLink(id)})`;
    return this.send(channel, message);
  }
  async multipart(path, form) {
    if (!this.token) throw new Error('먼저 로그인해 주세요.');
    const response = await this.fetcher(`${this.server}/api/v4${path}`, { method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${this.token}` }, body: form, signal: AbortSignal.timeout(600000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || `업로드에 실패했습니다 (${response.status}).`);
    return data;
  }
  async upload(channel, name, blob) {
    const form = new FormData(); form.set('channel_id', validId(channel)); form.set('files', blob, name);
    const data = await this.multipart('/files', form);
    if (!data.file_infos?.[0]?.id) throw new Error('업로드한 파일 정보를 받지 못했습니다.');
    return data.file_infos[0];
  }
  withEmojiImage(emoji) { return { ...emoji, image_url: `moyeo-media://${this.mediaKey}/emojis/${validId(emoji.id)}` }; }
  async emojiByName(name){if(typeof name!=='string'||!(/^[a-zA-Z0-9_+-]{1,64}$/).test(name))throw Error('이모지 이름을 확인해 주세요.');const epoch=this.mediaKey,data=(await this.request('/emoji/name/'+encodeURIComponent(name))).data;if(epoch!==this.mediaKey)throw Error('계정이 변경되었습니다.');return this.withEmojiImage(data);}
  async emojiList(page = 0) {
    if (!Number.isInteger(page) || page < 0 || page > 1000) throw new Error('잘못된 이모지 페이지입니다.');
    return (await this.request(`/emoji?page=${page}&per_page=200&sort=name`)).data.map(emoji => this.withEmojiImage(emoji));
  }
  async emojiResponse(id, signal) {
    if (!this.token) throw new Error('먼저 로그인해 주세요.');
    return this.fetcher(`${this.server}/api/v4/emoji/${validId(id)}/image`, { headers: { Authorization: `Bearer ${this.token}` }, redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) });
  }
  async createEmoji(name, blob) {
    const form = new FormData(); form.set('emoji', JSON.stringify({ name, creator_id: this.me.id })); form.set('image', blob, `${name}.png`);
    return this.withEmojiImage(await this.multipart('/emoji', form));
  }
  async searchUsers(term) {
    if (typeof term !== 'string' || term.trim().length < 2) return [];
    return (await this.request('/users/search', { method: 'POST', body: { term: term.trim(), limit: 30 } })).data.map(user => this.withAvatar(user));
  }
  async direct(userId) {
    return (await this.request('/channels/direct', { method: 'POST', body: [this.me.id, validId(userId)] })).data;
  }
  async channelReadStates(ids) {
    if(!this.me)throw new Error('먼저 로그인해 주세요.');
    if(!Array.isArray(ids)||ids.length>200)throw new Error('읽음 상태 요청 범위를 초과했습니다.');
    ids.forEach(validId);const unique=[...new Set(ids)],epoch=this.mediaKey,user=this.me.id,times={};
    for(let index=0;index<unique.length;index+=4){
      if(epoch!==this.mediaKey)throw new Error('계정이 변경되었습니다.');
      await Promise.all(unique.slice(index,index+4).map(async id=>{try{const {data}=await this.request('/channels/'+id+'/members/me');if(data.channel_id===id&&data.user_id===user&&Number.isSafeInteger(data.last_viewed_at)&&data.last_viewed_at>=0)times[id]=data.last_viewed_at;}catch{/* A failed/forbidden lookup must not clear unread messages. */}}));
    }
    if(epoch!==this.mediaKey)throw new Error('계정이 변경되었습니다.');return times;
  }
  async view(id) {
    return (await this.request('/channels/members/me/view', { method: 'POST', body: { channel_id: validId(id) } })).data;
  }
  async channelMembers() {
    if (!this.me) throw new Error('먼저 로그인해 주세요.');
    const epoch = this.mediaKey, teams = await this.teams(), members = new Map();
    await Promise.all((Array.isArray(teams) ? teams : []).slice(0, 50).map(async team => {
      try {
        const data = (await this.request(`/users/me/teams/${validId(team.id)}/channels/members`)).data;
        if (!Array.isArray(data)) return;
        for (const item of data) {
          if (!ID.test(item?.channel_id)) continue;
          members.set(item.channel_id, { channel_id: item.channel_id, msg_count: Number(item.msg_count) || 0, mention_count: Number(item.mention_count) || 0, last_viewed_at: Number(item.last_viewed_at) || 0, notify_props: { desktop: String(item.notify_props?.desktop || 'default'), mark_unread: String(item.notify_props?.mark_unread || 'all') } });
        }
      } catch { /* One unavailable team must not hide the other teams' counts. */ }
    }));
    if (epoch !== this.mediaKey) throw new Error('계정이 변경되었습니다.');
    return [...members.values()];
  }
  async setChannelNotify(id, level) {
    if (!this.me) throw new Error('먼저 로그인해 주세요.');
    const levels = {
      default: { desktop: 'default', mark_unread: 'all' }, all: { desktop: 'all', mark_unread: 'all' },
      mention: { desktop: 'mention', mark_unread: 'all' }, mute: { desktop: 'none', mark_unread: 'mention' },
    };
    const values = Object.hasOwn(levels, level) ? levels[level] : null;
    if (!values) throw new Error('알림 설정값이 올바르지 않습니다.');
    await this.request(`/channels/${validId(id)}/members/${validId(this.me.id)}/notify_props`, { method: 'PUT', body: { user_id: this.me.id, channel_id: id, ...values } });
    return values;
  }
  async myStatus() { const data = (await this.request('/users/me/status')).data; return typeof data?.status === 'string' ? data.status : ''; }
  async browseChannels(team, term = '') {
    validId(team);
    if (typeof term !== 'string' || term.length > 100) throw new Error('채널 검색어를 확인해 주세요.');
    const data = term.trim()
      ? (await this.request(`/teams/${team}/channels/search`, { method: 'POST', body: { term: term.trim() } })).data
      : (await this.request(`/teams/${team}/channels?page=0&per_page=100`)).data;
    return (Array.isArray(data) ? data : []).filter(channel => channel?.type === 'O' && !channel.delete_at);
  }
  async joinChannel(id) {
    if (!this.me) throw new Error('먼저 로그인해 주세요.');
    await this.request(`/channels/${validId(id)}/members`, { method: 'POST', body: { user_id: this.me.id } });
    return (await this.request(`/channels/${id}`)).data;
  }
  async createChannel(options = {}) {
    const { team, displayName, type = 'O', purpose = '' } = options;
    validId(team);
    const title = typeof displayName === 'string' ? displayName.trim() : '';
    if (title.length < 1 || title.length > 64) throw new Error('채널 이름은 1~64자로 입력해 주세요.');
    if (!['O', 'P'].includes(type) || typeof purpose !== 'string' || purpose.length > 250) throw new Error('채널 설정을 확인해 주세요.');
    // Channel URLs only allow lowercase ASCII, so non-Latin titles get a random handle.
    const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    const name = (slug.length >= 2 ? slug + '-' : 'ch-') + randomUUID().replace(/-/g, '').slice(0, 8);
    return (await this.request('/channels', { method: 'POST', body: { team_id: team, name, display_name: title, type, purpose: purpose.trim() } })).data;
  }
  async createGroup(ids) {
    if (!this.me) throw new Error('먼저 로그인해 주세요.');
    if (!Array.isArray(ids)) throw new Error('대화 상대를 선택해 주세요.');
    const users = [...new Set([this.me.id, ...ids.map(validId)])];
    if (users.length < 3 || users.length > 8) throw new Error('그룹 대화는 나를 포함해 3~8명으로 만들 수 있습니다.');
    return (await this.request('/channels/group', { method: 'POST', body: users })).data;
  }
  async channelDetail(id) {
    validId(id);
    const epoch = this.mediaKey;
    const [channel, stats, members] = await Promise.all([
      this.request(`/channels/${id}`).then(result => result.data),
      this.request(`/channels/${id}/stats`).then(result => result.data).catch(() => ({})),
      this.request(`/channels/${id}/members?page=0&per_page=100`).then(result => result.data).catch(() => [])
    ]);
    const list = (Array.isArray(members) ? members : []).filter(item => ID.test(item?.user_id));
    const users = list.length ? await this.users(list.map(item => item.user_id)) : [];
    if (epoch !== this.mediaKey) throw new Error('계정이 변경되었습니다.');
    return { channel, count: Number(stats?.member_count) || users.length, users, admins: list.filter(item => item.scheme_admin).map(item => item.user_id) };
  }
  async addChannelMember(id, user) {
    return (await this.request(`/channels/${validId(id)}/members`, { method: 'POST', body: { user_id: validId(user) } })).data;
  }
  async leaveChannel(id) {
    if (!this.me) throw new Error('먼저 로그인해 주세요.');
    return (await this.request(`/channels/${validId(id)}/members/${validId(this.me.id)}`, { method: 'DELETE' })).data;
  }
  async patchChannel(id, values = {}) {
    const body = {};
    for (const [key, limit] of [['display_name', 64], ['header', 1024], ['purpose', 250]]) {
      if (values[key] === undefined) continue;
      if (typeof values[key] !== 'string' || values[key].length > limit) throw new Error('채널 정보를 확인해 주세요.');
      body[key] = values[key].trim();
    }
    if (body.display_name === '') throw new Error('채널 이름을 입력해 주세요.');
    return (await this.request(`/channels/${validId(id)}/patch`, { method: 'PUT', body })).data;
  }
  async savedPostIds() {
    const preferences = (await this.request('/users/me/preferences')).data;
    return (Array.isArray(preferences) ? preferences : []).filter(item => item.category === 'flagged_post' && item.value === 'true' && ID.test(item.name)).map(item => item.name);
  }
  async savedPosts() { return (await this.request('/users/me/posts/flagged?page=0&per_page=60')).data; }
  async setSavedPost(id, enabled) {
    if (!this.me) throw new Error('먼저 로그인해 주세요.');
    if (typeof enabled !== 'boolean') throw new Error('저장 상태를 확인해 주세요.');
    const body = [{ user_id: this.me.id, category: 'flagged_post', name: validId(id), value: 'true' }];
    await this.request(enabled ? '/users/me/preferences' : '/users/me/preferences/delete', { method: enabled ? 'PUT' : 'POST', body });
    return enabled;
  }
  async autocompleteCommands(team, channel, rootId, input) {
    validId(team); validId(channel); if (rootId) validId(rootId);
    if (typeof input !== 'string' || !input.startsWith('/') || input.length > 1000) throw new Error('명령어를 확인해 주세요.');
    const userInput = input.replace(/^\S+/, trigger => trigger.toLowerCase());
    const query = new URLSearchParams({ user_input: userInput, channel_id: channel });
    if (rootId) query.set('root_id', rootId);
    const path = `/teams/${team}/commands/autocomplete`;
    let data;
    try { ({ data } = await this.request(`${path}_suggestions?${query}`)); }
    catch (error) {
      if (error.status !== 404 && error.status !== 501) throw error;
      if (/\s/.test(userInput)) return [];
      ({ data } = await this.request(path));
      if (!Array.isArray(data)) throw new Error('명령어 목록을 읽을 수 없습니다.');
      data = data.filter(item => item?.auto_complete && typeof item.trigger === 'string' && `/${item.trigger}`.toLowerCase().startsWith(userInput))
        .map(item => ({ Complete: item.trigger, Suggestion: item.trigger, Hint: item.auto_complete_hint, Description: item.auto_complete_desc }));
    }
    if (!Array.isArray(data)) throw new Error('명령어 목록을 읽을 수 없습니다.');
    return data.filter(item => typeof item?.Suggestion === 'string' && item.Suggestion && typeof item.Complete === 'string' && /^[\w.-]/.test(item.Complete))
      .map(item => ({ complete: `/${item.Complete}`, label: item.Suggestion, hint: typeof item.Hint === 'string' ? item.Hint : '', description: typeof item.Description === 'string' ? item.Description : '' }));
  }
  async executeCommand(channel, command, team = '', rootId = '') {
    validId(channel); if (team) validId(team); if (rootId) validId(rootId);
    if (typeof command !== 'string' || !/^\/[^\s/]/.test(command) || command.length > 16000) throw new Error('명령어를 확인해 주세요.');
    return (await this.request('/commands/execute', { method: 'POST', body: { channel_id: channel, command, ...(team ? { team_id: team } : {}), ...(rootId ? { root_id: rootId } : {}) } })).data;
  }
  async postAction(post, action, option) {
    validId(post);
    if (typeof action !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(action)) throw new Error('버튼 정보를 확인해 주세요.');
    if (option !== undefined && (typeof option !== 'string' || option.length > 512)) throw new Error('선택값을 확인해 주세요.');
    return (await this.request(`/posts/${post}/actions/${action}`, { method: 'POST', body: option === undefined ? {} : { selected_option: option } })).data;
  }
  async disconnect() {
    try { if (this.token && this.ownedSession) await this.request('/users/logout', { method: 'POST' }); }
    finally { this.clear(); }
  }
}
module.exports = { MattermostClient, normalizeServer, validId };
