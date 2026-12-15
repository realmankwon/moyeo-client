const NotificationPreferences = (() => {
  const levels = ['all', 'mention', 'none'];
  const sounds = ['default', 'Bing', 'Crackle', 'Down', 'Hello', 'Ripple', 'Upstairs'];
  const switches = ['true', 'false'];
  const threads = ['default', 'all', 'mention', 'none'];
  const allowed = {
    desktop: levels, push: levels, push_status: ['online', 'away', 'dnd', 'ooo', 'offline'],
    desktop_sound: switches, desktop_notification_sound: sounds,
    email: switches, email_threads: threads, push_threads: threads, desktop_threads: threads,
    first_name: switches, channel: switches,
  };
  const defaults = {
    desktop: 'all', push: 'mention', push_status: 'online',
    desktop_sound: 'true', desktop_notification_sound: 'default',
    email: 'true', email_threads: 'all', push_threads: 'all', desktop_threads: 'all',
    first_name: 'false', channel: 'true',
  };
  function read(props) {
    const values = {};
    for (const [key, options] of Object.entries(allowed)) {
      values[key] = options.includes(props?.[key]) ? props[key] : defaults[key];
    }
    values.mention_keys = typeof props?.mention_keys === 'string' ? props.mention_keys : '';
    return values;
  }
  return { allowed, sounds, read };
})();
if (typeof module !== 'undefined') module.exports = NotificationPreferences;
