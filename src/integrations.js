const integrations = (() => {
  const labels = { incoming: '들어오는 웹훅', outgoing: '나가는 웹훅', commands: '슬래시 명령어', bots: '봇 계정' };
  const clean = error => error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const availableKinds = access => Object.keys(labels).filter(kind => kind === 'bots' ? access?.bots : access?.teams?.[kind]?.length);

  function open(access) {
    const dialog = $('#integrations-dialog');
    const kinds = availableKinds(access);
    if (dialog.open || !state.me || state.demo || !kinds.length) return;
    const epoch = state.generation;
    let kind = kinds[0], team = state.channels.find(channel => channel.id === state.selected)?.team_id || '';
    let page = 0, items = [], secret = '', busy = false;
    dialog.innerHTML = `<div class="dialog-head"><h2 id="integrations-title">통합 관리</h2><button type="button" class="icon-btn" id="integrations-close" aria-label="통합 관리 닫기">${icon('close')}</button></div>
      <fieldset class="integration-controls"><nav class="integration-tabs" aria-label="통합 종류">${kinds.map(key => `<button type="button" class="secondary" data-integration-tab="${key}">${labels[key]}</button>`).join('')}</nav>
      <label id="integration-team-field">팀 <select id="integration-team"></select></label>
      <div id="integration-content"></div><div id="integration-secret" class="integration-secret" hidden></div></fieldset>
      <p id="integration-status" class="account-status" role="status" aria-live="polite"></p>`;
    const controls = $('.integration-controls', dialog), content = $('#integration-content', dialog), status = $('#integration-status', dialog);
    const teamSelect = $('#integration-team', dialog), secretPanel = $('#integration-secret', dialog);
    const alive = () => controls.isConnected && dialog.open && epoch === state.generation;
    const call = (action, details = {}) => api.manageIntegration(kind, action, { team, ...details });
    const clearSecret = () => { secret = ''; secretPanel.replaceChildren(); secretPanel.hidden = true; };
    $('#integrations-close', dialog).onclick = () => dialog.close();
    dialog.onclose = () => { clearSecret(); if (controls.isConnected && !dialog.open) dialog.replaceChildren(); };

    async function run(task, result = '') {
      if (busy || !alive()) return;
      busy = controls.disabled = true;
      status.textContent = '';
      try { await task(); if (alive()) status.textContent = result; }
      catch (error) { if (alive()) status.textContent = clean(error); }
      finally { busy = controls.disabled = false; }
    }

    function reveal(value, label) {
      if (!alive()) return;
      secret = value;
      secretPanel.innerHTML = `<label class="account-field"><span>${esc(label)}</span><input type="password" readonly autocomplete="off"></label>
        <div class="integration-actions"><button type="button" class="secondary" data-int-secret="show">값 표시</button><button type="button" class="secondary" data-int-secret="copy">복사</button><button type="button" class="text-btn" data-int-secret="close">닫기</button></div>`;
      $('input', secretPanel).value = value;
      secretPanel.hidden = false;
      secretPanel.scrollIntoView({ block: 'nearest' });
    }

    function name(item) { return (kind === 'commands' && item.trigger ? '/' + item.trigger : item.display_name || item.username) || labels[kind]; }
    function buttons(actions) { return actions.map(([action, label]) => `<button type="button" class="secondary${['remove','disable','revoke'].includes(action) ? ' danger' : ''}" data-int-action="${action}">${label}</button>`).join(''); }
    async function load(at = 0) {
      clearSecret();
      controls.querySelectorAll('[data-integration-tab]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.integrationTab === kind)));
      const botTab = kind === 'bots';
      $('#integration-team-field', dialog).hidden = botTab;
      if (!botTab) {
        const teamIds = access.teams[kind];
        if (!teamIds.includes(team)) team = teamIds[0];
        teamSelect.innerHTML = teamIds.map(id => `<option value="${esc(id)}">${esc(state.teams[id]?.display_name || state.teams[id]?.name || id)}</option>`).join('');
        teamSelect.value = team;
      }
      content.innerHTML = '<p class="scope-note">불러오는 중…</p>';
      if (kind !== 'bots' && !team) { content.textContent = '가입한 팀이 없습니다.'; return; }
      let result;
      try { result = await call('list', { page: at }); }
      catch (error) { if (alive()) content.replaceChildren(); throw error; }
      if (!alive()) return;
      page = at; items = result.items;
      if (page && !items.length) return load(page - 1);
      content.innerHTML = `<div class="integration-list-heading"><h3>${labels[kind]}</h3>${buttons([...(botTab && !access.botCreate ? [] : [['add','추가']]),['refresh','새로고침']])}</div>
        ${items.map((item, index) => `<article class="integration-row" data-int-row="${index}"><div><strong>${esc(name(item))}</strong>
        <small>${esc(kind === 'commands' ? (item.auto_complete ? '자동완성 켜짐' : '자동완성 꺼짐') : kind === 'bots' ? (item.delete_at ? '비활성' : '활성') : state.channels.find(channel => channel.id === item.channel_id)?.display_name || '')}</small>
        ${item.description ? `<p>${esc(item.description)}</p>` : ''}</div><div class="integration-actions">${buttons(kind === 'bots' ?
        (access.botManage ? [['edit','수정'],['tokens','토큰 관리'],item.delete_at ? ['enable','활성화'] : ['disable','비활성화']] : []) :
        [['edit','수정'],['secret',kind === 'incoming' ? '웹훅 주소' : '토큰 보기'],...(kind === 'incoming' ? [] : [['rotate','토큰 재생성']]),['remove','삭제']])}</div></article>`).join('') || '<p class="scope-note">등록된 항목이 없습니다.</p>'}
        ${page || result.more ? `<div class="integration-actions integration-pagination">${buttons([...(page ? [['prev','이전']] : []), ...(result.more ? [['next','다음']] : [])])}</div>` : ''}`;
    }

    function edit(item = {}) {
      clearSecret();
      const input = (key, label, attributes = '') => `<label class="account-field"><span>${label}</span><input name="${key}" ${attributes} value="${esc(item[key])}"></label>`;
      const area = (key, label) => `<label class="account-field"><span>${label}</span><textarea name="${key}" rows="3" maxlength="10000">${esc(Array.isArray(item[key]) ? item[key].join('\n') : item[key])}</textarea></label>`;
      const select = (key, label, options, fallback = '') => `<label class="account-field"><span>${label}</span><select name="${key}" ${kind === 'incoming' && key === 'channel_id' ? 'required' : ''}>${options.map(([value, title]) => `<option value="${esc(value)}" ${String(item[key] ?? fallback) === String(value) ? 'selected' : ''}>${esc(title)}</option>`).join('')}</select></label>`;
      const checkbox = (key, label, fallback = false) => `<label class="integration-check"><input type="checkbox" name="${key}" ${(item[key] ?? fallback) ? 'checked' : ''}> ${label}</label>`;
      const channels = state.channels.filter(channel => channel.team_id === team && (channel.type === 'O' || (kind === 'incoming' && channel.type === 'P')));
      const channelChoices = [['', kind === 'outgoing' ? '팀의 전체 공개 채널' : '채널 선택'], ...channels.map(channel => [channel.id, channel.display_name || channel.name])];
      if (item.channel_id && !channels.some(channel => channel.id === item.channel_id)) channelChoices.push([item.channel_id, '기존 채널']);
      const appearance = input('username','메시지 표시 이름','maxlength="64"') + input('icon_url','아이콘 주소','type="url" maxlength="2048"');
      let fields = input('display_name','표시 이름',kind === 'outgoing' ? 'maxlength="128" required' : 'maxlength="128"') + input('description','설명','maxlength="1024"');
      if (kind === 'incoming') fields += select('channel_id','수신 채널',channelChoices) + checkbox('channel_locked','이 채널에만 메시지 게시',true) + appearance;
      if (kind === 'outgoing') fields += select('channel_id','대상 공개 채널',channelChoices) + area('trigger_words','실행 키워드 · 한 줄에 하나') +
        select('trigger_when','실행 조건',[[0,'첫 단어가 키워드와 일치'],[1,'첫 단어가 키워드로 시작']],0) + area('callback_urls','콜백 주소 · 한 줄에 하나') +
        select('content_type','콘텐츠 유형',[['application/x-www-form-urlencoded','application/x-www-form-urlencoded'],['application/json','application/json']], 'application/x-www-form-urlencoded') + appearance;
      if (kind === 'commands') fields += input('trigger','실행 키워드 · 슬래시 제외','placeholder="cowork" maxlength="128" required') + input('url','콜백 주소','type="url" maxlength="2048" required') +
        select('method','요청 방식',[['P','POST'],['G','GET']], 'P') + checkbox('auto_complete','채팅창 자동완성에 표시',true) +
        input('auto_complete_hint','자동완성 사용법','placeholder="[your request]" maxlength="1024"') + input('auto_complete_desc','자동완성 설명','maxlength="1024"') + appearance;
      if (kind === 'bots') fields = input('username','봇 사용자 이름','maxlength="64" required') + fields;
      content.innerHTML = `<h3>${item.id ? '수정' : '추가'} · ${labels[kind]}</h3><form id="integration-form">${fields}<div class="integration-actions"><button type="submit" class="primary">서버에 저장</button>${buttons([['back','목록으로']])}</div></form>`;
      $('#integration-form', content).onsubmit = event => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.currentTarget));
        if (kind === 'incoming') values.channel_locked = values.channel_locked === 'on';
        if (kind === 'commands') values.auto_complete = values.auto_complete === 'on';
        if (kind === 'outgoing') values.trigger_when = Number(values.trigger_when);
        run(async () => {
          const saved = await call('save', { id: item.id, values });
          if (!alive()) return;
          await load(page);
          if (!item.id && kind === 'incoming' && alive()) reveal(await call('secret', { id: saved.id }), '웹훅 주소');
        }, 'Mattermost 서버에 저장했습니다.');
      };
      $('input, select', content)?.focus();
    }

    async function botTokens(item) {
      clearSecret();
      const tokens = await call('listTokens', { id: item.id });
      if (!alive()) return;
      content.innerHTML = `<h3>${esc(name(item))} · 토큰 관리</h3><form id="integration-token-form">
        <label class="account-field"><span>토큰 설명</span><input name="description" maxlength="255" required></label>
        <label class="account-field"><span>만료 기간 (일)</span><input name="days" type="number" min="1" max="36500" step="1"></label>
        <div class="integration-actions"><button type="submit" class="primary">토큰 발급</button>${buttons([['back','목록으로']])}</div></form>
        ${tokens.map((token,index) => `<article class="integration-row" data-int-token-index="${index}"><div><strong>${esc(token.description)}</strong><small>${token.active ? '활성' : '비활성'}</small></div>${buttons([['revoke','폐기']])}</article>`).join('') || '<p class="scope-note">발급한 토큰이 없습니다.</p>'}`;
      $('#integration-token-form', content).onsubmit = event => {
        event.preventDefault();
        const { description, days } = event.currentTarget.elements;
        run(async () => {
          const token = await call('createToken', { id: item.id, values: { description: description.value, days: days.value ? days.valueAsNumber : null } });
          if (!alive()) return;
          // Reveal even if refreshing the list fails. The server returns a PAT only at creation.
          try { await botTokens(item); } finally { reveal(token, '발급된 봇 액세스 토큰'); }
        }, '봇 토큰을 발급했습니다. 이 값은 발급 직후에만 확인할 수 있습니다.');
      };
      content.querySelectorAll('[data-int-token-index] button').forEach(button => button.onclick = () => {
        const token = tokens[Number(button.closest('[data-int-token-index]').dataset.intTokenIndex)];
        if (busy || !token || !window.confirm('토큰을 폐기하면 이 토큰을 사용하는 연결이 끊깁니다. 폐기할까요?')) return;
        run(async () => { await call('revokeToken', { id: item.id, values: { tokenId: token.id } }); if (alive()) await botTokens(item); }, '토큰을 폐기했습니다.');
      });
    }

    controls.addEventListener('click', event => {
      if (busy) return;
      const tab = event.target.closest('[data-integration-tab]');
      if (tab) { kind = tab.dataset.integrationTab; run(() => load()); return; }
      const button = event.target.closest('[data-int-action],[data-int-secret]');
      if (!button) return;
      if (button.dataset.intSecret === 'close') { clearSecret(); return; }
      if (button.dataset.intSecret === 'copy') { run(() => api.copyText(secret), '클립보드에 복사했습니다.'); return; }
      if (button.dataset.intSecret === 'show') {
        const value = $('input', secretPanel);
        value.type = value.type === 'password' ? 'text' : 'password';
        button.textContent = value.type === 'password' ? '값 표시' : '값 숨기기';
        return;
      }
      const action = button.dataset.intAction;
      if (action === 'add') { edit(); return; }
      if (['back','refresh','prev','next'].includes(action)) { run(() => load(page + ({ prev: -1, next: 1 }[action] || 0))); return; }
      const item = items[Number(button.closest('[data-int-row]')?.dataset.intRow)];
      if (!item) return;
      if (action === 'edit') { edit(item); return; }
      if (action === 'tokens') { run(() => botTokens(item)); return; }
      if (action === 'secret') { clearSecret(); run(async () => reveal(await call('secret', { id: item.id }), kind === 'incoming' ? '웹훅 주소' : '연동 토큰')); return; }
      const confirmation = { remove: '삭제하면 연동을 계속 사용할 수 없습니다. 삭제할까요?', rotate: '재생성하면 기존 토큰을 사용할 수 없습니다. 계속할까요?', disable: '봇을 비활성화할까요?' }[action];
      if (confirmation && !window.confirm(confirmation)) return;
      clearSecret();
      run(async () => {
        const value = await call(action, { id: item.id });
        if (!alive()) return;
        if (action === 'rotate') reveal(value, '새 연동 토큰');
        else await load(page);
      }, 'Mattermost 서버에 반영했습니다.');
    });
    teamSelect.onchange = () => { team = teamSelect.value; run(() => load()); };
    dialog.showModal();
    run(() => load());
  }

  function reset() { const dialog = $('#integrations-dialog'); dialog.close(); dialog.replaceChildren(); }
  return { open, reset, availableKinds };
})();
