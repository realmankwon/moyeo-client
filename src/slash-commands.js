const slashCommands = (() => {
  let request = 0, timer, items = [], selected = 0, shownInput = '';
  const trigger = /^\/[\w.-][\w./-]*(?=\s|$)/;
  const isCommand = text => trigger.test(text);
  const teamFor = channel => state.channels.find(room => room.id === channel)?.team_id || Object.keys(state.teams)[0] || '';

  function close() {
    request++;
    clearTimeout(timer);
    items = [];
    const popup = $('#command-popup'), input = $('#message-input');
    if (popup) popup.hidden = true;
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
    const popup = $('#command-popup');
    input.placeholder = '메시지를 입력하세요 · / 명령어';
    popup.onpointerdown = event => { if (event.target.closest('[data-command-index]')) event.preventDefault(); };
    popup.onclick = event => {
      const button = event.target.closest('[data-command-index]');
      if (button) choose(input, Number(button.dataset.commandIndex));
    };

    function refresh() {
      const text = capture(input), team = teamFor(channel), rootId = messageActions.replyRoot(channel);
      close();
      if (!text || !team) return;
      const current = request, epoch = state.generation;
      timer = setTimeout(async () => {
        try {
          const suggestions = await api.autocompleteCommands(team, channel, rootId, text);
          if (current !== request || epoch !== state.generation || state.selected !== channel || !input.isConnected ||
              document.activeElement !== input || capture(input) !== text || messageActions.replyRoot(channel) !== rootId) return;
          items = suggestions.slice(0, 50);
          if (!items.length) return;
          shownInput = input.value;
          selected = 0;
          paint(input, popup);
        } catch { /* The command can still be submitted without autocomplete. */ }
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

  return { mount, close, isCommand, teamFor };
})();
