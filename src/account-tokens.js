const accountTokens = (() => {
  const errorText = error => error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const labels = { enable: '활성화', disable: '비활성화', revoke: '폐기' };

  function mount(host, user, { expanded = false } = {}) {
    const dialog = host.closest('dialog'), epoch = state.generation;
    host.insertAdjacentHTML('afterbegin', `<details class="account-token-section account-password-section">
      <summary>개인 액세스 토큰</summary>
      <p class="scope-note">토큰으로 로그인하면 내 Mattermost 계정의 권한을 사용할 수 있습니다.</p>
      <p id="account-token-policy" class="scope-note" hidden></p>
      <fieldset class="account-token-controls">
        <form id="account-token-form">
          <label class="account-field"><span>토큰 설명</span><input name="description" placeholder="예: 업무 알림 연동" maxlength="255" autocomplete="off" required></label>
          <label class="account-field" id="account-token-lifetime" hidden><span>만료 기간 (일)</span><input name="days" type="number" min="1" max="36500" step="1" disabled></label>
          <button class="primary" type="submit">토큰 발급</button>
        </form>
        <div id="account-token-secret" class="account-token-result" hidden>
          <label class="account-field"><span>발급된 토큰 값</span><input type="text" readonly autocomplete="off" spellcheck="false"></label>
          <p class="scope-note">토큰 값은 지금 한 번만 확인할 수 있습니다. 복사해 안전한 곳에 보관하세요.</p>
          <div class="account-token-actions"><button type="button" class="secondary" data-token-copy>토큰 복사</button><button type="button" class="text-btn" data-token-forget>값 닫기</button></div>
        </div>
        <div class="account-token-heading"><h3>발급한 토큰</h3><button type="button" class="text-btn" data-token-refresh>새로고침</button></div>
        <div id="account-token-list"></div>
        <div class="account-token-actions" data-token-pager hidden><button type="button" class="secondary" data-token-prev>이전</button><button type="button" class="secondary" data-token-next>다음</button></div>
      </fieldset>
      <p id="account-token-status" class="account-status" role="status" aria-live="polite"></p>
    </details>`);
    const section = $('.account-token-section', host), fieldset = $('fieldset', section);
    const form = $('#account-token-form', section), submit = $('button[type=submit]', form);
    const lifespan = form.elements.days, secret = $('#account-token-secret', section), value = $('input', secret);
    const list = $('#account-token-list', section), pager = $('[data-token-pager]', section);
    const previous = $('[data-token-prev]', pager), next = $('[data-token-next]', pager);
    const status = $('#account-token-status', section), policyText = $('#account-token-policy', section);
    const alive = () => dialog.open && section.isConnected && epoch === state.generation && state.me?.id === user.id;
    let busy = false, initialized = false, disabled = false, page = 0;

    function forget() {
      value.value = '';
      secret.hidden = true;
      submit.disabled = disabled;
    }

    async function run(task) {
      if (busy || !alive()) return;
      busy = true;
      fieldset.disabled = true;
      status.textContent = '';
      try { await task(); }
      catch (error) { if (alive()) status.textContent = errorText(error); }
      finally { busy = false; fieldset.disabled = false; }
    }

    async function loadPage(target) {
      const result = await api.listAccountTokens(target);
      if (!alive()) return;
      page = target;
      const formatDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
      list.innerHTML = result.tokens.map(token => {
        const expired = token.expiresAt > 0 && token.expiresAt <= Date.now();
        const action = token.active ? 'disable' : 'enable';
        return `<div class="account-token-row"><div><strong>${esc(token.description || '개인 액세스 토큰')}</strong>
          <small>${expired ? '만료됨' : token.active ? '활성' : '비활성'}${token.expiresAt ? ` · 만료 ${esc(formatDate.format(token.expiresAt))}` : ''}</small></div>
          <div class="account-token-actions">${expired ? '' : `<button type="button" class="secondary" data-token-id="${esc(token.id)}" data-token-action="${action}" ${disabled && action === 'enable' ? 'disabled' : ''}>${labels[action]}</button>`}
          <button type="button" class="secondary danger" data-token-id="${esc(token.id)}" data-token-action="revoke">폐기</button></div></div>`;
      }).join('') || '<p class="scope-note">이 페이지에 발급한 토큰이 없습니다.</p>';
      previous.disabled = page === 0;
      next.disabled = !result.more;
      pager.hidden = page === 0 && !result.more;
    }

    async function refresh() {
      const policy = await api.accountTokenPolicy();
      if (!alive()) return;
      disabled = policy.disabled;
      submit.disabled = disabled || !secret.hidden;
      lifespan.max = policy.maxDays || 36500;
      lifespan.required = policy.maxDays > 0;
      lifespan.disabled = policy.maxDays === null || disabled;
      $('#account-token-lifetime', section).hidden = lifespan.disabled;
      if (lifespan.required && (!lifespan.value || Number(lifespan.value) > policy.maxDays)) lifespan.value = Math.min(30, policy.maxDays);
      policyText.textContent = disabled ? '서버에서 토큰 발급을 껐습니다. 시스템 관리자에게 설정을 확인해 주세요.' :
        lifespan.required ? `서버에서 최대 ${policy.maxDays}일까지 허용합니다.` : '';
      policyText.hidden = !policyText.textContent;
      await loadPage(0);
    }

    section.ontoggle = () => {
      if (!section.open) { forget(); return; }
      if (!initialized) { initialized = true; run(refresh); }
    };
    dialog.addEventListener('close', forget, { once: true });
    $('[data-token-refresh]', section).onclick = () => run(refresh);
    previous.onclick = () => run(() => loadPage(page - 1));
    next.onclick = () => run(() => loadPage(page + 1));
    form.onsubmit = event => {
      event.preventDefault();
      if (submit.disabled) return;
      run(async () => {
        const token = await api.createAccountToken(form.elements.description.value, lifespan.disabled || !lifespan.value ? null : lifespan.valueAsNumber);
        if (!alive()) return;
        form.elements.description.value = '';
        value.value = token;
        secret.hidden = false;
        submit.disabled = true;
        status.textContent = '개인 액세스 토큰을 발급했습니다.';
        await loadPage(0);
      });
    };
    $('[data-token-copy]', secret).onclick = () => run(async () => {
      if (!value.value) return;
      await api.copyText(value.value);
      if (alive()) status.textContent = '토큰 값을 복사했습니다.';
    });
    $('[data-token-forget]', secret).onclick = forget;
    list.onclick = event => {
      const button = event.target.closest('[data-token-action]');
      if (!button || busy || !alive()) return;
      const { tokenId, tokenAction } = button.dataset;
      if (tokenAction !== 'enable' && !window.confirm(`이 토큰을 ${labels[tokenAction]}할까요? 토큰을 사용하는 연결이 중단됩니다.`)) return;
      run(async () => {
        await api.changeAccountToken(tokenId, tokenAction);
        if (!alive()) return;
        if (tokenAction !== 'enable') forget();
        status.textContent = `토큰을 ${labels[tokenAction]}했습니다.`;
        await loadPage(page);
      });
    };
    if (expanded) {
      section.open = true;
      $('summary', section).focus();
    }
  }

  return { mount };
})();
