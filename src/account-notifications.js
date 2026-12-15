const accountNotifications = (() => {
  const levels = [['all', '모든 새 메시지'], ['mention', '멘션 및 개인·그룹 대화'], ['none', '끄기']];
  const threadLevels = [['default', '기본값'], ['all', '모든 답글'], ['mention', '멘션만'], ['none', '끄기']];
  const mobileStatuses = [['online', '항상'], ['away', '자리 비움 이하'], ['dnd', '방해 금지 이하'], ['ooo', '부재중 이하'], ['offline', '오프라인일 때만']];
  const emailIntervals = [['0', '끄기'], ['30', '5분간 자리를 비우면'], ['900', '15분마다 모아서'], ['3600', '1시간마다 모아서']];
  const tones = {
    Bing: [[1047, 0, .26]], Crackle: [[1350, 0, .07], [1568, .12, .065], [1180, .21, .08]],
    Down: [[988, 0, .16], [660, .13, .2]], Hello: [[660, 0, .18], [880, .14, .21]],
    Ripple: [[784, 0, .14], [988, .1, .14], [1175, .2, .2]], Upstairs: [[523, 0, .12], [659, .12, .12], [784, .24, .22]],
  };
  let saved = null, audioContext;
  const defaultSound = new Audio('assets/message.wav');
  defaultSound.volume = .65;
  defaultSound.preload = 'auto';
  function apply(props) { saved = props; }
  function effective() { return saved || NotificationPreferences.read(state.me?.notify_props); }
  function reset() { saved = null; }
  async function playSound(name) {
    if (!Object.hasOwn(tones, name)) {
      defaultSound.currentTime = 0;
      return defaultSound.play();
    }
    audioContext ||= new AudioContext();
    await audioContext.resume();
    const start = audioContext.currentTime;
    for (const [frequency, delay, duration] of tones[name]) {
      const oscillator = audioContext.createOscillator(), gain = audioContext.createGain();
      const begin = start + delay, end = begin + duration;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.001, begin);
      gain.gain.exponentialRampToValueAtTime(.14, begin + .015);
      gain.gain.exponentialRampToValueAtTime(.001, end);
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start(begin);
      oscillator.stop(end);
    }
  }

  const select = (name, label, options, selected, disabled = false) =>
    `<label class="account-field">${label}<select name="${name}" ${disabled ? 'disabled' : ''}>${options.map(([value, title]) =>
      `<option value="${value}" ${String(selected) === value ? 'selected' : ''}>${title}</option>`).join('')}</select></label>`;
  const check = (name, label, value, disabled = false) =>
    `<label class="notification-option"><input type="checkbox" name="${name}" ${value ? 'checked' : ''} ${disabled ? 'disabled' : ''}>${label}</label>`;
  const errorText = error => error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');

  function render(dialog, settings, current) {
    const { props, emailAvailable, emailBatching, mobileAvailable } = settings;
    const accountName = state.me.username || '';
    const usernameKeys = [accountName, '@' + accountName].filter(Boolean);
    const originalKeys = props.mention_keys.split(',').filter(Boolean);
    const customKeys = originalKeys.filter(key => !usernameKeys.includes(key)).join(', ');
    const usernameEnabled = originalKeys.some(key => usernameKeys.includes(key));
    const body = $('#account-notifications-content', dialog);
    body.innerHTML = `<p class="dialog-intro">Mattermost 계정에 저장합니다. 대화방에서 지정한 알림은 해당 방에서 우선합니다.</p>
      <form id="account-notifications-form">
        <fieldset><legend>데스크톱과 모바일</legend>
          <div class="notification-grid">
            ${select('desktop', '데스크톱 알림', levels, props.desktop)}
            ${select('push', '모바일 푸시 알림', levels, props.push, !mobileAvailable)}
            ${select('desktop_threads', '데스크톱에서 팔로우한 스레드', threadLevels, props.desktop_threads)}
            ${select('push_threads', '모바일에서 팔로우한 스레드', threadLevels, props.push_threads, !mobileAvailable)}
            ${select('push_status', '모바일 푸시를 받을 상태', mobileStatuses, props.push_status, !mobileAvailable)}
          </div>${mobileAvailable ? '' : '<p class="scope-note">서버 관리자가 모바일 푸시를 켜면 설정할 수 있습니다.</p>'}
        </fieldset>
        <fieldset><legend>데스크톱 알림음</legend>
          ${check('desktop_sound', '알림음 재생', props.desktop_sound === 'true')}
          <div class="notification-sound-row">${select('desktop_notification_sound', '새 메시지 소리', NotificationPreferences.sounds.map(sound => [sound, sound === 'default' ? '앱 기본음' : sound]), props.desktop_notification_sound)}
          <button type="button" class="secondary" id="preview-notification-sound">미리 듣기</button></div>
          <p class="scope-note">모여에서는 선택한 이름에 대응하는 알림음을 재생합니다. 이 기기의 알림 소리 설정도 적용됩니다.</p>
        </fieldset>
        <fieldset><legend>이메일 알림</legend>
          ${select('emailInterval', '이메일 수신', emailBatching ? emailIntervals : emailIntervals.slice(0, 2), settings.emailInterval, !emailAvailable)}
          ${select('email_threads', '이메일로 팔로우한 스레드 알림 받기', threadLevels, props.email_threads, !emailAvailable)}
          ${emailAvailable ? '' : '<p class="scope-note">서버 관리자가 이메일 알림을 켜면 설정할 수 있습니다.</p>'}
        </fieldset>
        <fieldset><legend>알림 키워드</legend>
          ${check('usernameKey', '내 사용자 이름', usernameEnabled)}
          ${check('first_name', '내 이름', props.first_name === 'true')}
          ${check('channel', '@channel, @all, @here', props.channel === 'true')}
          <label class="account-field">추가 키워드<textarea name="keywords" rows="3" maxlength="50000" placeholder="예: 긴급, 배포">${esc(customKeys)}</textarea></label>
          <p class="scope-note">여러 키워드는 쉼표 또는 줄바꿈으로 구분합니다.</p>
        </fieldset>
        <div class="dialog-footer"><p id="account-notifications-status" role="status"></p><button type="submit" class="primary">알림 설정 저장</button></div>
      </form>
      <section class="notification-test"><h3>알림 문제 해결</h3><div>
        <button type="button" class="secondary" id="test-account-notifications">기기 전체에 테스트 알림 보내기</button>
        <button type="button" class="text-btn" id="notification-help">문제 해결 문서 ↗</button>
      </div><p id="account-notifications-test-status" role="status"></p></section>`;
    const form = $('#account-notifications-form', dialog);
    const status = $('#account-notifications-status', dialog);
    const submit = $('button[type=submit]', form);
    const emailField = form.elements.namedItem('emailInterval');
    $('#preview-notification-sound', dialog).onclick = () => {
      playSound(form.elements.namedItem('desktop_notification_sound').value).catch(error => { status.textContent = errorText(error); });
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const fields = new FormData(form), changes = {};
      for (const key of ['desktop', 'push', 'push_status', 'desktop_notification_sound', 'desktop_threads', 'push_threads', 'email_threads']) {
        if (fields.has(key) && fields.get(key) !== props[key]) changes[key] = fields.get(key);
      }
      for (const key of ['desktop_sound', 'first_name', 'channel']) {
        const value = String(fields.has(key));
        if (value !== props[key]) changes[key] = value;
      }
      const checked = fields.has('usernameKey'), keywordInput = fields.get('keywords');
      if (checked !== usernameEnabled || keywordInput !== customKeys) {
        const keywords = keywordInput.split(/[,\n]+/).map(word => word.trim()).filter(word => word && !usernameKeys.includes(word));
        changes.mention_keys = [...(checked && accountName ? [accountName] : []), ...keywords].join(',');
      }
      const interval = emailField.disabled || Number(emailField.value) === settings.emailInterval ? undefined : Number(emailField.value);
      if (!Object.keys(changes).length && interval === undefined) { status.textContent = '변경된 설정이 없습니다.'; return; }
      const controls = [...form.elements].filter(element => !element.disabled);
      controls.forEach(element => { element.disabled = true; });
      status.textContent = '저장 중…';
      try {
        const result = await api.saveAccountNotifications(changes, interval);
        if (!current()) return;
        apply(result);
        render(dialog, { ...settings, props: result, emailInterval: interval ?? settings.emailInterval }, current);
        $('#account-notifications-status', dialog).textContent = '알림 설정을 저장했습니다.';
        $('button[type=submit]', dialog).focus();
      } catch (error) { if (current()) status.textContent = errorText(error); }
      finally { controls.forEach(element => { element.disabled = false; }); }
    };
    const test = $('#test-account-notifications', dialog), testStatus = $('#account-notifications-test-status', dialog);
    test.onclick = async () => {
      test.disabled = true;
      testStatus.textContent = '테스트 알림을 요청하는 중…';
      try {
        await api.testAccountNotifications();
        if (current()) testStatus.textContent = '서버에서 테스트 알림을 보냈습니다. 연결된 기기에서 확인해 주세요.';
      } catch (error) { if (current()) testStatus.textContent = errorText(error); }
      finally { test.disabled = false; }
    };
    $('#notification-help', dialog).onclick = () => api.openLink('https://docs.mattermost.com/end-user-guide/preferences/troubleshoot-notifications').catch(error => toast(errorText(error)));
  }

  async function open() {
    if (!state.me || state.demo) return;
    const dialog = $('#account-notifications-dialog'), epoch = state.generation;
    dialog.innerHTML = '<div class="dialog-head"><h2 id="account-notifications-title">알림 설정</h2><button type="button" class="icon-btn" id="account-notifications-close" aria-label="알림 설정 닫기">×</button></div><div id="account-notifications-content"><p role="status">알림 설정을 불러오는 중…</p></div>';
    const content = $('#account-notifications-content', dialog);
    const current = () => state.generation === epoch && dialog.open && content.isConnected;
    $('#account-notifications-close', dialog).onclick = () => dialog.close();
    dialog.showModal();
    try {
      const settings = await api.getAccountNotifications();
      if (!current()) return;
      apply(settings.props);
      render(dialog, settings, current);
    } catch (error) { if (current()) content.textContent = errorText(error); }
  }

  window.messenger?.onAccountNotifications(({ userId, props }) => { if (state.me?.id === userId) apply(props); });
  window.messenger?.onRealtime(event => {
    if (event.type === 'user_updated' && event.user.id === state.me?.id && event.user.notify_props) apply(NotificationPreferences.read(event.user.notify_props));
  });
  return { open, effective, playSound, reset };
})();
