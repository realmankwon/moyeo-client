(function (root) {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mailHeader = /^[ \t]*(?:#{1,6}[ \t]+)?(?:(?:📩|📧|✉️?|:envelope_with_arrow:|:email:)[ \t]*)?새 메일 수신[ \t]*\r?\n[ \t]*\**발신\**:\**[ \t]*([^\r\n]+)\r?\n[ \t]*\**제목\**:\**[ \t]*([^\r\n]+)/;
  const isMailNotice = value => mailHeader.test(String(value ?? ''));
  const literalMailCharacters = /\\([\\`*_{}\[\]()#+\-.!|~])|&(amp|lt|gt|#58);|(@)\u200b/g;
  const mailEntities = { amp: '&', lt: '<', gt: '>', '#58': ':' };
  const restoreMailText = (original, punctuation, entity, at) => punctuation || mailEntities[entity] || at;

  function mailExcerpt(lines) {
    return lines.map(line => line.trim()
      .replace(/^(?:>\s*)+/, '')
      .replace(/(?:!\[[^\]\n]*\]\(https?:\/\/[^\s)]+\)|<img\b[^>]*>)/gi, '')
      .replace(/^.{1,40}(?:이미지|로고|아이콘|배너)\s*(?=\[https?:\/\/)/i, '')
      .replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/gi, '$1')
      .replace(/[\[<]?https?:\/\/[^\s<>\[\]"'`]+[\]>]?/gi, '')
      .trim())
      .filter(line => /[\p{L}\p{N}]/u.test(line))
      .map(preview)
      .join('\n');
  }

  function renderMail(header, remainder) {
    const lines = remainder.trim().split('\n');
    const date = /^\**일시\**:\**[ \t]*(.+)$/.exec(lines[0])?.[1]?.trim();
    if (date) lines.shift();
    while (lines[0] !== undefined && !lines[0].trim()) lines.shift();
    const fullBody = /^\*\*본문(?: \((\d+\/\d+)\))?\*\*$/.exec(lines[0] || '');
    if (fullBody || /^(?:#{1,6}\s+)?\**미리보기\**\s*:?\s*$/.test(lines[0] || '')) lines.shift();
    if (!fullBody && /^\[웹메일에서 열기\]\(<?https?:\/\/[^\s<>]+>?\)$/i.test(lines.at(-1)?.trim() || '')) lines.pop();

    const sentBy = header[1].trim(), subject = header[2].trim();
    const excerpt = fullBody ? '' : mailExcerpt(lines);
    const headerText = value => fullBody ? value.replace(literalMailCharacters, restoreMailText) : value;
    const from = headerText(sentBy);
    const sender = /^"?([^"<>]+)"?\s+<([^<>]+)>$/.exec(from);
    const label = sender ? sender[1].trim() : from;
    const part = fullBody?.[1];
    return [
      `<section class="mail-notice${fullBody ? ' mail-notice-full' : ''}" aria-label="새 메일 수신">`,
      `<header class="mail-notice-header"><span class="mail-notice-icon" aria-hidden="true">✉</span>새 메일 수신${part ? ` <span class="mail-notice-part">${part}</span>` : ''}</header>`,
      `<h3 class="mail-notice-subject">${escape(headerText(subject) || '(제목 없음)')}</h3>`,
      `<div class="mail-notice-meta"><strong>${escape(label)}</strong>${sender ? `<span>${escape(sender[2])}</span>` : ''}${date ? `<time>${escape(date)}</time>` : ''}</div>`,
      fullBody ? `<div class="mail-notice-body">${renderBody(lines.join('\n'), {}, {}, null, true)}</div>` : excerpt ? `<p class="mail-notice-excerpt">${escape(excerpt)}</p>` : '',
      '</section>',
    ].join('');
  }

  function render(value, custom = {}, unicode = {}, onLink = null) {
    const text = String(value || '').replace(/\u0000/g, '').replace(/\r\n/g, '\n');
    const mail = mailHeader.exec(text);
    return mail ? renderMail(mail, text.slice(mail[0].length)) : renderBody(text, custom, unicode, onLink);
  }

  function renderBody(text, custom, unicode, onLink, mail = false) {
    const tokens = [];
    const hold = html => `\u0000${tokens.push(html) - 1}\u0000`;
    if (mail) {
      text = text.replace(literalMailCharacters, (...match) => hold(escape(restoreMailText(...match))));
    } else {
      text = text.replace(/```([^\n]*)\n([\s\S]*?)```/g, (_, lang, code) => hold(`<pre class="message-code"><code>${escape(code.replace(/\n$/, ''))}</code></pre>`));
      text = text.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code class="inline-code">${escape(code)}</code>`));
      text = chatLinks(text, hold, onLink);
    }
    text = escape(text).replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>').replace(/~~([^\n]+?)~~/g, '<s>$1</s>').replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>').replace(/(?<![\w])_([^_\n]+)_(?![\w])/g, '<em>$1</em>');
    if (!mail) text = text.replace(/:([a-zA-Z0-9_+-]+):/g, (original, name) => Object.hasOwn(custom, name) && custom[name]?.image_url ? `<img class="inline-emoji" src="${escape(custom[name].image_url)}" alt="${escape(original)}" title="${escape(original)}">` : Object.hasOwn(unicode, name) && typeof unicode[name] === 'string' ? unicode[name] : original);
    return formatBlocks(text, mail).replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)] || '');
  }

  function chatLinks(text, hold, onLink) {
    text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (original, label, address) => {
      try { const url = new URL(address); if (url.username || url.password) return original; onLink?.(url.href); return hold(`<button type="button" class="message-link" data-link="${escape(url.href)}">${escape(label)}</button>`); } catch { return original; }
    });
    text = text.replace(/https?:\/\/[^\s<>"'\u0000]+/gi, address => {
      let suffix = '';
      while (/[.,!?;:\]\u3002\uff0c]$/.test(address) || (address.endsWith(')') && (address.match(/\)/g)?.length || 0) > (address.match(/\(/g)?.length || 0))) { suffix = address.slice(-1) + suffix; address = address.slice(0, -1); }
      try { const url = new URL(address); if (url.username || url.password) return address + suffix; onLink?.(url.href); return hold(`<button type="button" class="message-link" data-link="${escape(url.href)}">${escape(address)}</button>`) + suffix; } catch { return address + suffix; }
    });
    text = text.replace(/(^|[^\p{L}\p{N}_@./+\-])@([a-zA-Z0-9](?:[a-zA-Z0-9._-]{0,62}[a-zA-Z0-9_])?)/gu, (_, prefix, name) => {
      const group = ['all', 'here', 'channel'].includes(name.toLowerCase());
      return prefix + hold(group ? '<span class="message-mention mention-group">@' + escape(name) + '</span>' : '<button type="button" class="message-mention" data-user-mention="' + escape(name) + '" aria-label="@' + escape(name) + ' 프로필 보기">@' + escape(name) + '</button>');
    });
    // ~channel only becomes a link when the app confirms a joined channel with that handle.
    return text.replace(/(^|[^\p{L}\p{N}_~./+\-])~([a-z0-9][a-z0-9_-]{1,63})/gu, (original, prefix, name) => {
      const label = typeof root.RichTextChannel === 'function' ? root.RichTextChannel(name) : null;
      return typeof label === 'string' && label ? prefix + hold('<button type="button" class="message-mention channel-mention" data-channel-mention="' + escape(name) + '">~' + escape(label) + '</button>') : original;
    });
  }

  const quoteLine = /^ {0,3}&gt;[ \t]?/;
  const quotedMailField = /^(?:<strong>)?(?:subject|date|sent|from|to|cc|bcc|reply-to|제목|일시|날짜|보낸\s*사람|받는\s*사람|참조|숨은\s*참조)(?:<\/strong>)?\s*[:：]/i;

  function compactMailQuote(lines) {
    const result = [];
    let paragraphBreak = false;
    for (const line of lines) {
      if (!line.trim()) {
        paragraphBreak = result.length > 0;
        continue;
      }
      if (paragraphBreak && !(quotedMailField.test(result.at(-1)) && quotedMailField.test(line))) result.push('');
      result.push(line);
      paragraphBreak = false;
    }
    return result.join('\n');
  }

  function formatBlocks(text, mail, quoteDepth = 0) {
    const lines = text.split('\n'), blocks = [];
    const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (mail && quoteDepth < 8 && quoteLine.test(line)) {
        const quoted = [];
        do {
          quoted.push(lines[index].replace(quoteLine, ''));
          index++;
        } while (quoteLine.test(lines[index] || ''));
        index--;
        const compact = compactMailQuote(quoted);
        if (compact) blocks.push(`<blockquote class="mail-notice-quote">${formatBlocks(compact, true, quoteDepth + 1)}</blockquote>`);
        continue;
      }
      // GitHub-style table: a header row followed by a |---|---| separator.
      if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[index + 1] || '') && (lines[index + 1] || '').includes('-')) {
        const head = cells(line), align = cells(lines[index + 1]).map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : '');
        if (head.length === align.length && head.length <= 20) {
          const rows = []; index += 2;
          while (index < lines.length && lines[index].includes('|') && lines[index].trim()) { rows.push(cells(lines[index])); index++; }
          index--;
          const cell = (tag, value, column) => `<${tag}${align[column] ? ` class="align-${align[column]}"` : ''}>${value ?? ''}</${tag}>`;
          blocks.push(`<div class="message-table-wrap"><table class="message-table"><thead><tr>${head.map((value, column) => cell('th', value, column)).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${head.map((_, column) => cell('td', row[column], column)).join('')}</tr>`).join('')}</tbody></table></div>`);
          continue;
        }
      }
      if (!mail && /^&gt;\s?/.test(line)) blocks.push(`<blockquote>${line.replace(/^&gt;\s?/, '')}</blockquote>`);
      else if (/^#{1,6}\s/.test(line)) { const level = /^#+/.exec(line)[0].length; blocks.push(`<strong class="message-heading heading-${level}">${line.replace(/^#{1,6}\s+/, '')}</strong>`); }
      else if (/^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) blocks.push('<hr class="message-rule">');
      else if (/^(\s*)[-*]\s\[([ xX])\]\s/.test(line)) blocks.push(line.replace(/^(\s*)[-*]\s\[([ xX])\]\s(.*)$/, (_, indent, mark, rest) => `<span class="message-list-item message-task${mark === ' ' ? '' : ' done'}">${indent}${mark === ' ' ? '☐' : '☑'} ${rest}</span>`));
      else if ((mail ? /^\s*[-*]\s/ : /^[-*]\s/).test(line)) blocks.push(line.replace(/^(\s*)[-*]\s(.*)$/, '<span class="message-list-item">$1• $2</span>'));
      else blocks.push(line);
    }
    // Block elements already break the line, so the newline after them would add a blank row.
    return blocks.join('\n').replace(/(<\/table><\/div>|<hr class="message-rule">)\n/g, '$1');
  }
  function preview(value) {
    const mail = mailHeader.exec(String(value ?? ''));
    if (mail) {
      const subject = mail[2].trim();
      return (/^\*\*본문(?: \(\d+\/\d+\))?\*\*$/m.test(String(value).slice(mail[0].length)) ? subject.replace(literalMailCharacters, restoreMailText) : subject) || '(제목 없음)';
    }
    return String(value ?? '').replace(/\r\n/g, '\n')
      .replace(/```[^\n`]*\n([\s\S]*?)```/g, '$1')
      .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, '').replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, row) => row.replace(/\|/g, ' · '))
      .replace(/^(\s*)[-*]\s\[[ xX]\]\s/gm, '$1')
      .replace(/!\[([^\]\n]*)\]\([^\s)]+\)/g, (_, label) => label || '이미지')
      .replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/g, '$1')
      .replace(/(^|\n)\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/g, '$1')
      .replace(/(\*\*|__|~~)([\s\S]+?)\1/g, '$2')
      .replace(/(^|[\s(])(?:\*([^*\n]+)\*|_([^_\n]+)_)/g, (_, prefix, a, b) => prefix + (a ?? b))
      .replace(/`([^`\n]+)`/g, '$1').replace(/\s+/g, ' ').trim();
  }
  function links(value) { const urls = []; render(value, {}, {}, url => urls.push(url)); return [...new Set(urls)]; }
  const api = { render, escape, preview, links, isMailNotice };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RichText = api;
})(globalThis);
