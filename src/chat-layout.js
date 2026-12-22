const chatLayout = (() => {
  const updated = new WeakMap();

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
      limits: () => [50, Math.max(50, Math.min(260, Math.floor(pane.clientHeight * .4)))],
    });
    const observer = new ResizeObserver(() => updated.get(handle)());
    observer.observe(input);
    observer.observe(preview);
    return () => observer.disconnect();
  }

  window.addEventListener('resize', () => {
    for (const handle of document.querySelectorAll('.chat-resize')) updated.get(handle)?.();
  });

  return { mountSidebar, mountComposer };
})();
