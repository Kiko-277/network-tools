/*
 * 直播排程解析器
 * 把从 X 复制来的排程文字解析成一条条 {start, title, tz, raw}
 * 既能在浏览器里用（window.ScheduleParser），也能在 Node 里 require 做测试。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScheduleParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TZ_OFFSETS = {
    JST: 540, KST: 540,
    UTC: 0, GMT: 0,
    PST: -480, PDT: -420,
    EST: -300, EDT: -240,
    CST: 480
  };

  var MONTHS = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
  };

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /** 把 JST / UTC+8 / PST / +09:00 之类的时区写法转成分钟偏移 */
  function offsetOf(tz) {
    if (!tz) return 540;
    var s = String(tz).trim();
    var m = /^(?:UTC|GMT)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(s);
    if (m) {
      var sign = m[1] === '-' ? -1 : 1;
      return sign * (parseInt(m[2], 10) * 60 + parseInt(m[3] || '0', 10));
    }
    var k = s.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(TZ_OFFSETS, k)) return TZ_OFFSETS[k];
    return 540;
  }

  /** 全角数字/符号归一化 */
  function normalize(text) {
    return String(text == null ? '' : text)
      .replace(/\r\n?/g, '\n')
      .replace(/[\uFF10-\uFF19]/g, function (c) {
        return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
      })
      .replace(/\uFF1A/g, ':')
      .replace(/\uFF0F/g, '/')
      .replace(/[\uFF0D\u2010\u2011\u2212]/g, '-')
      .replace(/\uFF0E/g, '.')
      .replace(/\u3000/g, ' ');
  }

  /** 在一行里找日期，返回最早出现的合法候选 */
  function findDate(line) {
    var cands = [];
    var m;

    var reIso = /(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/g;
    while ((m = reIso.exec(line))) {
      cands.push({ idx: m.index, len: m[0].length, y: +m[1], m: +m[2], d: +m[3], pri: 0 });
    }

    var reCn = /(\d{1,2})月(\d{1,2})日?/g;
    while ((m = reCn.exec(line))) {
      cands.push({ idx: m.index, len: m[0].length, y: null, m: +m[1], d: +m[2], pri: 1 });
    }

    var reM1 = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi;
    while ((m = reM1.exec(line))) {
      cands.push({ idx: m.index, len: m[0].length, y: null, m: MONTHS[m[1].toLowerCase()], d: +m[2], pri: 2 });
    }

    var reM2 = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi;
    while ((m = reM2.exec(line))) {
      cands.push({ idx: m.index, len: m[0].length, y: null, m: MONTHS[m[2].toLowerCase()], d: +m[1], pri: 2 });
    }

    var reNum = /(\d{1,2})[\/\-.](\d{1,2})/g;
    while ((m = reNum.exec(line))) {
      cands.push({ idx: m.index, len: m[0].length, y: null, m: +m[1], d: +m[2], pri: 3 });
    }

    cands.sort(function (a, b) { return a.idx - b.idx || a.pri - b.pri || b.len - a.len; });
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      if (c.m >= 1 && c.m <= 12 && c.d >= 1 && c.d <= 31) return c;
    }
    return null;
  }

  /** 在一行里找时间，返回最早出现的候选 */
  function findTime(line) {
    var cands = [];
    var m;

    var reColon = /(上午|下午|晚上|傍晚|凌晨|中午)?\s*(\d{1,2}):(\d{2})(?:\s*(am|pm))?/i;
    if ((m = reColon.exec(line))) {
      cands.push({
        idx: m.index, len: m[0].length, h: +m[2], min: +m[3],
        period: m[1] || '', ampm: (m[4] || '').toLowerCase()
      });
    }

    var reCjk = /(上午|下午|晚上|傍晚|凌晨|中午)?\s*(\d{1,2})\s*(?:时|点|時)(?:\s*(\d{1,2})\s*分)?/;
    if ((m = reCjk.exec(line))) {
      cands.push({
        idx: m.index, len: m[0].length, h: +m[2], min: m[3] ? +m[3] : 0,
        period: m[1] || '', ampm: ''
      });
    }

    var reAmpm = /(上午|下午|晚上|傍晚|凌晨|中午)?\s*(\d{1,2})\s*(am|pm)\b/i;
    if ((m = reAmpm.exec(line))) {
      cands.push({
        idx: m.index, len: m[0].length, h: +m[2], min: 0,
        period: m[1] || '', ampm: m[3].toLowerCase()
      });
    }

    if (!cands.length) return null;
    cands.sort(function (a, b) { return a.idx - b.idx || (b.len - a.len); });
    return cands[0];
  }

  /** 把 12 小时制 / 中文时段换算成 24 小时制 */
  function adjustHour(h, period, ampm) {
    var p = period || '';
    var a = (ampm || '').toLowerCase();
    if (a === 'pm') { if (h < 12) h += 12; return h; }
    if (a === 'am') { if (h === 12) h = 0; return h; }
    if (p === '下午' || p === '晚上' || p === '傍晚') {
      if (p === '晚上' && h === 12) return 0;
      if (h < 12) h += 12;
      return h;
    }
    if (p === '中午') {
      if (h < 11) h += 12;
      return h;
    }
    if (p === '上午' || p === '凌晨') {
      if (h === 12) h = 0;
      return h;
    }
    return h;
  }

  /** 用“墙上时间 + 偏移”生成带时区的 ISO 字符串；自动处理 24:00 这类越界 */
  function isoFor(y, m, d, hh, mm, offset) {
    var w = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
    var sign = offset < 0 ? '-' : '+';
    var abs = Math.abs(offset);
    return w.getUTCFullYear() + '-' + pad(w.getUTCMonth() + 1) + '-' + pad(w.getUTCDate()) + 'T' +
      pad(w.getUTCHours()) + ':' + pad(w.getUTCMinutes()) + ':00' +
      sign + pad(Math.floor(abs / 60)) + ':' + pad(abs % 60);
  }

  /** 去掉日期、时间、时区、星期，剩下的就是直播内容 */
  function extractContent(line, date, time, tzMatch) {
    var spans = [];
    spans.push([date.idx, date.idx + date.len]);
    spans.push([time.idx, time.idx + time.len]);

    var reWeek = /[\(（\[【]\s*(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|月|火|水|木|金|土|日)\s*[\)）\]】]/gi;
    var wm;
    while ((wm = reWeek.exec(line))) spans.push([wm.index, wm.index + wm[0].length]);

    if (tzMatch) spans.push([tzMatch.index, tzMatch.index + tzMatch.len]);

    spans.sort(function (a, b) { return a[0] - b[0]; });

    var out = '';
    var pos = 0;
    for (var i = 0; i < spans.length; i++) {
      if (spans[i][0] > pos) out += line.slice(pos, spans[i][0]);
      if (spans[i][1] > pos) pos = spans[i][1];
    }
    out += line.slice(pos);

    out = out.replace(/^[\s\-–—|•·:,，、]+/, '').replace(/[\s\-–—|•·:,，、]+$/, '');
    return out.replace(/\s+/g, ' ').trim();
  }

  /**
   * 解析整段排程文字
   * @param {string} text
   * @param {{defaultTz?: string, now?: number}} opts  defaultTz 默认 JST；now 用于测试年份推断
   * @returns {{start:string, title:string, tz:string, raw:string}[]}
   */
  function parseSchedule(text, opts) {
    opts = opts || {};
    var defaultTz = (opts.defaultTz || 'JST').toUpperCase();
    var nowMs = typeof opts.now === 'number' ? opts.now : Date.now();
    var lines = normalize(text).split('\n');
    var out = [];
    var tzRe = /(UTC[+-]\d{1,2}(?::?\d{2})?|JST|KST|UTC|GMT|PST|PDT|EST|EDT|CST)\b/i;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;

      var date = findDate(line);
      if (!date) continue;
      var time = findTime(line);
      if (!time) continue;

      var after = time.idx + time.len;
      var tzm = tzRe.exec(line.slice(after));
      if (tzm) tzm.index += after;
      else tzm = tzRe.exec(line);

      var tzName = tzm ? tzm[1].toUpperCase() : defaultTz;
      var offset = offsetOf(tzName);
      var h = adjustHour(time.h, time.period, time.ampm);

      var iso;
      if (date.y != null) {
        iso = isoFor(date.y, date.m, date.d, h, time.min, offset);
      } else {
        // 只看年份：如果这条日期比“现在”早了一个多月，多半是明年的排程（跨年场景）
        var nowSrc = new Date(nowMs + offset * 60000);
        var y = nowSrc.getUTCFullYear();
        iso = isoFor(y, date.m, date.d, h, time.min, offset);
        if (Date.parse(iso) < nowMs - 30 * 24 * 3600 * 1000) {
          iso = isoFor(y + 1, date.m, date.d, h, time.min, offset);
        }
      }

      if (isNaN(Date.parse(iso))) continue;

      var title = extractContent(line, date, time, tzm ? { index: tzm.index, len: tzm[0].length } : null);
      out.push({ start: iso, title: title, tz: tzName, raw: line });
    }

    return out;
  }

  /** 从 YouTube 链接 / @handle / 频道 ID 里提取频道引用 */
  function parseChannelRef(input) {
    var s = String(input || '').trim();
    if (!s) return {};
    var m = /youtube\.com\/channel\/(UC[\w-]+)/i.exec(s);
    if (m) return { channelId: m[1] };
    if (/^UC[\w-]{10,}$/.test(s)) return { channelId: s };
    m = /youtube\.com\/user\/([^\/?#]+)/i.exec(s);
    if (m) return { username: m[1] };
    m = /(?:youtube\.com\/(?:@|c\/))([^\/?#]+)/i.exec(s);
    if (m) return { handle: '@' + m[1] };
    if (s.charAt(0) === '@') return { handle: s };
    if (/^[A-Za-z0-9._-]+$/.test(s)) return { handle: '@' + s };
    return {};
  }

  return {
    parseSchedule: parseSchedule,
    offsetOf: offsetOf,
    isoFor: isoFor,
    parseChannelRef: parseChannelRef
  };
});
