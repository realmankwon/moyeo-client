const { validId } = require('./client.cjs');
const { allowed, read } = require('../src/notification-preferences.js');
const intervals = [0, 30, 900, 3600];
const emailPreference = { category: 'notifications', name: 'email_interval' };

function patchValues(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('알림 설정을 확인해 주세요.');
  const patch = {};
  for (const [key, value] of Object.entries(values)) {
    if (key === 'mention_keys' && typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= 50000) {
      const keys = [...new Set(value.split(',').map(word => word.trim()).filter(Boolean))];
      if (keys.length > 500) throw Error('알림 키워드는 최대 500개까지 등록할 수 있습니다.');
      patch[key] = keys.join(',');
    } else if (key !== 'email' && Object.hasOwn(allowed, key) && allowed[key].includes(value)) {
      patch[key] = value;
    } else {
      throw Error('알림 설정값이 올바르지 않습니다.');
    }
  }
  return patch;
}

class AccountNotifications {
  constructor(account) {
    this.account = account;
    this.client = account.client;
    this.saveQueue = Promise.resolve();
  }

  async config() {
    const { data } = await this.client.request('/config/client?format=old');
    const enabled = name => data?.[name] === true || data?.[name] === 'true';
    return {
      emailAvailable: enabled('SendEmailNotifications'),
      emailBatching: enabled('EnableEmailBatching'),
      mobileAvailable: enabled('SendPushNotifications'),
    };
  }

  async load() {
    const knownProps = this.client.me?.notify_props;
    const { user, epoch, id } = await this.account.current();
    const [config, { data: preferences }] = await Promise.all([
      this.config(), this.client.request('/users/me/preferences'),
    ]);
    this.account.assert(epoch, id);
    if (this.client.me.notify_props === knownProps) this.client.me = { ...this.client.me, notify_props: user.notify_props };
    const props = read(this.client.me.notify_props);
    const interval = Number(Array.isArray(preferences) ? preferences.find(item =>
      item.category === emailPreference.category && item.name === emailPreference.name)?.value : undefined);
    let emailInterval = props.email === 'false' ? 0 : 30;
    if (emailInterval && config.emailBatching) emailInterval = intervals.includes(interval) ? interval : 900;
    return { props, emailInterval, ...config };
  }

  save(values, emailInterval) {
    const patch = patchValues(values);
    const epoch = this.client.mediaKey, id = this.client.me?.id;
    const task = this.saveQueue.then(() => {
      this.account.assert(epoch, id);
      return this.write(patch, emailInterval);
    });
    this.saveQueue = task.catch(() => {});
    return task;
  }

  async write(patch, emailInterval) {
    const { user, epoch, id } = await this.account.current();
    validId(id);
    if (emailInterval !== undefined || Object.hasOwn(patch, 'email_threads')) {
      if (emailInterval !== undefined && !intervals.includes(emailInterval)) throw Error('이메일 알림 주기를 확인해 주세요.');
      const config = await this.config();
      this.account.assert(epoch, id);
      if (!config.emailAvailable) throw Error('이 서버에서 이메일 알림을 사용하려면 관리자가 활성화해야 합니다.');
      if ([900, 3600].includes(emailInterval) && !config.emailBatching) throw Error('이 서버는 이메일 알림 묶음 발송이 꺼져 있습니다.');
    }
    if (emailInterval !== undefined) {
      await this.client.request('/users/me/preferences', {
        method: 'PUT', body: [{ user_id: id, ...emailPreference, value: String(emailInterval) }],
      });
      this.account.assert(epoch, id);
      patch.email = emailInterval === 0 ? 'false' : 'true';
    }
    const { data: result } = await this.client.request(`/users/${id}/patch`, {
      method: 'PUT', body: { notify_props: { ...user.notify_props, ...patch } },
    }).catch(error => {
      if (emailInterval === undefined) throw error;
      throw Error(`이메일 주기는 저장됐습니다. 계정 알림 설정을 다시 저장해 주세요. ${error.message}`);
    });
    this.account.assert(epoch, id);
    if (result?.id !== id || !result.notify_props) throw Error('알림 설정의 저장 결과를 확인할 수 없습니다.');
    this.client.me = { ...this.client.me, notify_props: result.notify_props };
    return read(result.notify_props);
  }

  async test() {
    const { epoch, id } = await this.account.current();
    const { data } = await this.client.request('/notifications/test', { method: 'POST' }).catch(error => {
      if (error.status === 404 || error.status === 405 || error.status === 501) {
        throw Error('이 Mattermost 서버에서는 기기 전체 알림 테스트를 지원하지 않습니다.');
      }
      throw error;
    });
    this.account.assert(epoch, id);
    if (data?.status !== 'OK') throw Error('서버의 알림 테스트 결과를 확인할 수 없습니다.');
  }
}

module.exports = { AccountNotifications };
