const chatLayout = (() => {
  const updated = new WeakMap();
  const railContents = new WeakMap();

  function mountRail() {
    const shell = $('.shell'), toggle = $('#nav-chats'), nav = $('.rail-nav');
    const list = $('.conversation-list');
    toggle.innerHTML = imageOrIcon('chatIcon', 'menu');
    toggle.setAttribute('aria-controls', list.id);
    toggle.classList.remove('active');
    nav.before(toggle);
    toggle.insertAdjacentHTML('afterend', '<nav class="quick-rooms" aria-label="채팅방 바로가기"></nav><button class="icon-btn" id="quick-new" title="새 대화" aria-label="새 대화">' + icon('plus') + '</button>');
    $('#quick-new').onclick = openPeople;
    for (const button of shell.querySelectorAll('.nav-button:not(#nav-chats)')) {
      button.setAttribute('aria-label', button.textContent.trim() || button.title);
    }
    function expand(open) {
      shell.classList.toggle('list-collapsed', !open);
      list.inert = !open;
      toggle.title = open ? '채팅방 목록 접기' : '채팅방 목록 펼치기';
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-expanded', String(open));
      updated.get($('#chat-width-resize'))?.();
      renderRail();
    }
    let expanded = false;
    try { expanded = localStorage.getItem('moyeo.listExpanded') === 'true'; } catch {}
    expand(expanded);
    toggle.onclick = () => {
      const open = shell.classList.contains('list-collapsed');
      expand(open);
      try { localStorage.setItem('moyeo.listExpanded', String(open)); } catch {}
    };
    $('.quick-rooms').onclick = event => {
      const room = event.target.closest('[data-quick-room]');
      if (room && state.selected !== room.dataset.quickRoom) selectChannel(room.dataset.quickRoom);
    };
  }

  function renderRail() {
    const rail = $('.quick-rooms');
    if (!rail || !$('.shell').classList.contains('list-collapsed')) return;
    const active = state.channels.find(c => c.id === state.selected);
    const favorites = [], unread = [], recent = [];
    for (const channel of state.channels) {
      const id = channel.id;
      if (state.favorites.has(id)) favorites.push(channel);
      else if (state.unread[id] || unreads.any(id)) unread.push(channel);
      else recent.push(channel);
    }
    const shortcuts = [...favorites, ...unread, ...recent].slice(0, 12);
    if (active && !shortcuts.includes(active)) shortcuts[shortcuts.length - 1] = active;
    const html = shortcuts.map(channel => {
      const id = channel.id, dm = channel.type === 'D' && state.users[directUserId(channel)];
      const name = channelName(channel), team = state.teams[channel.team_id]?.display_name;
      const counts = unreads.counts(id);
      const count = Math.max(counts.count, counts.mentions, Number(state.unread[id]) || 0);
      const label = [name, team, count && '안 읽음 ' + count + '개'].filter(Boolean).join(' · ');
      const initial = [...name.replace(/^[#@\s]+/, '')][0] || '#';
      const image = dm?.avatar_url ? '<img src="' + esc(dm.avatar_url) + '" alt="" data-avatar="' + esc(dm.id) + '">' : '';
      return '<button type="button" data-quick-room="' + esc(id) + '" aria-pressed="' + (state.selected === id) +
        '" aria-label="' + esc(label) + '" title="' + esc(label) + '" class="quick-room' + (dm ? ' quick-person' : '') + '">' +
        esc(initial) + image + (count ? '<span class="quick-count">' + (count > 99 ? '99+' : count) + '</span>' : '') + '</button>';
    }).join('');
    if (railContents.get(rail) === html) return;
    const focused = rail.contains(document.activeElement) && document.activeElement.dataset.quickRoom;
    railContents.set(rail, html);
    rail.innerHTML = html;
    if (focused) rail.querySelector('[data-quick-room="' + CSS.escape(focused) + '"]')?.focus({ preventScroll: true });
    if (active?.id !== rail.dataset.active) {
      rail.dataset.active = active?.id || '';
      rail.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    }
  }

  function mountHeader() {
    const actions = $('.header-actions');
    actions.insertAdjacentHTML('beforeend',
      '<button type="button" class="icon-btn" id="chat-media-panel-toggle" aria-label="사진·파일" title="사진·파일 패널">' + icon('gallery') + '<span>사진·파일</span></button>' +
      '<button type="button" class="icon-btn" id="chat-more" aria-label="채팅방 더보기" title="더보기" popovertarget="chat-more-menu">' + icon('more') + '</button>' +
      '<div id="chat-more-menu" popover="auto" role="group" aria-label="채팅방 도구"></div>');
    const menu = $('#chat-more-menu');
    for (const id of ['open-library','open-floating','room-theme','refresh']) {
      const button = $('#' + id);
      if (button) menu.append(button);
    }
    const favorite = $('.header-favorite', actions);
    if (favorite) menu.insertBefore(favorite, $('#refresh'));
    if ($('#message-search')) $('#chat-more').before($('#message-search'));
    if ($('#room-info')) $('.chat-header h2').parentElement.after($('#room-info'));
    $('#open-library').innerHTML = icon('gallery') + '사진·파일 전체 보기';
    menu.addEventListener('click', event => {
      if (event.target.closest('button')) menu.hidePopover();
    }, true);
  }

  function bind(handle, { storageKey, vertical, container, property, measure, limits }) {
    let preferred = null;
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (Number.isFinite(saved) && saved > 0) preferred = saved;
    } catch { /* The current window can still be resized without local storage. */ }

    function render(value) {
      const [minimum, maximum] = limits();
      if (value === null) container.style.removeProperty(property);
      else container.style.setProperty(property, `${Math.round(Math.min(maximum, Math.max(minimum, value)))}px`);
      const size = Math.round(measure());
      handle.setAttribute('aria-valuemin', minimum);
      handle.setAttribute('aria-valuemax', maximum);
      handle.setAttribute('aria-valuenow', size);
      handle.setAttribute('aria-valuetext', `${size}픽셀`);
      return size;
    }

    function save(value) {
      const size = render(value);
      preferred = value === null ? null : size;
      try {
        if (preferred === null) localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, String(preferred));
      } catch { /* Keep the current size for this window. */ }
    }

    const position = event => vertical ? event.clientY : event.clientX;
    let drag = null;
    handle.onpointerdown = event => {
      if (event.button !== 0 || drag) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, start: position(event), size: measure() };
      handle.classList.add('dragging');
    };
    const draggedSize = event => drag.size + (position(event) - drag.start) * (vertical ? -1 : 1);
    handle.onpointermove = event => {
      if (drag?.id === event.pointerId) render(draggedSize(event));
    };
    handle.onpointerup = event => {
      if (drag?.id !== event.pointerId) return;
      const value = draggedSize(event);
      if (Math.abs(value - drag.size) >= 1) save(value);
      else render(preferred);
      drag = null;
      handle.classList.remove('dragging');
    };
    handle.onlostpointercapture = () => {
      if (!drag) return;
      drag = null;
      handle.classList.remove('dragging');
      render(preferred);
    };
    handle.ondblclick = () => save(null);
    handle.onkeydown = event => {
      const key = event.key;
      const [min, max] = limits();
      const grow = vertical ? 'ArrowUp' : 'ArrowRight';
      const shrink = vertical ? 'ArrowDown' : 'ArrowLeft';
      if (key === grow) save(measure() + 16);
      else if (key === shrink) save(measure() - 16);
      else if (key === 'Home') save(min);
      else if (key === 'End') save(max);
      else if (key === 'Enter') save(null);
      else return;
      event.preventDefault();
    };
    updated.set(handle, () => { if (!drag) render(preferred); });
    render(preferred);
  }

  function mountSidebar(shell) {
    const list = shell.querySelector('.conversation-list'), rail = shell.querySelector('.rail');
    list.id = 'conversation-list';
    list.insertAdjacentHTML('beforeend', '<div id="chat-width-resize" class="chat-resize" tabindex="0" role="separator" aria-orientation="vertical" aria-controls="conversation-list" aria-label="목록과 채팅 너비 조절" title="좌우로 끌어 너비 조절 · 두 번 클릭하여 기본값"></div>');
    bind(shell.querySelector('#chat-width-resize'), {
      storageKey: 'moyeo.conversationWidth', vertical: false, container: shell, property: '--conversation-width',
      measure: () => list.getBoundingClientRect().width,
      limits: () => [220, Math.max(220, Math.min(520, shell.clientWidth - rail.offsetWidth - 480))],
    });
  }

  function mountComposer(pane, floating) {
    const composer = pane.querySelector('#composer'), input = composer.querySelector('#message-input');
    const preview = composer.querySelector('#composer-preview');
    composer.insertAdjacentHTML('afterbegin', '<div id="chat-input-resize" class="chat-resize" tabindex="0" role="separator" aria-orientation="horizontal" aria-controls="message-input composer-preview" aria-label="메시지 입력 높이 조절" title="위아래로 끌어 높이 조절 · 두 번 클릭하여 기본값"></div>');
    const handle = composer.querySelector('#chat-input-resize');
    bind(handle, {
      storageKey: floating ? 'moyeo.floatingComposerHeight' : 'moyeo.composerHeight',
      vertical: true, container: composer, property: '--composer-height',
      measure: () => (input.hidden ? preview : input).getBoundingClientRect().height,
      limits: () => [34, Math.max(34, Math.min(260, Math.floor(pane.clientHeight * .4)))],
    });
    const observer = new ResizeObserver(() => updated.get(handle)());
    observer.observe(input);
    observer.observe(preview);
    return () => observer.disconnect();
  }

  window.addEventListener('resize', () => {
    for (const handle of document.querySelectorAll('.chat-resize')) updated.get(handle)?.();
  });

  return { mountSidebar, mountComposer, mountRail, renderRail, mountHeader };
})();
