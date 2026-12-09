const messageActions = (() => {
  let replies = new Map(), ticket = 0;
  let originals = new Map(), originalRequests = new Map(), menuLink = null, menuSelection = '';
  let deletionSelection = null, photoRequest = 0;
  const errorText = error => error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const replyRoot = channel => replies.get(channel)?.rootId || '';
  const canDelete = post => post && state.me?.id && post.user_id === state.me.id && !post.delete_at && !post.type?.startsWith('system_');
  const selectionFor = channel => deletionSelection?.channel === channel ? deletionSelection.ids : null;
  function paintReply(channel = state.selected) {
    if (channel !== state.selected || !$('#reply-banner')) return;
    const reply = replies.get(channel), banner = $('#reply-banner');
    banner.hidden = !reply;
    if (!reply) { banner.innerHTML = ''; return; }
    banner.innerHTML = `<div><strong>${esc(reply.name)}님에게 답장</strong><p>${esc(reply.preview.slice(0, 180) || '(첨부 파일)')}</p></div><button type="button" id="cancel-reply" aria-label="답장 취소">×</button>`;
    $('#cancel-reply').onclick = () => { replies.delete(channel); paintReply(channel); };
  }
  function mount(channel) {
    if (deletionSelection && deletionSelection.channel !== channel) deletionSelection = null;
    $('#composer').insertAdjacentHTML('afterbegin', '<div class="reply-banner" id="reply-banner" hidden></div>');
    $('#messages').insertAdjacentHTML('beforebegin', `<div id="message-bulk-bar" hidden><span id="message-bulk-count" role="status"></span><button type="button" class="text-btn" id="message-bulk-cancel">선택 취소</button><button type="button" class="secondary" id="message-bulk-confirm">선택 삭제</button></div>`);
    $('#message-bulk-cancel').onclick = () => { deletionSelection = null; renderMessages(); };
    $('#message-bulk-confirm').onclick = () => {
      const ids = selectionFor(state.selected);
      if (ids?.size) confirmDelete(state.posts.filter(post => ids.has(post.id) && canDelete(post)), true);
    };
    paintReply(channel);
  }
  function reply(post) {
    replies.set(state.selected, { rootId: post.root_id || post.id, name: displayName(state.users[post.user_id]), preview: post.message }); paintReply();
    if ($('#message-input').hidden) $('#preview-toggle').click(); $('#message-input').focus();
  }
  // Takes the pending reply for a message that is being sent; restore() puts it back if sending fails.
  function hold(channel) { const reply = replies.get(channel) || null; if (reply) { replies.delete(channel); paintReply(channel); } return reply; }
  function restore(channel, reply) { if (reply && !replies.has(channel)) { replies.set(channel, reply); paintReply(channel); } }
  function sent(channel, root) { if (replyRoot(channel) === root) { replies.delete(channel); paintReply(channel); } }
  function controls(post) {
    const ids = selectionFor(state.selected);
    if (!ids || !canDelete(post)) return '';
    const label = RichText.preview(post.message).slice(0, 80) || '첨부 파일 메시지';
    return `<label class="message-delete-choice"><input type="checkbox" data-message-select="${esc(post.id)}" aria-label="${esc(label)} 선택" ${ids.has(post.id) ? 'checked' : ''}></label>`;
  }
  function paintDeletionSelection() {
    const bar = $('#message-bulk-bar'), ids = selectionFor(state.selected);
    if (!bar) return;
    bar.hidden = !ids;
    if (!ids) return;
    const available = new Set(state.posts.filter(canDelete).map(post => post.id));
    for (const id of ids) if (!available.has(id)) ids.delete(id);
    $('#message-bulk-count').textContent = `${ids.size}개 메시지 선택`;
    $('#message-bulk-confirm').disabled = !ids.size;
  }
  document.addEventListener('change', event => {
    const id = event.target.dataset?.messageSelect, ids = selectionFor(state.selected);
    if (!id || !ids || !canDelete(state.posts.find(post => post.id === id))) return;
    if (event.target.checked) ids.add(id);
    else ids.delete(id);
    paintDeletionSelection();
  });
  function closeMenu(focus = false) { const menu = document.getElementById('message-context-menu'); if (!menu) return; const id = menu.dataset.postId, link = menuLink; menuLink = null; menuSelection = ''; menu.hidden = true; menu.innerHTML = ''; if (focus) { if (link?.isConnected) link.focus(); else if (id) document.querySelector(`[data-message-id="${id}"]`)?.focus(); } }
  function selectedMessageText(element) {
    const bubble = element.querySelector('.bubble.rich-text');
    const selection = window.getSelection();
    if (!bubble || !selection?.rangeCount || selection.isCollapsed || !selection.getRangeAt(0).intersectsNode(bubble)) return '';
    return selection.toString();
  }
  function selectionBubble(node, area) {
    const element = node instanceof Element ? node : node?.parentElement;
    const bubble = element?.closest('.bubble.rich-text');
    return bubble && area.contains(bubble) ? bubble : null;
  }
  function selectionPoint(node, offset, area) {
    const bubble = selectionBubble(node, area);
    if (!bubble) return null;
    const id = bubble.closest('[data-message-id]').dataset.messageId;
    const path = [];
    for (let child = node; child !== bubble; child = child.parentNode) {
      path.unshift([...child.parentNode.childNodes].indexOf(child));
    }
    return { id, path, offset, markup: bubble.innerHTML };
  }
  function captureSelection(area) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const anchor = selectionPoint(selection.anchorNode, selection.anchorOffset, area);
    const focus = selectionPoint(selection.focusNode, selection.focusOffset, area);
    if (!anchor || !focus) return null;
    function findNode(point) {
      const bubble = area.querySelector(`[data-message-id="${CSS.escape(point.id)}"] .bubble.rich-text`);
      if (bubble?.innerHTML !== point.markup) return null;
      return point.path.reduce((node, index) => node?.childNodes[index], bubble);
    }
    return () => {
      const start = findNode(anchor), end = findNode(focus);
      if (start && end && (start !== selection.anchorNode || end !== selection.focusNode)) {
        selection.setBaseAndExtent(start, anchor.offset, end, focus.offset);
      }
    };
  }
  let selectionStart = null, suppressSelectionClick = false;
  function holdsSelection(area) {
    const selection = window.getSelection();
    return !!(selectionStart || (selection && !selection.isCollapsed && selectionBubble(selection.anchorNode, area)));
  }
  document.addEventListener('pointerdown', event => {
    suppressSelectionClick = false;
    if (event.button === 0 && event.target.closest('#messages .bubble.rich-text')) {
      selectionStart = { x: event.clientX, y: event.clientY };
    }
  });
  function endSelection(event) {
    if (event.type === 'pointerup' && selectionStart &&
        Math.hypot(event.clientX - selectionStart.x, event.clientY - selectionStart.y) >= 3) {
      suppressSelectionClick = window.getSelection()?.isCollapsed === false;
    }
    selectionStart = null;
  }
  window.addEventListener('pointerup', endSelection);
  window.addEventListener('pointercancel', endSelection);
  window.addEventListener('blur', endSelection);
  // Chromium can dispatch a click on an inline link after a drag within its label.
  document.addEventListener('click', event => {
    if (!suppressSelectionClick || !event.detail || !event.target.closest('#messages .bubble.rich-text')) return;
    suppressSelectionClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  function openMenu(post, x, y, element, link = null) {
    const menu = $('#message-context-menu'), own = canDelete(post);
    menuSelection = selectedMessageText(element);
    const photos = !state.demo && !post.type?.startsWith('system_') ? [['thread-photos','원문에 사진 추가']] : [];
    menu.innerHTML = [...(menuSelection ? [['copy-selection','선택한 텍스트 복사']] : []),['pin',post.is_pinned?'메시지 고정 해제':'메시지 고정'],['react','이모지 반응'],['reply','답장'],...photos,['share','공유'],['copy','내용 복사'],['link','원문 링크 복사'],['save',collections.isSaved(post.id)?'저장 해제':'메시지 저장'],...(own ? [['edit','수정'],['select-delete','여러 메시지 선택'],['delete','삭제']] : [])].map(([action,label]) => `<button type="button" role="menuitem" data-post-action="${action}" data-post-id="${esc(post.id)}">${label}</button>`).join('');
    menuLink = link;
    if (link) menu.insertAdjacentHTML('afterbegin', `<button type="button" role="menuitem" data-copy-link="${esc(link.dataset.link)}">링크 주소 복사</button>`);
    menu.dataset.postId = post.id; menu.hidden = false;
    menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
    menu.firstElementChild.focus();
  }
  document.addEventListener('contextmenu', event => { const element = event.target.closest('[data-message-id]'); if (!element) return; const post = state.posts.find(p => p.id === element.dataset.messageId); if (post) { event.preventDefault(); openMenu(post, event.clientX, event.clientY, element, event.target.closest('[data-link]')); } });
  document.addEventListener('pointerdown', event => { if (!event.target.closest('#message-context-menu')) closeMenu(); });
  document.addEventListener('keydown', event => {
    const menu = $('#message-context-menu');
    if (menu && !menu.hidden && ['Escape','ArrowDown','ArrowUp','Home','End'].includes(event.key)) { event.preventDefault(); if (event.key === 'Escape') { closeMenu(true); return; } const buttons = [...menu.querySelectorAll('button')], current = buttons.indexOf(document.activeElement), next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length-1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length; buttons[next]?.focus(); return; }
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) { const element = event.target.closest('[data-message-id]'); const post = state.posts.find(p => p.id === element?.dataset.messageId); if (post) { event.preventDefault(); const link = event.target.closest('[data-link]'), rect = (link || element).getBoundingClientRect(); openMenu(post, rect.left + 25, rect.top + 25, element, link); } }
  });
  document.addEventListener('wheel', event => { if (!event.target.closest('#message-context-menu')) closeMenu(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => closeMenu());
  function annotation(post) {
    const count = Math.max(post.reply_count || 0, state.posts.filter(item => item.root_id === post.id).length);
    return `${post.is_pinned?'<span class="post-pin-label">📌 고정된 메시지</span>':''}${collections.isSaved(post.id)?'<span class="post-pin-label post-saved-label">🔖 저장한 메시지</span>':''}${post.edit_at ? '<span class="edited-label">수정됨</span>' : ''}${post.root_id || count ? `<button class="thread-link" data-post-action="thread" data-post-id="${esc(post.root_id || post.id)}">${post.root_id ? '↳ 원문·답글 보기' : `답글 ${count}개 보기`}</button>` : ''}`;
  }
  function referenceBody(root) {
    if (root.delete_at) return '<p class="reply-reference-missing">삭제된 원문입니다.</p>';
    return `<div class="reply-reference-heading"><strong class="reply-reference-author">↪ ${esc(displayName(state.users[root.user_id]))}님의 메시지</strong><span class="reply-reference-actions">${threadPhotoButton(root.id)}<button type="button" class="reply-reference-jump" data-post-action="original" data-post-id="${esc(root.id)}" aria-label="원본 메시지로 이동">원본으로 이동 ↗</button></span></div>${root.message ? `<div class="reply-reference-text rich-text">${composer.format(root.message)}</div>` : ''}${media.attachments(root)}${!root.message && !root.file_ids?.length ? '<p class="reply-reference-missing">내용이 없는 메시지입니다.</p>' : ''}`;
  }
  function threadPhotoButton(id) {
    return !state.demo && id ? `<button type="button" class="thread-add-photos" data-post-action="thread-photos" data-post-id="${esc(id)}">사진 추가</button>` : '';
  }
  function reference(post) {
    if (!post.root_id) return '';
    const root = state.posts.find(item => item.id === post.root_id) || originals.get(post.root_id);
    return `<div class="reply-reference" data-reply-reference="${esc(post.root_id)}" aria-label="답장 원문"><div class="reply-reference-inner">${root ? referenceBody(root) : '<p class="reply-reference-missing">원문을 불러오는 중…</p>'}</div></div>`;
  }
  async function loadOriginal(id, channel) {
    const epoch = state.generation, requests = originalRequests;
    const cached = originals.get(id);
    const inChannel = post => post?.id === id && (post.channel_id === channel || (state.demo && !post.channel_id));
    if (inChannel(cached)) return cached;
    let pending = requests.get(id);
    try {
      if (!pending) {
        pending = state.demo ? Promise.resolve((state.demoPosts[channel] || []).find(post => post.id === id)) : api.post(id);
        requests.set(id, pending);
      }
      const root = await pending;
      if (epoch !== state.generation || !inChannel(root)) return null;
      originals.set(id, root);
      return root;
    } catch {
      return null;
    } finally {
      if (requests.get(id) === pending) requests.delete(id);
    }
  }
  async function hydrateReferences() {
    const epoch = state.generation, channel = state.selected;
    const roots = [...new Set(state.posts.map(post => post.root_id).filter(Boolean))];
    for (const post of state.posts) originals.set(post.id, post);
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(4, roots.length) }, async () => {
      while (index < roots.length) {
        const id = roots[index++], root = await loadOriginal(id, channel);
        if (epoch !== state.generation || channel !== state.selected) return;
        if (root && !root.delete_at) await hydrateUsers([root.user_id]).catch(() => {});
        if (epoch !== state.generation || channel !== state.selected) return;
        const area = $('#messages'), bottom = area && area.scrollHeight - area.scrollTop - area.clientHeight < 100;
        document.querySelectorAll('[data-reply-reference]').forEach(element => {
          if (element.dataset.replyReference !== id) return;
          element.firstElementChild.innerHTML = root ? referenceBody(root) : '<p class="reply-reference-missing">원문이 삭제되었거나 접근할 수 없습니다.</p>';
        });
        if (root?.file_ids?.length) await media.hydrateChat([root], channel);
        if (epoch === state.generation && channel === state.selected && bottom) area.scrollTop = area.scrollHeight;
      }
    }));
    if (originals.size > 1000) for (const id of originals.keys()) { if (!roots.includes(id)) originals.delete(id); if (originals.size <= 600) break; }
  }
  async function addThreadPhotos(id) {
    const dialog = $('#thread-photos-dialog');
    if (state.demo || dialog.open) return;
    const channel = state.selected, epoch = state.generation, request = ++photoRequest;
    const root = state.posts.find(post => post.id === id) || await loadOriginal(id, channel);
    if (epoch !== state.generation || channel !== state.selected || request !== photoRequest) return;
    if (!root || root.delete_at || root.root_id || root.type?.startsWith('system_')) { toast('사진을 추가할 원본 메시지를 찾을 수 없습니다.'); return; }
    dialog.innerHTML = `<form><div class="dialog-head"><h2 id="thread-photos-title">원문에 사진 추가</h2><button type="button" class="icon-btn" data-close-photos aria-label="닫기">${icon('close')}</button></div>
      <div class="action-preview">${esc(RichText.preview(root.message) || '(첨부 파일 메시지)')}</div>
      <div class="thread-photo-files"><button type="button" class="secondary" id="choose-thread-photos">사진 선택</button><ul id="thread-photo-list"></ul></div>
      <p id="thread-photo-status" role="status"></p><p class="error" id="thread-photo-error" role="alert"></p>
      <div class="dialog-footer"><button type="button" class="secondary" data-close-photos>취소</button><button type="submit" class="primary" disabled>사진 보내기</button></div></form>`;
    let items = [], busy = false;
    const choose = $('#choose-thread-photos', dialog), send = $('button[type="submit"]', dialog);
    const error = $('#thread-photo-error', dialog), status = $('#thread-photo-status', dialog);
    const closes = [...dialog.querySelectorAll('[data-close-photos]')];
    const discard = files => { if (epoch === state.generation) for (const file of files) api.discardAttachment(file.key).catch(() => {}); };
    const update = () => {
      choose.disabled = busy;
      send.disabled = busy || !items.length;
      for (const button of closes) button.disabled = busy;
    };
    for (const button of closes) button.onclick = () => dialog.close();
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    dialog.onclose = () => discard(items);
    choose.onclick = async () => {
      busy = true; update(); error.textContent = '';
      try {
        const picked = await api.chooseAttachments({ photosOnly: true });
        if (!picked.length) return;
        if (!dialog.open || request !== photoRequest || epoch !== state.generation) { discard(picked); return; }
        discard(items); items = picked;
        $('#thread-photo-list', dialog).innerHTML = items.map(file => `<li>${esc(file.name)}</li>`).join('');
      } catch (cause) { error.textContent = errorText(cause); }
      finally { busy = false; update(); }
    };
    $('form', dialog).onsubmit = async event => {
      event.preventDefault();
      if (busy || !items.length) return;
      busy = true; update(); error.textContent = '';
      try {
        if (await composer.sendThreadPhotos(channel, epoch, id, items, label => { status.textContent = label; })) {
          toast(`사진 ${items.length}개를 원문에 추가했습니다.`);
          items = []; dialog.close();
        }
      } catch (cause) { error.textContent = errorText(cause); }
      finally { busy = false; status.textContent = ''; update(); }
    };
    dialog.showModal(); choose.click();
  }
  function modal(title, body, submit, label) {
    const dialog = $('#message-dialog');
    dialog.innerHTML = `<form id="message-action-form"><div class="dialog-head"><h2 id="message-dialog-title">${title}</h2><button type="button" class="icon-btn" id="message-dialog-close" aria-label="메시지 창 닫기">${icon('close')}</button></div>${body}<p class="error" id="message-action-error" role="alert"></p>${label ? `<div class="dialog-footer"><button type="button" class="secondary" id="message-dialog-cancel">취소</button><button class="primary ${label === '삭제' ? 'danger' : ''}" type="submit">${label}</button></div>` : ''}</form>`;
    let submitting = false;
    const controls = [...dialog.querySelectorAll('#message-dialog-close,#message-dialog-cancel,button[type="submit"]')];
    for (const button of controls.filter(button => button.type !== 'submit')) button.onclick = () => dialog.close();
    dialog.oncancel = event => { if (submitting) event.preventDefault(); };
    $('#message-action-form').onsubmit = async event => {
      event.preventDefault();
      if (!submit || submitting) return;
      submitting = true;
      for (const button of controls) button.disabled = true;
      const status = $('#message-action-error', dialog);
      status.textContent = '';
      try { await submit(dialog); } catch (error) { status.textContent = errorText(error); }
      finally { submitting = false; for (const button of controls) button.disabled = false; }
    };
    dialog.showModal(); return dialog;
  }
  function confirmDelete(posts, bulk) {
    const epoch = state.generation, channel = state.selected;
    const targets = posts.filter(canDelete).sort((a, b) => Number(!!b.root_id) - Number(!!a.root_id));
    if (!targets.length) return;
    const title = bulk ? `메시지 ${targets.length}개를 삭제할까요?` : '메시지를 삭제할까요?';
    const preview = targets.map(post => (bulk ? RichText.preview(post.message).slice(0, 100) : post.message) || '(첨부 파일 메시지)').join('\n');
    const warning = targets.some(post => !post.root_id) && !state.demo ? ' 원문을 삭제하면 그 아래의 답글과 사진도 함께 삭제됩니다.' : '';
    modal(title, `<p class="dialog-intro">서버에서 메시지가 삭제되어 다른 참여자에게도 적용됩니다.${warning}</p><div class="action-preview">${esc(preview)}</div>`, async dialog => {
      const removed = new Set(), removedRoots = new Set(), errors = new Map();
      for (const post of targets) {
        if (epoch !== state.generation) return;
        try { if (!state.demo) await api.deletePost(post.id); }
        catch (cause) { errors.set(post, errorText(cause)); continue; }
        if (epoch !== state.generation) return;
        originals.set(post.id, { ...post, delete_at: Date.now() });
        removed.add(post.id);
        if (!post.root_id && !state.demo) removedRoots.add(post.id);
        media.forgetPost(post.id, removedRoots.has(post.id));
      }
      if (epoch !== state.generation) return;
      for (const post of errors.keys()) if (removedRoots.has(post.root_id)) removed.add(post.id);
      const failures = [...errors].filter(([post]) => !removed.has(post.id)).map(([, error]) => error);
      if (!removed.size) throw new Error(failures[0]);
      if (state.demo) state.demoPosts[channel] = state.demoPosts[channel].filter(post => !removed.has(post.id));
      const ids = selectionFor(channel);
      for (const id of removed) ids?.delete(id);
      if (removed.has(replyRoot(channel))) replies.delete(channel);
      if (bulk && ids && !ids.size) deletionSelection = null;
      dialog.close();
      if (state.selected === channel) {
        state.posts = state.posts.filter(post => !removed.has(post.id) && !removedRoots.has(post.root_id));
        paintReply(); renderMessages();
      }
      toast(bulk ? `${removed.size}개 메시지를 삭제했습니다.${failures.length ? ` ${failures.length}개 실패 · ${failures[0]}` : ''}` : '메시지를 삭제했습니다.');
    }, '삭제');
  }
  async function run(action, id, selection = '') {
    const post = state.posts.find(item => item.id === id), epoch = state.generation, channel = state.selected;
    try {
      if (action === 'pin') return messagePins.toggle(id);
      if (action === 'save') return collections.toggle(id);
      if (action === 'react') return reactions.openPicker(id);
      if (action === 'thread') return thread(id);
      if (action === 'original') return await messageNavigation.openPost(id);
      if (action === 'thread-photos') return await addThreadPhotos(post?.root_id || id);
      if (action === 'copy-selection' && selection) {
        await api.copyText(selection);
        toast('선택한 텍스트를 복사했습니다.');
        return;
      }
      if (!post) return;
      if (action === 'reply') return reply(post);
      if (action === 'select-delete' && canDelete(post)) {
        const ids = selectionFor(channel) || new Set();
        ids.add(id); deletionSelection = { channel, ids };
        renderMessages();
        $(`[data-message-select="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
        return;
      }
      if (action === 'copy') { await api?.copyText(post.message || ''); toast('메시지 내용을 복사했습니다.'); return; }
      if (action === 'link') { if (state.demo) { toast('데모 메시지는 원문 링크가 없습니다.'); return; } await api.copyText(await api.postLink(id)); toast('원문 링크를 복사했습니다.'); return; }
      if (action === 'edit') {
        modal('메시지 수정', `<label class="field"><span>내용</span><textarea id="edit-message" maxlength="16000" rows="6">${esc(post.message)}</textarea></label><p class="dialog-intro">기존 첨부 파일은 유지됩니다. Ctrl+Enter로 저장할 수 있습니다.</p>`, async dialog => {
          const message = $('#edit-message').value;
          const result = state.demo ? { ...post, message, edit_at: Date.now() } : await api.editPost(id, message);
          if (epoch !== state.generation) return;
          const index = state.posts.findIndex(p => p.id === id); if (index >= 0) state.posts[index] = result;
          if (state.demo) state.demoPosts[channel] = state.posts;
          dialog.close(); if (state.selected === channel) renderMessages(); toast('메시지를 수정했습니다.');
        }, '수정 저장');
        $('#edit-message').onkeydown = event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) { event.preventDefault(); $('#message-action-form').requestSubmit(); } };
        $('#edit-message').focus(); return;
      }
      if (action === 'delete') return confirmDelete([post], false);
      if (action === 'share') {
        modal('다른 대화방으로 공유', `<p class="dialog-intro">내용과 원문 링크를 공유합니다. 첨부 파일은 원문에서 확인합니다.</p><label class="field"><span>보낼 대화방</span><select id="share-target">${state.channels.map(c => `<option value="${esc(c.id)}">${esc(channelName(c))}${c.type === 'D' ? ` · @${esc(state.users[directUserId(c)]?.username || '')}` : state.teams[c.team_id]?.display_name ? ` · ${esc(state.teams[c.team_id].display_name)}` : ''}</option>`).join('')}</select></label><div class="action-preview">${esc(post.message || '(첨부 파일 메시지)')}</div>`, async dialog => {
          const target = $('#share-target').value;
          const result = state.demo ? { id: crypto.randomUUID(), user_id: 'me', channel_id: target, create_at: Date.now(), message: `공유된 메시지\n${post.message}` } : await api.sharePost(id, target);
          if (epoch !== state.generation) return;
          if (state.demo) (state.demoPosts[target] ||= []).push(result);
          incoming.noteOwn(result);
          if (state.selected === target && !state.posts.some(p => p.id === result.id)) { state.posts.push(result); renderMessages(true); }
          dialog.close(); toast('선택한 대화방에 공유했습니다.');
        }, '공유하기');
      }
    } catch (error) { toast(errorText(error)); }
  }
  async function thread(id) {
    const seq = ++ticket, epoch = state.generation;
    const dialog = modal('원문과 답글', '<div id="thread-content" class="thread-content">불러오는 중…</div>', null, '');
    try {
      const result = state.demo ? { posts: Object.fromEntries(state.posts.filter(p => p.id === id || p.root_id === id).map(p => [p.id, p])) } : await api.thread(id);
      await hydrateUsers(Object.values(result.posts).map(p => p.user_id));
      if (seq !== ticket || epoch !== state.generation || !dialog.open) return;
      const posts = Object.values(result.posts).filter(p => !p.delete_at).sort((a,b) => a.create_at - b.create_at);
      $('#thread-content').innerHTML = posts.map(p => `<article class="thread-post">${accountAvatar(p.user_id,true)}<div><strong>${esc(displayName(state.users[p.user_id]))}</strong><small>${clock(p.create_at)}</small><div class="rich-text">${composer.format(p.message || '(첨부 파일)')}</div>${media.attachments(p)}<button type="button" class="text-btn" data-thread-reply="${esc(p.id)}">답장하기</button></div></article>`).join('') || '<p class="empty">표시할 답글이 없습니다.</p>';
      dialog.querySelectorAll('[data-thread-reply]').forEach(button => button.onclick = () => { const p = posts.find(item => item.id === button.dataset.threadReply); dialog.close(); reply(p); });
      media.hydrateChat(posts, state.selected);
    } catch (error) { if (dialog.open && $('#thread-content')) $('#thread-content').textContent = errorText(error); }
  }
  document.addEventListener('click', async event => {
    const link = event.target.closest('[data-copy-link]');
    if (link) { event.preventDefault(); const address = link.dataset.copyLink; closeMenu(true); try { await api.copyText(address); toast('링크 주소를 복사했습니다.'); } catch (error) { toast(errorText(error)); } return; }
    const button = event.target.closest('[data-post-action]'); if (button) { event.preventDefault(); const selection = menuSelection; closeMenu(); run(button.dataset.postAction, button.dataset.postId, selection); }
  });
  function reset() { replies = new Map(); originals = new Map(); originalRequests = new Map(); deletionSelection = null; photoRequest++; ticket++; $('#message-dialog').close(); $('#thread-photos-dialog').close(); closeMenu(); }
  return { mount, paintReply, replyRoot, sent, hold, restore, controls, paintDeletionSelection, threadPhotoButton, annotation, reference, hydrateReferences, loadOriginal, captureSelection, holdsSelection, reset };
})();
