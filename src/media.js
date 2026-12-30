const media = (() => {
  new ResizeObserver(()=>document.documentElement.style.setProperty('--saved-file-height',document.querySelector('#saved-file-notice').getBoundingClientRect().height+'px')).observe(document.querySelector('#saved-file-notice'));
  let files = new Map(), pending = new Map(), libraries = new Map(), failedFiles = new Set();
  let activeChannel = null, filter = 'media', query = '', sort = 'newest', viewing = null, viewerTicket = 0;
  let libraryView = 'files';
  let panel = null;
  const openLibraryGroups = new Set();
  let animatedNodes=new Map(), zoomCleanup=()=>{}, selectionMode=false, selectedFiles=new Set(), libraryScope=null, visibleRefs=[], batchBusy=false, batchEpoch=0;
  function keepAnimation(image,key){const old=animatedNodes.get(key);if(old&&old.src===image.src&&old!==image){image.replaceWith(old);image=old;}animatedNodes.delete(key);animatedNodes.set(key,image);while(animatedNodes.size>80)animatedNodes.delete(animatedNodes.keys().next().value);}
  const animationKey=element=>(element.closest('[data-message-id]')?.dataset.messageId||'')+':'+(element.closest('[data-reply-reference]')?.dataset.replyReference||'');
  const kind = file => FileTypes.classify(file);
  const isGif = file => /image\/gif/i.test(file.mime_type || '') || /\.gif$/i.test(file.name || '') || file.extension?.toLowerCase() === 'gif';
  const size = bytes => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((bytes || 0) / 1024))} KB`;
  const errorText = error => error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  function library(id) {
    if (!libraries.has(id)) libraries.set(id, { refs: new Map(), roots: new Map(), loadingRoots: false, cursor: undefined, complete: false, checked: 0, loading: false, error: '' });
    return libraries.get(id);
  }
  function postSummary(post) {
    return { create_at: post.create_at, user_id: post.user_id, message: RichText.preview(post.message).slice(0, 160) };
  }
  function remember(posts, channel) {
    const lib = library(channel);
    for (const post of posts) {
      if (post.delete_at || !post.file_ids?.length) continue;
      const summary = postSummary(post), threadId = post.root_id || post.id;
      if (post.root_id && !lib.roots.has(threadId)) lib.roots.set(threadId, undefined);
      for (const [position, id] of post.file_ids.entries()) {
        lib.refs.set(id, { id, post_id: post.id, thread_id: threadId, position, ...summary });
      }
    }
    for (const post of posts) {
      if (!post.root_id && lib.roots.has(post.id)) lib.roots.set(post.id, post.delete_at ? null : postSummary(post));
    }
  }
  function entries(channel = activeChannel) {
    return [...library(channel).refs.values()].sort((a, b) => b.create_at - a.create_at || a.id.localeCompare(b.id));
  }
  async function info(id) {
    if (files.has(id)) return files.get(id);
    if (pending.has(id)) return pending.get(id);
    const epoch = state.generation, currentPending = pending;
    const task = (async () => {
      try {
        const file = await api.fileInfo(id);
        if (epoch === state.generation) { files.set(id, file); failedFiles.delete(id); }
        return file;
      } catch (error) { if (epoch === state.generation) failedFiles.add(id); throw error;
      } finally { currentPending.delete(id); }
    })();
    pending.set(id, task); return task;
  }
  async function hydrate(ids) {
    const unique = [...new Set(ids)]; let index = 0;
    await Promise.all(Array.from({ length: Math.min(6, unique.length) }, async () => {
      while (index < unique.length) { const id = unique[index++]; try { await info(id); } catch { /* Each unavailable attachment retains a retry button. */ } }
    }));
  }
  function thumbnail(file, large = false) {
    const type = kind(file);
    if (type === 'image') {
      const animated = isGif(file);
      return `<img src="${esc(animated ? file.url : file.preview || file.url)}" ${animated ? 'data-animated="gif"' : `data-fallback="${esc(file.url)}"`} alt="${esc(file.name)}" loading="lazy" decoding="async">`;
    }
    if (type === 'video') return `<video src="${esc(file.url)}#t=0.1" muted preload="metadata" aria-label="${esc(file.name)}"></video><span class="play-overlay" aria-hidden="true">▶</span>`;
    if(file.program_icon?.startsWith('data:image/png;base64,'))return `<span class="file-symbol program-icon" aria-hidden="true"><img src="${esc(file.program_icon)}" alt=""></span>`;
    return `<span class="file-symbol ${type}" aria-hidden="true">${esc(FileTypes.ext(file).toUpperCase().slice(0, 5) || 'FILE')}</span>`;
  }
  function bindThumbnails(container) {
    container.querySelectorAll('.image-preview img').forEach(img=>{
      const fit=()=>{if(img.naturalWidth&&img.naturalHeight)img.style.width=Math.min(img.closest('.reply-reference')?240:520,(img.closest('.reply-reference')?260:640)*img.naturalWidth/img.naturalHeight)+'px';};
      img.onload=fit;if(img.complete)fit();
    });
    container.querySelectorAll('img[data-fallback]').forEach(img => {
      img.onerror = () => {
        if (img.dataset.fallback) { const url = img.dataset.fallback; delete img.dataset.fallback; img.src = url; }
        else { img.hidden = true; img.parentElement.classList.add('preview-unavailable'); }
      };
    });
    container.querySelectorAll('video').forEach(video => {
      video.onerror = () => { video.hidden = true; video.parentElement.classList.add('preview-unavailable'); };
    });
  }
  function attachments(post) {
    const urls = new Set(), text = (post.message || '').replace(/```[\s\S]*?```|`[^`]*`/g, '');
    const candidates = RichText.isMailNotice(post.message) ? [] : [
      ...(text.match(/https:\/\/[^\s<>"')\]]+/gi) || []),
      ...(Array.isArray(post.props?.attachments) ? post.props.attachments.map(item => item.image_url).filter(Boolean) : []),
    ];
    for (const address of candidates) {
      try { const url = new URL(address); if (/^(media\d*|i)\.giphy\.com$/i.test(url.hostname) && url.protocol === 'https:' && !url.username && !url.password && /\.(gif|webp)$/i.test(url.pathname)) urls.add(url.href); } catch { /* Ordinary links remain text links. */ }
    }
    let remote = '';
    if (state.me?.avatar_url) {
      const session = new URL(state.me.avatar_url).hostname;
      remote = [...urls].slice(0,5).map(address => { const encoded = btoa(address).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); return `<button type="button" class="inline-remote-gif" data-link="${esc(address)}" title="GIF 원본 열기"><img src="moyeo-media://${session}/giphy-url/${encoded}" alt="GIF" loading="lazy" decoding="async"></button>`; }).join('');
    }
    const ids = post.file_ids || [];
    if (!ids.length && !remote) return '';
    const fileIds = esc(ids.join(','));
    return `<div class="attachments" data-attachment-ids="${fileIds}">${ids.map(id => `<div class="attachment-slot" data-attachment="${esc(id)}"><button class="attachment-loading" data-retry-file="${esc(id)}">첨부 파일 불러오기…</button></div>`).join('')}${remote}${ids.length>1?`<div class="attachment-actions"><button type="button" data-download-files="${fileIds}">첨부 ${ids.length}개 전체 저장</button><button type="button" data-select-files="${fileIds}">골라 저장</button></div>`:''}</div>`;
  }
  function paintAttachments() {
    document.querySelectorAll('[data-attachment]').forEach(slot => {
      const id = slot.dataset.attachment, file = files.get(id);
      if (!file) {
        slot.innerHTML = `<button class="attachment-loading" data-retry-file="${esc(id)}">파일 정보를 불러오지 못했어요 · 다시 시도</button>`;
        slot.firstElementChild.onclick = async () => { slot.firstElementChild.disabled = true; try { await info(id); paintAttachments(); } catch (error) { toast(errorText(error)); slot.firstElementChild.disabled = false; } };
        return;
      }
      const type = kind(file), visual = ['image', 'video'].includes(type);
      if(slot.dataset.renderedMedia===file.url&&slot.querySelector('[data-open-file]'))return;
      slot.innerHTML = `<button class="attachment-card ${visual ? 'visual' : ''} ${type==='image'?'image-only':''} ${isGif(file) ? 'gif-only' : ''}" aria-label="${esc(file.name)} 열기" data-open-file="${esc(id)}">${visual ? `<span class="attachment-preview ${type==='image'?'image-preview':''}">${thumbnail(file)}</span>` : thumbnail(file)}${type==='image' ? '' : `<span class="attachment-copy"><strong>${esc(file.name)}</strong><small>${esc(FileTypes.labels[type])} · ${size(file.size)}</small></span>`}</button>`;
      slot.firstElementChild.onclick = () => {
        if (panel && panel.channel === state.selected && !slot.closest('dialog') && library(panel.channel).refs.has(id)) {
          panel.fileId = id;
          renderPanel();
          return;
        }
        return openViewer(id, state.selected, slot.closest('.attachments').dataset.attachmentIds.split(','));
      };
      slot.dataset.renderedMedia=file.url;if(isGif(file))keepAnimation(slot.querySelector('img'),animationKey(slot)+':'+id);
      bindThumbnails(slot);
    });
    document.querySelectorAll('.attachments').forEach(container=>{
      const slots=[...container.querySelectorAll(':scope > .attachment-slot,:scope > .chat-image-grid > .attachment-slot')];
      const images=slots.filter(slot=>files.has(slot.dataset.attachment)&&kind(files.get(slot.dataset.attachment))==='image');
      let grid=container.querySelector(':scope > .chat-image-grid');
      if(images.length<2){if(grid){for(const slot of [...grid.children])container.insertBefore(slot,grid);grid.remove();}return;}
      if(!grid){grid=document.createElement('div');grid.className='chat-image-grid';grid.setAttribute('role','group');container.insertBefore(grid,images[0]);}
      grid.setAttribute('aria-label',`이미지 ${images.length}장`);grid.classList.toggle('many-images',images.length>=9);
      for(const slot of images)if(slot.parentElement!==grid)grid.append(slot);
    });
  }
  function bindBatchActions(){document.querySelectorAll('[data-download-files]').forEach(button=>{button.disabled=batchBusy;button.onclick=()=>batchDownload(button.dataset.downloadFiles.split(','));});document.querySelectorAll('[data-select-files]').forEach(button=>button.onclick=()=>openLibrary(button.dataset.selectFiles.split(',')));}
  async function hydrateChat(posts, channel) {
    remember(posts, channel);
    bindBatchActions();
    const epoch = state.generation;
    await hydrate(posts.flatMap(p => p.file_ids || []));
    if (epoch !== state.generation || state.selected !== channel) return;
    const area = $('#messages'), bottom = area && area.scrollHeight - area.scrollTop - area.clientHeight < 120;
    paintAttachments(); bindBatchActions();
    document.querySelectorAll('#messages .inline-remote-gif img').forEach(image=>keepAnimation(image,animationKey(image)+':'+image.src));
    if (bottom) area.scrollTop = area.scrollHeight;
    if ($('#library-dialog').open && activeChannel === channel) renderLibrary();
    else if (panel?.channel === channel) renderPanel();
  }
  function scan(channel) {
    const lib = library(channel);
    if (lib.loading) return lib.job || Promise.resolve();
    const job = scanChunk(channel); lib.job = job; return job;
  }
  async function scanChunk(channel) {
    const lib = library(channel), epoch = state.generation;
    if (lib.loading || lib.complete || state.demo) return;
    lib.loading = true; lib.error = ''; renderLibrary();
    try {
      for (let batch = 0; batch < 5; batch++) {
        const result = await api.posts(channel, lib.cursor);
        if (epoch !== state.generation) return;
        const posts = Object.values(result.posts).sort((a, b) => a.create_at - b.create_at);
        remember(posts, channel); lib.checked += result.order.length;
        const cursor = posts[0]?.id;
        lib.complete = result.order.length < 60 || !cursor || cursor === lib.cursor;
        lib.cursor = cursor;
        await hydrate(posts.filter(p => !p.delete_at).flatMap(p => p.file_ids || []));
        if (epoch !== state.generation) return;
        renderLibrary();
        if (lib.complete || (!$('#library-dialog').open && !$('#viewer-dialog').open)) break;
      }
    } catch (error) { lib.error = errorText(error); }
    finally { lib.loading = false; if (epoch === state.generation) renderLibrary(); }
  }
  function matches(file, category) {
    return category === 'all' || (category === 'media' ? ['image', 'video'].includes(kind(file)) : kind(file) === category);
  }
  function threadAttachmentOrder(a, b) {
    if (a.post_id === b.post_id) return (a.position ?? 0) - (b.position ?? 0);
    if (a.post_id === a.thread_id) return -1;
    if (b.post_id === b.thread_id) return 1;
    return a.create_at - b.create_at || a.post_id.localeCompare(b.post_id);
  }
  async function loadGroupRoots(channel, lib, refs) {
    if (lib.loadingRoots) return;
    const ids = [...new Set(refs.map(ref => ref.thread_id))]
      .filter(id => lib.roots.has(id) && lib.roots.get(id) === undefined).slice(0, 4);
    if (!ids.length) return;
    lib.loadingRoots = true;
    const epoch = state.generation;
    try {
      await Promise.all(ids.map(async id => {
        const root = await messageActions.loadOriginal(id, channel);
        if (epoch !== state.generation || lib.roots.get(id) !== undefined) return;
        if (!root || root.root_id || root.delete_at) { lib.roots.set(id, null); return; }
        remember([root], channel);
        await hydrate(root.file_ids || []);
      }));
    } finally {
      lib.loadingRoots = false;
      if (epoch === state.generation && (channel === activeChannel || panel?.channel === channel)) renderLibrary();
    }
  }
  function libraryCard(ref, showDate) {
    const file = files.get(ref.id), type = kind(file), selected = selectedFiles.has(file.id);
    const visual = ['image', 'video'].includes(type);
    const details = `${FileTypes.labels[type]} · ${size(file.size)}${showDate ? ' · ' + new Date(ref.create_at).toLocaleDateString('ko-KR') : ''}`;
    return `<div class="library-card ${selected ? 'is-file-selected' : ''}">
      <button type="button" class="library-item ${visual ? 'visual' : ''}" data-library-file="${esc(file.id)}" aria-label="${esc(file.name)} ${selectionMode ? '선택' : '열기'}" ${selectionMode ? `aria-pressed="${selected}"` : ''}>
        <span class="library-thumb">${thumbnail(file)}</span><span class="library-item-copy"><strong>${esc(file.name)}</strong><small>${esc(details)}</small></span>
      </button>
      ${selectionMode ? `<label class="library-file-check"><input type="checkbox" data-select-file="${esc(file.id)}" aria-label="${esc(file.name)} 선택" ${selected ? 'checked' : ''}>선택</label><button type="button" class="library-preview" data-library-preview="${esc(file.id)}" aria-label="${esc(file.name)} 미리보기">미리보기</button>` : ''}
    </div>`;
  }
  function groupByOriginal(refs, roots) {
    const groups = new Map();
    for (const ref of refs) {
      const key = ref.thread_id ? `post:${ref.thread_id}` : `file:${ref.id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(ref);
    }
    return [...groups].map(([key, group]) => {
      group.sort(threadAttachmentOrder);
      const first = group[0], root = first.post_id === first.thread_id ? first : roots.get(first.thread_id);
      return { key, group, root, time: root?.create_at ?? first.create_at };
    });
  }
  function closePanel(restoreFocus = false) {
    if (!panel) return;
    const { element, toggle, observer, events } = panel;
    panel = null;
    observer.disconnect();
    events.abort();
    element.remove();
    markPanelFile(null);
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus({ preventScroll: true });
  }
  function markPanelFile(id) {
    for (const button of document.querySelectorAll('#messages [data-open-file][aria-current]')) button.removeAttribute('aria-current');
    if (!id) return;
    for (const button of document.querySelectorAll(`#messages [data-open-file="${CSS.escape(id)}"]`)) button.setAttribute('aria-current', 'true');
  }
  function mountPanel(channel) {
    const toggle = $('#chat-media-panel-toggle');
    const reopen = panel && (panel.channel === channel || !panel.element.classList.contains('overlay'));
    const previousFile = panel?.channel === channel ? panel.fileId : null;
    closePanel();
    if (!toggle) return;
    toggle.setAttribute('aria-controls', 'chat-media-panel');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.onclick = () => panel ? closePanel() : openPanel(channel, toggle);
    if (reopen) openPanel(channel, toggle, previousFile, false);
  }
  function openPanel(channel, toggle, fileId = null, focus = true) {
    const pane = $('#chat-pane'), shell = pane.parentElement, events = new AbortController();
    const element = document.createElement('aside');
    element.id = 'chat-media-panel';
    element.setAttribute('aria-labelledby', 'chat-media-title');
    element.innerHTML = `
      <header><h2 id="chat-media-title">사진·파일</h2>
        <button type="button" id="chat-media-all" title="사진·동영상·파일 모아보기">전체 보기</button>
        <button type="button" class="icon-btn" id="chat-media-close" aria-label="사진·파일 닫기">${icon('close')}</button>
      </header><div class="panel-files"></div>`;
    pane.after(element);
    toggle.setAttribute('aria-expanded', 'true');
    // A resized channel list or a narrow floating window can leave too little space for chat.
    const fit = () => {
      if (!element.isConnected) return;
      const available = shell.getBoundingClientRect().right - pane.getBoundingClientRect().left;
      element.classList.toggle('overlay', available - element.offsetWidth < 480);
    };
    const observer = new ResizeObserver(() => requestAnimationFrame(fit));
    panel = { element, channel, toggle, fileId, observer, events };
    fit();
    observer.observe(pane);
    observer.observe(shell);
    $('#chat-media-close').onclick = () => closePanel(true);
    $('#chat-media-all').onclick = () => openLibrary();
    element.onkeydown = event => {
      if (event.isComposing || event.target.closest('select')) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePanel(true); }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        $(event.key === 'ArrowLeft' ? '#chat-media-prev' : '#chat-media-next')?.click();
      }
    };
    document.addEventListener('pointerdown', event => {
      if (element.classList.contains('overlay') && !element.contains(event.target) && !toggle.contains(event.target) && !event.target.closest('dialog')) closePanel();
    }, { signal: events.signal });
    remember(state.posts, channel);
    renderPanel();
    if (focus) $('#chat-media-close').focus({ preventScroll: true });
  }
  function renderPanel() {
    if (!panel || panel.channel !== state.selected || !panel.element.isConnected) return;
    const { element, channel, fileId } = panel;
    const lib = library(channel), body = $('.panel-files', element);
    // Share the per-channel file cache and thread ordering with the full library.
    const available = entries(channel).filter(ref => ref.thread_id && files.has(ref.id));
    if (!available.length) {
      markPanelFile(null);
      const loading = lib.loading || [...lib.refs.keys()].some(id => pending.has(id));
      body.innerHTML = `<p class="panel-empty" role="status">${loading ? '자료를 불러오고 있어요…' : '최근 대화에 표시할 자료가 없어요.<br>전체 보기에서 이전 자료를 확인하세요.'}</p>`;
      panel.markup = '';
      return;
    }
    const groups = groupByOriginal(available, lib.roots);
    const chosen = groups.find(item => item.group.some(ref => ref.id === fileId)) || groups[0];
    const { group, root } = chosen, rootId = group[0].thread_id;
    const index = Math.max(0, group.findIndex(ref => ref.id === fileId));
    const ref = group[index], file = files.get(ref.id), user = state.users[ref.user_id];
    panel.fileId = ref.id;
    markPanelFile(ref.id);
    const label = item => {
      const fallback = files.get(item.group[0].id).name;
      return item.root === null ? `원문 없음 · ${fallback}` : item.root?.message || fallback;
    };
    const options = groups.map(item => `<option value="${esc(item.group[0].id)}"${item === chosen ? ' selected' : ''}>${esc(label(item))}</option>`).join('');
    const first = Math.max(0, Math.min(index - 1, group.length - 3));
    const thumbs = group.slice(first, first + 3).map(item => {
      const thumb = files.get(item.id);
      return `<button type="button" data-panel-file="${esc(item.id)}" aria-label="${esc(thumb.name)} 선택" aria-pressed="${item === ref}" title="${esc(thumb.name)}">${thumbnail(thumb)}</button>`;
    }).join('');
    const markup = `
      <select id="chat-media-group" aria-label="원문별 파일 선택" title="${esc(label(chosen))}">${options}</select>
      <div class="panel-byline">${user ? accountAvatar(ref.user_id, true) + `<span>${esc(displayName(user))}</span> · ` : ''}${esc(FileTypes.labels[kind(file)])} · ${size(file.size)}</div>
      <button type="button" id="chat-media-preview" aria-label="${esc(file.name)} 크게 보기" title="크게 보기">${thumbnail(file)}</button>
      <div class="panel-step">
        <span title="${esc(file.name)}">${esc(file.name)}</span><small role="status">${index + 1} / ${group.length}</small>
        <button type="button" class="icon-btn" id="chat-media-prev" aria-label="이전 파일"${index === 0 ? ' disabled' : ''}>${icon('arrow')}</button>
        <button type="button" class="icon-btn" id="chat-media-next" aria-label="다음 파일"${index === group.length - 1 ? ' disabled' : ''}>${icon('arrow')}</button>
      </div>
      ${group.length > 1 ? `<div class="panel-strip">${thumbs}</div>` : ''}
      ${root && !state.demo ? `<button type="button" class="primary" data-post-action="thread-photos" data-post-id="${esc(rootId)}">${icon('plus')}원문에 사진 추가</button>` : ''}
      ${root ? `<button type="button" class="panel-thread" data-post-action="thread" data-post-id="${esc(rootId)}">${icon('chat')}원문·답글 보기${icon('arrow')}</button>` : ''}`;
    if (markup !== panel.markup) {
      panel.markup = markup;
      const focused = body.querySelector(':focus');
      body.innerHTML = markup;
      bindThumbnails(body);
      const select = id => { panel.fileId = id; renderPanel(); };
      $('#chat-media-group').onchange = event => select(event.target.value);
      for (const button of body.querySelectorAll('[data-panel-file]')) button.onclick = () => select(button.dataset.panelFile);
      $('#chat-media-prev').onclick = () => select(group[index - 1].id);
      $('#chat-media-next').onclick = () => select(group[index + 1].id);
      $('#chat-media-preview').onclick = () => openViewer(ref.id, channel, group.map(item => item.id), group.some(item => item.post_id !== rootId));
      if (focused) {
        const match = focused.id ? document.getElementById(focused.id) : $('[aria-pressed="true"]', body);
        (match && !match.disabled ? match : $('#chat-media-preview')).focus({ preventScroll: true });
      }
    }
    // Resolve original captions for the current group and recent photos without scanning all history.
    void loadGroupRoots(channel, lib, [ref, ...available.slice(0, 60)]);
  }
  function messageGroups(refs, layout, roots) {
    const ordered = groupByOriginal(refs, roots);
    if (sort !== 'name') ordered.sort((a, b) => sort === 'oldest' ? a.time - b.time : b.time - a.time);
    return ordered.map(({ key, group, root }) => {
      const user = state.users[root?.user_id];
      const date = root?.create_at ? new Date(root.create_at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : '';
      const message = root ? root.message : root === null ? '원문을 확인할 수 없습니다.' : '원문 확인 중…';
      const addPhotos = root ? messageActions.threadPhotoButton(group[0].thread_id) : '';
      return `<details class="library-message-group" data-library-group="${esc(key)}" data-library-post="${esc(group[0].thread_id || '')}" ${openLibraryGroups.has(key) ? 'open' : ''}>
        <summary class="library-message-summary"><span class="library-message-heading">
          ${message ? `<span class="library-message-text" title="${esc(message)}">${esc(message)}</span>` : ''}
          ${user ? `<strong>${esc(displayName(user))}</strong>` : ''}${date ? `<time>${esc(date)}</time>` : ''}<span>파일 ${group.length}개</span>
        </span></summary>
        ${addPhotos ? `<p class="library-thread-actions">${addPhotos}</p>` : ''}
        <div class="${layout}">${group.map(ref => libraryCard(ref, false)).join('')}</div>
      </details>`;
    }).join('');
  }
  function openLibrary(ids=null) {
    libraryScope=Array.isArray(ids)?new Set(ids):null;selectionMode=!!libraryScope;selectedFiles=new Set();visibleRefs=[];
    openLibraryGroups.clear();
    activeChannel = state.selected; filter = libraryScope?'all':'media'; query = ''; sort = 'newest';
    if(libraryScope)for(const id of libraryScope)if(!library(activeChannel).refs.has(id))library(activeChannel).refs.set(id,{id,create_at:files.get(id)?.create_at||0});
    remember(state.posts, activeChannel);
    if (state.demo) library(activeChannel).complete = true;
    const dialog = $('#library-dialog');
    const context = libraryScope ? `이 메시지에 첨부된 ${libraryScope.size}개 파일` : channelName(state.channels.find(c => c.id === activeChannel));
    dialog.innerHTML = `
      <div class="dialog-head">
        <div class="library-heading"><h2 id="library-title">사진 · 동영상 · 파일</h2><p class="dialog-intro" title="${esc(context)}">${esc(context)}</p></div>
        <button class="icon-btn" id="library-close" aria-label="모아보기 닫기">${icon('close')}</button>
      </div>
      <div id="library-tabs" class="library-tabs" role="group" aria-label="파일 종류"></div>
      <div class="library-tools">
        <input id="file-search" placeholder="파일 이름 검색" aria-label="파일 이름 검색">
        ${libraryScope ? '' : '<select id="library-view" aria-label="보기 방식"><option value="files">파일별</option><option value="messages">메시지별</option></select>'}
        <select id="file-sort" aria-label="파일 정렬"><option value="newest">최신순</option><option value="oldest">오래된순</option><option value="name">이름순</option></select>
        <button type="button" class="secondary" id="library-select-mode">파일 선택</button>
      </div>
      <div id="library-selection-tools" class="library-selection-tools" hidden>
        <button type="button" class="text-btn" id="library-select-all" hidden>현재 목록 전체 선택</button>
        <button type="button" class="text-btn" id="library-clear-selection" hidden>선택 해제</button>
        <span id="library-selection-count" role="status"></span>
        <button type="button" class="primary" id="library-save-selected" hidden>선택 파일 저장</button>
        <button type="button" class="secondary" id="library-cancel-save" hidden>저장 취소</button>
      </div>
      <p id="library-batch-status" class="library-batch-status" role="status"></p>
      <div id="library-content" class="library-content"></div>
      <footer class="library-footer"><span id="library-status" role="status"></span><button class="secondary" id="library-more">이전 자료 더 불러오기</button></footer>`;
    $('#library-close').onclick = () => dialog.close();
    $('#file-search').oninput = event => { query = event.target.value; renderLibrary(); };
    $('#file-sort').onchange = event => { sort = event.target.value; renderLibrary(); };
    const view = $('#library-view');
    if (view) {
      view.value = libraryView;
      view.onchange = () => {
        libraryView = view.value;
        $('#library-content').scrollTop = 0;
        renderLibrary();
      };
    }
    $('#library-more').onclick = () => scan(activeChannel);
    $('#library-select-mode').onclick=()=>{selectionMode=!selectionMode;if(!selectionMode)selectedFiles.clear();renderLibrary();};
    $('#library-select-all').onclick=()=>{for(const ref of visibleRefs)if(selectedFiles.size<500)selectedFiles.add(ref.id);updateSelection();if(visibleRefs.length>500)toast('한 번에 최대 500개까지 선택할 수 있습니다.');};
    $('#library-clear-selection').onclick=()=>{selectedFiles.clear();updateSelection();};
    $('#library-save-selected').onclick=()=>batchDownload([...selectedFiles]);$('#library-cancel-save').onclick=()=>cancelBatch();
    dialog.showModal(); renderLibrary();
    const scope=libraryScope,channel=activeChannel,epoch=state.generation;hydrate(entries(channel).filter(ref=>!scope||scope.has(ref.id)).map(ref=>ref.id)).then(()=>{if(epoch!==state.generation||scope!==libraryScope||channel!==activeChannel)return;renderLibrary();if(!scope)scan(channel);});
  }
  function renderLibrary() {
    renderPanel();
    if (!$('#library-dialog').open || !$('#library-content')) return;
    const lib = library(activeChannel), all = entries().filter(ref=>!libraryScope||libraryScope.has(ref.id));
    const categories = [['media', '사진·동영상'], ['all', '전체'], ...Object.entries(FileTypes.labels)];
    $('#library-tabs').innerHTML = categories.map(([key, label]) => {
      const count = all.filter(ref => files.has(ref.id) && matches(files.get(ref.id), key)).length;
      return `<button class="tab ${filter === key ? 'active' : ''}" data-file-filter="${key}" aria-pressed="${filter === key}">${label}<span>${count}</span></button>`;
    }).join('');
    document.querySelectorAll('[data-file-filter]').forEach(button => button.onclick = () => { filter = button.dataset.fileFilter; renderLibrary(); });
    const refs = all.filter(ref => {
      const file = files.get(ref.id); return file && matches(file, filter) && file.name.toLowerCase().includes(query.toLowerCase());
    });
    if (sort === 'oldest') refs.reverse();
    if (sort === 'name') refs.sort((a, b) => files.get(a.id).name.localeCompare(files.get(b.id).name, 'ko'));
    visibleRefs = refs;
    const content = $('#library-content'), top = content.scrollTop, focused = content.querySelector(':focus');
    const focusId = focused?.dataset.selectFile || focused?.dataset.libraryFile || focused?.dataset.libraryPreview;
    const focusGroup = focused?.matches('summary') ? focused.parentElement.dataset.libraryGroup : null;
    for (const details of content.querySelectorAll('[data-library-group]')) {
      const key = details.dataset.libraryGroup;
      if (details.open) openLibraryGroups.add(key);
      else openLibraryGroups.delete(key);
    }
    const grouped = !libraryScope && libraryView === 'messages';
    const layout = selectionMode || ['media', 'image', 'video'].includes(filter) ? 'media-grid' : 'file-list';
    content.className = `library-content ${grouped ? 'library-groups' : layout}`;
    const cards = grouped ? messageGroups(refs, layout, lib.roots) : refs.map(ref => libraryCard(ref, true)).join('');
    content.innerHTML = cards || `<p class="empty">${lib.loading ? '대화에서 자료를 찾고 있어요…' : '해당하는 자료가 없어요.'}</p>`;
    bindThumbnails(content);
    content.scrollTop = top;
    if (focusGroup) content.querySelector(`[data-library-group="${CSS.escape(focusGroup)}"] > summary`)?.focus({ preventScroll: true });
    else if (focusId) {
      const id = CSS.escape(focusId);
      content.querySelector(`[data-select-file="${id}"],[data-library-file="${id}"],[data-library-preview="${id}"]`)?.focus({ preventScroll: true });
    }
    const toggle=id=>{if(selectedFiles.has(id))selectedFiles.delete(id);else if(selectedFiles.size<500)selectedFiles.add(id);else toast('한 번에 최대 500개까지 선택할 수 있습니다.');updateSelection();};
    const preview = id => {
      let scope = libraryScope;
      let thread = false;
      if (grouped && kind(files.get(id)) === 'image') {
        const rootId = lib.refs.get(id)?.thread_id;
        const group = rootId ? all.filter(ref => ref.thread_id === rootId).sort(threadAttachmentOrder) : [];
        thread = group.some(ref => ref.post_id !== rootId);
        scope = group.length ? group.map(ref => ref.id) : [id];
      }
      return openViewer(id, activeChannel, scope, thread);
    };
    content.querySelectorAll('[data-library-file]').forEach(button=>button.onclick=()=>selectionMode?toggle(button.dataset.libraryFile):preview(button.dataset.libraryFile));
    content.querySelectorAll('[data-select-file]').forEach(input=>input.onchange=()=>toggle(input.dataset.selectFile));content.querySelectorAll('[data-library-preview]').forEach(button=>button.onclick=()=>preview(button.dataset.libraryPreview));updateSelection();
    const unavailable = all.filter(ref => failedFiles.has(ref.id)).length, checking = all.filter(ref => !files.has(ref.id) && !failedFiles.has(ref.id)).length;
    $('#library-status').textContent = lib.error || `${all.length}개 자료${unavailable ? ` · ${unavailable}개 정보 조회 실패` : ''}${checking ? ` · ${checking}개 정보 확인 중` : ''} · ${lib.complete ? '전체 대화 확인 완료' : `${lib.checked}개 메시지 확인${lib.loading ? ' 중…' : ''}`}`;
    $('#library-more').hidden = !!libraryScope||lib.complete;
    $('#library-more').disabled = lib.loading;
    $('#library-more').textContent = lib.loading ? '이전 자료 불러오는 중…' : lib.error ? '다시 시도' : '이전 자료 더 불러오기';
    if (grouped) void loadGroupRoots(activeChannel, lib, refs);
  }
  function updateSelection(){if(!$('#library-dialog').open||!$('#library-selection-count'))return;$('#library-select-mode').textContent=selectionMode?'선택 끝내기':'파일 선택';$('#library-selection-tools').hidden=!selectionMode&&!batchBusy;for(const id of ['library-select-all','library-clear-selection','library-save-selected'])$('#'+id).hidden=!selectionMode;$('#library-selection-count').textContent=selectionMode?selectedFiles.size+'개 선택':'';$('#library-save-selected').textContent='선택 '+selectedFiles.size+'개 저장';$('#library-save-selected').disabled=batchBusy||!selectedFiles.size;$('#library-cancel-save').hidden=!batchBusy;
    for(const input of $('#library-content').querySelectorAll('[data-select-file]')){const checked=selectedFiles.has(input.dataset.selectFile);input.checked=checked;const card=input.closest('.library-card');card.classList.toggle('is-file-selected',checked);card.querySelector('[data-library-file]').setAttribute('aria-pressed',String(checked));}}
  function batchProgress(value){if(!batchBusy||batchEpoch!==state.generation)return;const label=value.completed+'/'+value.total+'개 처리'+(value.failed?' · '+value.failed+'개 실패':'')+' · '+(value.name||'저장할 폴더를 선택해 주세요.');if($('#library-batch-status'))$('#library-batch-status').textContent=label;const notice=$('#saved-file-notice');if(notice.dataset.batchJob==='1'){notice.innerHTML='<div><strong>파일 저장 중 · '+value.completed+' / '+value.total+'</strong><small>'+esc(value.name||'저장할 폴더를 선택해 주세요.')+'</small></div><button type="button" class="secondary" id="batch-notice-cancel">저장 취소</button>';notice.hidden=false;$('#batch-notice-cancel').onclick=()=>cancelBatch();}}
  async function cancelBatch(){if(!batchBusy)return;await api.cancelDownloadFiles().catch(()=>{});if($('#library-batch-status'))$('#library-batch-status').textContent='저장을 취소하고 있습니다…';}
  async function batchDownload(ids){if(batchBusy){toast('파일을 저장하고 있습니다.');return;}const unique=[...new Set(ids)];if(!unique.length)return;batchBusy=true;batchEpoch=state.generation;const epoch=batchEpoch,notice=$('#saved-file-notice');notice.dataset.batchJob='1';batchProgress({completed:0,total:unique.length});bindBatchActions();updateSelection();
    try{const result=await api.downloadFiles(unique);if(epoch!==state.generation)return;delete notice.dataset.batchJob;const completed=new Set(result.saved.map(file=>file.id));for(const id of completed)selectedFiles.delete(id);const label=result.saved.length+'개 저장'+(result.failed.length?' · '+result.failed.length+'개 실패':'')+(result.canceled?' · 취소됨':'');if($('#library-batch-status'))$('#library-batch-status').textContent=label;toast(label);
      if(result.saved.length)showSaved({name:result.saved.length+'개 파일',path:result.path,savedId:result.savedId,canOpen:false},result.failed.slice(0,3).map(file=>file.name+': '+file.error).join(' · ')+(result.failed.length>3?' · 외 '+(result.failed.length-3)+'개':''));else{notice.hidden=true;notice.innerHTML='';}
      if(result.failed.length){notice.hidden=false;notice.insertAdjacentHTML('beforeend','<button type="button" class="secondary" id="batch-retry-failed">실패한 '+result.failed.length+'개 다시 저장</button>');$('#batch-retry-failed').onclick=()=>batchDownload(result.failed.map(file=>file.id));if(!result.saved.length)notice.insertAdjacentHTML('afterbegin','<div><strong>'+esc(label)+'</strong><small>'+esc(result.failed.slice(0,3).map(file=>file.name+': '+file.error).join(' · ')+(result.failed.length>3?' · 외 '+(result.failed.length-3)+'개':''))+'</small></div>');}
    }catch(error){if(epoch===state.generation){delete notice.dataset.batchJob;notice.hidden=true;toast(errorText(error));if($('#library-batch-status'))$('#library-batch-status').textContent=errorText(error);}}
    finally{if(epoch===state.generation){batchBusy=false;bindBatchActions();updateSelection();}}
  }
  window.messenger?.onBatchDownload(batchProgress);
  function sequence() {
    if (!viewing) return [];
    const { channel, imageScope, category } = viewing;
    const refs = imageScope ? Array.from(imageScope, id => library(channel).refs.get(id)) : entries(channel);
    return refs.filter(ref => ref && files.has(ref.id) && matches(files.get(ref.id), category));
  }
  function canLoadMore() {
    return !viewing.imageScope && !library(viewing.channel).complete;
  }
  async function openViewer(id, channel, attachmentIds = null, thread = false) {
    remember(state.posts, channel);
    try { await info(id); } catch (error) { toast(errorText(error)); return; }
    const file = files.get(id); if (!file) return;
    if(!library(channel).refs.has(id))library(channel).refs.set(id,{id,create_at:file.create_at||Date.now()});
    const type = kind(file), imageScope = type === 'image' && attachmentIds ? new Set(attachmentIds) : null;
    const category = !imageScope && matches(file, 'media') ? 'media' : type;
    const imageScopeLabel = imageScope ? (thread ? '이 스레드의 사진' : '이 메시지의 사진') + ' · ' : '';
    viewing = { id, channel, category, imageScope, imageScopeLabel, loading: false };
    const dialog = $('#viewer-dialog');
    if (!dialog.open) dialog.showModal();
    dialog.onclose = () => { zoomCleanup(); stopPlayback(); viewing = null; viewerTicket++; dialog.innerHTML = ''; };
    dialog.onkeydown = event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); dialog.close(); return; }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'c' && !event.target.closest('input,textarea,select,.document-preview-host') && !window.getSelection()?.toString() && $('#viewer-copy')) { event.preventDefault(); $('#viewer-copy').click(); return; }
      if (!event.target.closest('input,textarea,select,.document-preview-host') && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); move(event.key === 'ArrowLeft' ? -1 : 1); }
    };
    renderViewer();
  }
  function stopPlayback() {
    documentPreview.stop();
    $('#viewer-dialog').querySelectorAll('video,audio').forEach(player => { player.pause(); player.removeAttribute('src'); player.load(); });
  }
  function renderViewer() {
    if (!viewing || !$('#viewer-dialog').open) return;
    zoomCleanup(); stopPlayback();
    const ticket = ++viewerTicket, file = files.get(viewing.id), type = kind(file), refs = sequence(), index = refs.findIndex(r => r.id === file.id);
    const ref = library(viewing.channel).refs.get(file.id), more = canLoadMore();
    const count = `${viewing.imageScopeLabel}${index + 1} / ${refs.length}${more ? '+' : ''}`;
    const dialog = $('#viewer-dialog');
    const hadFocus = dialog.contains(document.activeElement);
    let stage;
    if (type === 'image') stage = `<img class="viewer-image" src="${esc(file.url)}" alt="${esc(file.name)}">`;
    else if (type === 'video') stage = `<video class="viewer-video" src="${esc(file.url)}" controls preload="metadata" playsinline></video>`;
    else if (type === 'audio') stage = `<div class="audio-preview">${thumbnail(file)}<h3>${esc(file.name)}</h3><audio src="${esc(file.url)}" controls preload="metadata"></audio></div>`;
    else if (FileTypes.previewType(file) && FileTypes.previewType(file)!=='text') stage = '<div id="document-preview-host" class="document-preview-host"></div>';
    else if (FileTypes.isText(file) && file.size <= 1048576) stage = '<pre id="text-preview" class="text-preview">텍스트를 불러오는 중…</pre>';
    else stage = `<div class="document-preview">${thumbnail(file)}<h3>${esc(file.name)}</h3><p>${esc(FileTypes.labels[type])} · ${size(file.size)}</p><p>이 형식은 저장 후 연결된 앱에서 열어보세요.</p><button class="primary" id="stage-download">파일 저장</button></div>`;
    dialog.innerHTML = `<header class="viewer-header"><div><h2 id="viewer-title">${esc(file.name)}</h2><p>${esc(FileTypes.labels[type])} · ${size(file.size)} · ${new Date(ref.create_at).toLocaleString('ko-KR')}</p></div><button class="secondary" id="viewer-download">저장</button>${FileTypes.canOpen(file)?'<button class="secondary" id="viewer-save-open">저장 후 열기</button>':''}${type === 'image' ? '<button class="secondary" id="viewer-copy" title="이미지를 클립보드에 복사 (Ctrl+C / ⌘C)">이미지 복사</button>' : ''}<button class="icon-btn" id="viewer-close" aria-label="미리보기 닫기" title="미리보기 닫기 (Esc)">${icon('close')}</button></header>${type === 'image' ? ImageZoom.controls() : ''}<div class="viewer-body"><button class="viewer-arrow" id="viewer-prev" aria-label="이전 미디어" ${index <= 0 ? 'disabled' : ''}>‹</button><div class="viewer-stage" id="viewer-stage">${stage}</div><button class="viewer-arrow" id="viewer-next" aria-label="다음 미디어" ${index === refs.length - 1 && !more ? 'disabled' : ''}>›</button></div><p class="viewer-status" id="viewer-status" role="status"></p><footer class="viewer-footer"><div class="viewer-strip">${refs.filter(r => ['image', 'video'].includes(kind(files.get(r.id)))).map(r => `<button class="strip-item ${r.id === file.id ? 'active' : ''}" data-strip="${esc(r.id)}" aria-label="${esc(files.get(r.id).name)} 보기">${thumbnail(files.get(r.id))}</button>`).join('')}</div><span class="viewer-count">${count}${refs.length > 1 || more ? ' · ← → 이동' : ''}</span></footer>`;
    $('#viewer-close').onclick = () => dialog.close();
    $('#viewer-download').onclick = () => download(file.id);
    if ($('#viewer-copy')) $('#viewer-copy').onclick = async event => {
      const button=event.currentTarget,epoch=state.generation;button.disabled=true;
      try { await api.copyFileImage(file.id); if(epoch===state.generation&&ticket===viewerTicket)$('#viewer-status').textContent=isGif(file)?'이미지를 복사했습니다. GIF는 정지 이미지로 복사됩니다.':'이미지를 클립보드에 복사했습니다.'; }
      catch(error){if(epoch===state.generation&&ticket===viewerTicket)$('#viewer-status').textContent=errorText(error);}
      finally{if(button.isConnected)button.disabled=false;}
    };
    if($('#viewer-save-open'))$('#viewer-save-open').onclick=()=>download(file.id,true);
    if ($('#stage-download')) $('#stage-download').onclick = () => download(file.id);
    $('#viewer-prev').onclick = () => move(-1);
    $('#viewer-next').onclick = () => move(1);
    zoomCleanup = type === 'image' ? ImageZoom.mount(dialog) : () => {};
    dialog.querySelectorAll('[data-strip]').forEach(button => button.onclick = () => { viewing.id = button.dataset.strip; renderViewer(); });
    bindThumbnails($('.viewer-strip', dialog));
    const element = $('.viewer-stage img,.viewer-stage video,.viewer-stage audio', dialog);
    if (element) element.onerror = () => { if (ticket === viewerTicket) $('#viewer-status').textContent = '미리보기를 불러올 수 없거나 지원하지 않는 형식입니다. 저장해서 기본 앱에서 열어보세요.'; };
    if($('#document-preview-host'))documentPreview.mount(file,$('#document-preview-host'),()=>ticket===viewerTicket);
    if ($('#text-preview')) api.fileText(file.id).then(text => { if (ticket === viewerTicket && $('#text-preview')) $('#text-preview').textContent = text; }).catch(error => { if (ticket === viewerTicket && $('#text-preview')) $('#text-preview').textContent = errorText(error); });
    $('.strip-item.active', dialog)?.scrollIntoView({ block: 'nearest', inline: 'center' });
    if (hadFocus && !dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true });
  }
  async function move(direction) {
    if (!viewing || viewing.loading) return;
    let refs = sequence(), index = refs.findIndex(ref => ref.id === viewing.id), target = index + direction;
    if (target >= refs.length && canLoadMore()) {
      const current = viewing, originalId = current.id; current.loading = true;
      do {
        $('#viewer-status').textContent = `이전 대화에서 다음 자료를 찾고 있습니다… (${library(current.channel).checked}개 메시지 확인)`;
        await scan(current.channel);
        if (viewing !== current || current.id !== originalId) { current.loading = false; return; }
        refs = sequence(); index = refs.findIndex(ref => ref.id === current.id); target = index + direction;
      } while (target >= refs.length && !library(current.channel).complete && !library(current.channel).error);
      current.loading = false;
      if (target >= refs.length) { $('#viewer-status').textContent = library(current.channel).error || '마지막 자료입니다.'; return; }
    }
    if (target < 0 || target >= refs.length) return;
    viewing.id = refs[target].id; renderViewer();
  }
  function showSaved(result,error='') {
    const markup='<div><strong>'+esc(result.name)+' 저장 완료</strong><small title="'+esc(result.path||'')+'">'+esc(result.path||'')+'</small><p class="saved-file-status" role="status">'+esc(error)+'</p></div>'+(result.canOpen?'<button type="button" class="secondary" data-saved-open>파일 열기</button>':'')+'<button type="button" class="secondary" data-saved-folder>폴더 열기</button><button type="button" class="icon-btn" data-saved-close aria-label="저장 알림 닫기">×</button>';
    const notice=$('#saved-file-notice');delete notice.dataset.batchJob;notice.innerHTML=markup;notice.hidden=false;
    const hosts=[notice],owner=$('#viewer-dialog').open?$('#viewer-dialog'):$('#search-dialog').open?$('#search-dialog'):null;if(owner){$('#viewer-saved')?.remove();owner.querySelector('.viewer-header,.dialog-head').insertAdjacentHTML('afterend','<div class="viewer-saved-actions" id="viewer-saved"></div>');const local=$('#viewer-saved');local.innerHTML=markup;hosts.push(local);}
    for(const host of hosts){const action=async(name,button)=>{button.disabled=true;try{await api[name](result.savedId);host.querySelector('.saved-file-status').textContent='';}catch(error){host.querySelector('.saved-file-status').textContent=errorText(error);}finally{button.disabled=false;}};host.querySelector('[data-saved-open]')?.addEventListener('click',event=>action('openSavedFile',event.currentTarget));host.querySelector('[data-saved-folder]').onclick=event=>action('showSavedFile',event.currentTarget);host.querySelector('[data-saved-close]').onclick=()=>{notice.hidden=true;$('#viewer-saved')?.remove();};}
  }
  async function download(id,open=false) {
    if (state.demo) { toast('데모 파일은 저장할 수 없습니다.'); return; }
    const epoch=state.generation,buttons=[...document.querySelectorAll('#viewer-download,#viewer-save-open,#stage-download')];buttons.forEach(button=>button.disabled=true);
    try { toast('저장할 위치를 선택해 주세요.'); const result = await api.downloadFile(id);if(epoch!==state.generation||result.canceled)return;showSaved(result);toast(result.name+' 저장 완료');if(open&&result.canOpen){try{await api.openSavedFile(result.savedId);}catch(error){if(epoch===state.generation)showSaved(result,errorText(error));}} }
    catch (error) { if(epoch===state.generation)toast(errorText(error)); }
    finally{if(epoch===state.generation)buttons.forEach(button=>button.disabled=false);}
  }
  function reset() {
    closePanel();
    batchBusy=false;batchEpoch=0;selectedFiles.clear();selectionMode=false;libraryScope=null;delete $('#saved-file-notice').dataset.batchJob;animatedNodes.clear();documentPreview.stop();$('#saved-file-notice').hidden=true;$('#saved-file-notice').innerHTML='';
    $('#viewer-dialog').close(); $('#library-dialog').close();
    files = new Map(); pending = new Map(); libraries = new Map(); failedFiles = new Set(); viewing = null; activeChannel = null; libraryView = 'files';
  }
  function forgetPost(id, includeReplies = false) {
    for (const lib of libraries.values()) {
      if (lib.roots.has(id)) lib.roots.set(id, null);
      for (const [file, ref] of lib.refs) if (ref.post_id === id || (includeReplies && ref.thread_id === id)) lib.refs.delete(file);
    }
    renderLibrary();
  }
  return { attachments, hydrateChat, openLibrary, mountPanel, closePanel, reset, forgetPost, download, openFile:id=>openViewer(id,state.selected) };
})();
