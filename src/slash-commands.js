const slashCommands = (() => {
  let request = 0, timer, items = [], selected = 0, shownInput = '';
  const roomTeams = new Map();
  const trigger = /^\/[\w.-][\w./-]*(?=\s|$)/;
  const isCommand = text => trigger.test(text);
  const channelTeam = channel => state.channels.find(room => room.id === channel)?.team_id;
  function teamFor(channel) {
    const selectedTeam = roomTeams.get(channel);
    return channelTeam(channel) || state.teams[selectedTeam]?.id || Object.keys(state.teams)[0] || '';
  }

  function close() {
    request++;
    clearTimeout(timer);
    items = [];
    const popup = $('#command-popup'), input = $('#message-input');
    if (popup) popup.hidden = true;
    const status = $('#command-lookup-status');
    if (status) status.textContent = '';
    const picker = $('#command-team-picker');
    const text = input?.value.trimStart() || '';
    if (picker && text !== '/' && !isCommand(text)) picker.hidden = true;
    if (input?.getAttribute('aria-controls') === 'command-popup') {
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-controls');
      input.removeAttribute('aria-activedescendant');
    }
  }

  function capture(input) {
    if (input.hidden || input.selectionStart !== input.value.length || input.selectionEnd !== input.value.length) return '';
    const text = input.value.trimStart();
    if (text.length > 1000 || text.includes('\n') || /[\s(]@[^\s@,;:!?()]*$/.test(text)) return '';
    return text === '/' || isCommand(text) ? text : '';
  }

  function choose(input, index) {
    const item = items[index];
    if (!item || input.value !== shownInput || !capture(input)) return;
    input.setRangeText(item.complete.trimEnd() + ' ', 0, input.value.length, 'end');
    close();
    input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function paint(input, popup) {
    popup.hidden = false;
    popup.innerHTML = items.map((item, index) => `<button type="button" role="option" id="command-item-${index}" data-command-index="${index}" aria-selected="${index === selected}" class="${index === selected ? 'active' : ''}">
      <span class="command-option-icon" aria-hidden="true">/</span><span><strong>${esc(item.label)}${item.hint ? ` <small>${esc(item.hint)}</small>` : ''}</strong>${item.description ? `<small>${esc(item.description)}</small>` : ''}</span>
    </button>`).join('');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', 'command-popup');
    input.setAttribute('aria-activedescendant', `command-item-${selected}`);
    popup.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  function mount(channel) {
    if (state.demo) return;
    close();
    const input = $('#message-input');
    $('#composer').insertAdjacentHTML('beforeend', '<div id="command-popup" class="mention-popup" role="listbox" aria-label="슬래시 명령어" hidden></div>');
    $('#send-status').insertAdjacentHTML('beforebegin', '<div id="command-lookup-status" class="send-status command-lookup-status" role="status" aria-live="polite"></div>');
    $('#preview-toggle').insertAdjacentHTML('beforebegin', '<label id="command-team-picker" hidden><span>명령어 팀</span><select aria-label="명령어 팀"></select></label>');
    const popup = $('#command-popup');
    const status = $('#command-lookup-status'), picker = $('#command-team-picker'), teamSelect = $('select', picker);
    input.placeholder = '메시지를 입력하세요 · / 명령어';
    popup.onpointerdown = event => { if (event.target.closest('[data-command-index]')) event.preventDefault(); };
    popup.onclick = event => {
      const button = event.target.closest('[data-command-index]');
      if (button) choose(input, Number(button.dataset.commandIndex));
    };
    teamSelect.onchange = () => {
      if (!state.teams[teamSelect.value]) return;
      roomTeams.set(channel, teamSelect.value);
      input.focus();
      refresh();
    };

    function refresh() {
      const text = capture(input), team = teamFor(channel), rootId = messageActions.replyRoot(channel);
      close();
      const draft = input.value.trimStart();
      const teams = Object.values(state.teams);
      picker.hidden = !!channelTeam(channel) || teams.length < 2 || (draft !== '/' && !isCommand(draft));
      if (!picker.hidden) {
        teamSelect.innerHTML = teams.map(item => `<option value="${esc(item.id)}">${esc(item.display_name || item.name)}</option>`).join('');
        teamSelect.value = team;
      }
      if (!text) return;
      if (!team) { status.textContent = '명령어를 조회할 팀이 없습니다.'; return; }
      const current = request, epoch = state.generation;
      const isCurrent = () => current === request && epoch === state.generation && state.selected === channel && input.isConnected &&
        document.activeElement === input && capture(input) === text && messageActions.replyRoot(channel) === rootId && teamFor(channel) === team;
      timer = setTimeout(async () => {
        try {
          const suggestions = await api.autocompleteCommands(team, channel, rootId, text);
          if (!isCurrent()) return;
          items = suggestions.slice(0, 50);
          if (!items.length) {
            if (!/\s/.test(text)) {
              const teamName = state.teams[team]?.display_name;
              status.textContent = `${teamName ? `${teamName} 팀에 ` : ''}일치하는 자동완성 명령어가 없습니다.`;
            }
            return;
          }
          shownInput = input.value;
          selected = 0;
          paint(input, popup);
        } catch {
          if (isCurrent()) status.textContent = '서버에서 명령어 목록을 불러오지 못했습니다.';
        }
      }, 160);
    }
    input.addEventListener('input', event => { if (!event.isComposing) refresh(); });
    input.addEventListener('compositionend', refresh);
    input.addEventListener('blur', close);
    input.addEventListener('click', refresh);
    input.addEventListener('keyup', event => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) refresh();
    });
  }

  document.addEventListener('keydown', event => {
    const input = event.target, popup = $('#command-popup');
    if (input.id !== 'message-input' || popup?.hidden !== false || event.isComposing || event.keyCode === 229) return;
    const { key } = event;
    if (key === 'Enter' && (event.shiftKey || event.ctrlKey || event.metaKey ||
        input.value.trim().toLowerCase() === items[selected].complete.trim().toLowerCase())) {
      close();
      return;
    }
    if (key === 'Tab' && event.shiftKey) { close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (key === 'Escape') close();
    else if (key === 'Enter' || key === 'Tab') choose(input, selected);
    else {
      selected = (selected + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      paint(input, popup);
    }
  }, true);

  function reset() { close(); roomTeams.clear(); }
  return { mount, close, isCommand, teamFor, reset };
})();
