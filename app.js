(function () {
  'use strict';

  var P = window.ScheduleParser;
  var STORE_KEY = 'sonny-schedule:v1';
  var SETTINGS_KEY = 'sonny-schedule:settings:v1';
  var TZ_KEY = 'sonny-schedule:tz';
  var SELECTED_KEY = 'sonny-schedule:selected';
  var YT_KEY = 'sonny-schedule:ytkey';

  var WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var PALETTE = ['#5aa9ff', '#ffd166', '#3ddc97', '#ff7ac6', '#ff9f68', '#a98bff', '#4fd6e0'];

  var TZ_CHOICES = [
    { label: '设备时区', value: 'local' },
    { label: 'JST（UTC+9，主播时区）', value: 'Asia/Tokyo' },
    { label: 'UTC+8（北京时间）', value: 'Asia/Shanghai' }
  ];

  var ADMIN_TZS = [
    { value: 'JST', label: 'JST（UTC+9）' },
    { value: 'UTC+8', label: 'UTC+8（北京时间）' },
    { value: 'UTC', label: 'UTC（UTC+0）' }
  ];

  var DEFAULT_STREAMER = {
    id: 'sonny-brisko',
    name: 'Sonny Brisko',
    youtube: 'https://youtube.com/@sonnybrisko',
    x: 'https://x.com/sonnybrisko',
    tagline: 'NIJISANJI EN · 直播日程',
    color: '#ffd166',
    channelId: ''
  };

  var DEFAULT_DATA = {
    streamers: [DEFAULT_STREAMER],
    updatedAt: '',
    entries: []
  };

  var state = {
    data: null,
    tz: 'local',
    view: 'list',
    filter: 'upcoming',
    selectedStreamer: 'all',
    admin: [],
    adminStreamers: [],
    adminTz: 'JST',
    adminOpen: false,
    calYear: 0,
    calMonth: 0,
    calSelected: '',
    settings: { repo: '', branch: 'main', path: 'schedule.json', token: '' },
    ytKey: ''
  };

  /* ---------------- 小工具 ---------------- */
  function $(sel) { return document.querySelector(sel); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function uid() { return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function uidS() { return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function linkify(text) {
    return text.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  }
  function byStart(a, b) { return Date.parse(a.start) - Date.parse(b.start); }
  function sortEntries(list) { list.sort(byStart); return list; }
  function decodeEntities(s) {
    if (!s) return '';
    var ta = document.createElement('textarea');
    ta.innerHTML = s;
    return ta.value;
  }

  /* ---------------- 数据 ---------------- */
  function normalizeStreamer(s, index) {
    var color = typeof s.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.color) ? s.color : PALETTE[index % PALETTE.length];
    return {
      id: typeof s.id === 'string' && s.id ? s.id : 's-' + (index + 1),
      name: typeof s.name === 'string' && s.name ? s.name : '未命名主播',
      youtube: typeof s.youtube === 'string' ? s.youtube : '',
      x: typeof s.x === 'string' ? s.x : '',
      tagline: typeof s.tagline === 'string' ? s.tagline : '',
      color: color,
      channelId: typeof s.channelId === 'string' ? s.channelId : ''
    };
  }

  function normalizeData(raw) {
    var d = { streamers: [], updatedAt: '', entries: [] };
    if (raw && typeof raw === 'object') {
      var src = null;
      if (Array.isArray(raw.streamers)) src = raw.streamers;
      else if (raw.streamer && typeof raw.streamer === 'object') src = [raw.streamer]; // 旧版单主播兼容

      if (src && src.length) {
        var seen = {};
        d.streamers = src.filter(function (s) { return s && typeof s === 'object'; }).map(function (s, i) {
          var o = normalizeStreamer(s, i);
          if (seen[o.id]) o.id = o.id + '-' + (i + 1);
          seen[o.id] = true;
          return o;
        });
      }

      if (typeof raw.updatedAt === 'string') d.updatedAt = raw.updatedAt;

      if (Array.isArray(raw.entries)) {
        var fallbackId = d.streamers[0] ? d.streamers[0].id : 'unknown';
        d.entries = raw.entries.filter(function (e) {
          return e && typeof e.start === 'string' && !isNaN(Date.parse(e.start));
        }).map(function (e) {
          return {
            id: typeof e.id === 'string' && e.id ? e.id : uid(),
            streamerId: typeof e.streamerId === 'string' && e.streamerId ? e.streamerId : fallbackId,
            start: e.start,
            title: typeof e.title === 'string' ? e.title : '',
            note: typeof e.note === 'string' ? e.note : '',
            link: typeof e.link === 'string' ? e.link : '',
            videoId: typeof e.videoId === 'string' ? e.videoId : '',
            source: typeof e.source === 'string' ? e.source : 'manual'
          };
        });
      }
    }

    if (!d.streamers.length) d.streamers = [normalizeStreamer(clone(DEFAULT_STREAMER), 0)];

    sortEntries(d.entries);
    return d;
  }

  function saveLocal() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state.data)); } catch (e) { /* ignore */ }
  }

  function buildPayload(streamers, entries, updatedAt) {
    return {
      streamers: clone(streamers),
      updatedAt: updatedAt,
      entries: entries.map(function (e) {
        return {
          id: e.id,
          streamerId: e.streamerId,
          start: e.start,
          title: e.title || '',
          note: e.note || '',
          link: e.link || '',
          videoId: e.videoId || '',
          source: e.source || 'manual'
        };
      })
    };
  }

  function streamerById(id) {
    var list = state.data.streamers;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function streamerName(id) {
    var s = streamerById(id);
    return s ? s.name : '未知主播';
  }
  function streamerColor(id) {
    var s = streamerById(id);
    return s ? s.color : '#5aa9ff';
  }
  function selectedEntries() {
    var sel = state.selectedStreamer;
    if (!sel || sel === 'all') return state.data.entries;
    return state.data.entries.filter(function (e) { return e.streamerId === sel; });
  }
  function showStreamerBadges() {
    return state.data.streamers.length > 1 && (!state.selectedStreamer || state.selectedStreamer === 'all');
  }

  /* ---------------- 时区与日期 ---------------- */
  function displayTZ() { return state.tz === 'local' ? undefined : state.tz; }

  var dtfCache = {};
  function getFormatter(tz) {
    var key = tz || '__local__';
    if (!dtfCache[key]) {
      dtfCache[key] = new Intl.DateTimeFormat('en-US', {
        timeZone: tz || undefined,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
    }
    return dtfCache[key];
  }

  function partsInZone(iso, tz) {
    var t = typeof iso === 'number' ? iso : Date.parse(iso);
    if (isNaN(t)) return null;
    var parts = {};
    getFormatter(tz).formatToParts(new Date(t)).forEach(function (p) { parts[p.type] = p.value; });
    return { y: +parts.year, m: +parts.month, d: +parts.day, hh: +parts.hour, mm: +parts.minute };
  }

  function partsByOffset(iso, offset) {
    var t = Date.parse(iso);
    if (isNaN(t)) return null;
    var w = new Date(t + offset * 60000);
    return {
      date: w.getUTCFullYear() + '-' + pad(w.getUTCMonth() + 1) + '-' + pad(w.getUTCDate()),
      time: pad(w.getUTCHours()) + ':' + pad(w.getUTCMinutes())
    };
  }

  function weekdayOf(y, m, d) { return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }

  function fmtDuration(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var days = Math.floor(s / 86400); s %= 86400;
    var h = Math.floor(s / 3600); s %= 3600;
    var min = Math.floor(s / 60);
    var sec = s % 60;
    var out = [];
    if (days) out.push(days + ' 天');
    if (days || h) out.push(h + ' 小时');
    out.push(min + ' 分');
    out.push(sec + ' 秒');
    return out.join(' ');
  }

  /* ---------------- 主视图渲染 ---------------- */
  function renderHeader() {
    var cur = null;
    if (state.selectedStreamer && state.selectedStreamer !== 'all') cur = streamerById(state.selectedStreamer);
    else if (state.data.streamers.length === 1) cur = state.data.streamers[0];

    var name, tagline;
    if (cur) {
      name = cur.name;
      tagline = cur.tagline || '直播日程';
      $('#linkYoutube').classList.toggle('hidden', !cur.youtube);
      $('#linkX').classList.toggle('hidden', !cur.x);
      $('#linkYoutube').href = cur.youtube || '#';
      $('#linkX').href = cur.x || '#';
    } else {
      name = '全部主播';
      tagline = state.data.streamers.length + ' 位主播 · 直播日程';
      $('#linkYoutube').classList.add('hidden');
      $('#linkX').classList.add('hidden');
    }

    $('#streamerName').textContent = name;
    $('#streamerTag').textContent = tagline;
    $('#avatar').textContent = (name || '直').trim().split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase();
    document.title = (cur ? cur.name + ' · ' : '') + '直播日程';
  }

  function renderPills() {
    var el = $('#pills');
    var multi = state.data.streamers.length > 1;
    var html = '';

    if (multi) {
      var activeAll = state.selectedStreamer === 'all';
      html += '<button class="pill' + (activeAll ? ' active' : '') + '" data-streamer="all" role="tab">' +
        '<span class="pill-dot all"></span>全部</button>';
    }

    state.data.streamers.forEach(function (s) {
      var active = state.selectedStreamer === s.id || (!multi && state.selectedStreamer === 'all');
      html += '<button class="pill' + (active ? ' active' : '') + '" data-streamer="' + esc(s.id) + '" role="tab">' +
        '<span class="pill-dot" style="background:' + esc(s.color) + '"></span>' + esc(s.name) + '</button>';
    });

    el.innerHTML = html;
    el.classList.toggle('hidden', !multi);
  }

  function renderNext() {
    var now = Date.now();
    var entries = selectedEntries();
    var live = null;
    var next = null;
    for (var i = 0; i < entries.length; i++) {
      var t = Date.parse(entries[i].start);
      if (isNaN(t)) continue;
      if (t > now) { next = entries[i]; break; }
      if (now - t < 4 * 3600 * 1000) live = entries[i];
    }

    var target = live || next;
    var heroEl = $('#hero');
    var titleEl = $('#nextTitle');
    var metaEl = $('#nextMeta');
    var cdEl = $('#nextCountdown');

    if (!target) {
      heroEl.classList.add('empty');
      titleEl.textContent = '暂无排程';
      metaEl.textContent = '';
      cdEl.textContent = '';
      return;
    }

    heroEl.classList.remove('empty');
    var p = partsInZone(target.start, displayTZ());
    var wd = WEEKDAYS[weekdayOf(p.y, p.m, p.d)];
    titleEl.textContent = target.title || '未命名直播';
    var prefix = state.data.streamers.length > 1 ? streamerName(target.streamerId) + ' · ' : '';
    metaEl.textContent = prefix + p.y + '/' + pad(p.m) + '/' + pad(p.d) + ' ' + wd + ' ' + pad(p.hh) + ':' + pad(p.mm);

    var tt = Date.parse(target.start);
    if (tt > now) cdEl.textContent = '距离开始还有 ' + fmtDuration(tt - now);
    else cdEl.textContent = '已开始 ' + fmtDuration(now - tt) + '（可能正在直播）';
  }

  function eventCard(e, now) {
    var p = partsInZone(e.start, displayTZ());
    if (!p) return '';
    var t = Date.parse(e.start);
    var status = t > now ? 'upcoming' : (now - t < 4 * 3600 * 1000 ? 'live' : 'past');
    var statusText = status === 'upcoming' ? '即将开始' : (status === 'live' ? '可能直播中' : '已结束');
    var badge = showStreamerBadges()
      ? '<span class="badge"><i style="background:' + esc(streamerColor(e.streamerId)) + '"></i>' + esc(streamerName(e.streamerId)) + '</span>'
      : '';
    var link = e.link
      ? '<div class="event-note"><a href="' + esc(e.link) + '" target="_blank" rel="noopener noreferrer">前往 YouTube 观看</a></div>'
      : '';
    return '<div class="event-card ' + status + '">' +
      '<div class="event-time">' + pad(p.hh) + ':' + pad(p.mm) + '</div>' +
      '<div class="event-body">' + badge +
        '<div class="event-title">' + esc(e.title || '未命名直播') + '</div>' +
        (e.note ? '<div class="event-note">' + linkify(esc(e.note)) + '</div>' : '') +
        link +
      '</div>' +
      '<div class="event-status ' + status + '">' + statusText + '</div>' +
      '</div>';
  }

  function renderList() {
    var el = $('#listView');
    var now = Date.now();
    var list = selectedEntries().slice();

    if (state.filter === 'upcoming') {
      list = list.filter(function (e) {
        var t = Date.parse(e.start);
        return !isNaN(t) && now - t < 4 * 3600 * 1000;
      });
    }

    if (!list.length) {
      var msg = state.data.entries.length
        ? '暂时没有即将开始的直播'
        : '还没有排程。点右上角「管理」，添加主播并从 X / YouTube 录入排程。';
      el.innerHTML = '<div class="empty">' + esc(msg) + '</div>';
      return;
    }

    var tz = displayTZ();
    var groups = [];
    list.forEach(function (e) {
      var p = partsInZone(e.start, tz);
      if (!p) return;
      var key = p.y + '-' + pad(p.m) + '-' + pad(p.d);
      var g = groups[groups.length - 1];
      if (!g || g.key !== key) {
        g = { key: key, p: p, items: [] };
        groups.push(g);
      }
      g.items.push(e);
    });

    el.innerHTML = groups.map(function (g) {
      var wd = WEEKDAYS[weekdayOf(g.p.y, g.p.m, g.p.d)];
      var label = g.p.m + '/' + g.p.d + ' ' + wd;
      return '<div class="day-group">' +
        '<div class="day-label">' + label + '</div>' +
        '<div class="day-events">' + g.items.map(function (e) { return eventCard(e, now); }).join('') + '</div>' +
        '</div>';
    }).join('');
  }

  /* ---------------- 日历 ---------------- */
  function ensureCalMonth() {
    if (state.calYear) return;
    var tz = displayTZ();
    var nowParts = partsInZone(Date.now(), tz);
    var target = null;
    var entries = selectedEntries();
    for (var i = 0; i < entries.length; i++) {
      if (Date.parse(entries[i].start) > Date.now()) { target = entries[i]; break; }
    }
    var tp = target ? partsInZone(target.start, tz) : nowParts;
    state.calYear = tp.y;
    state.calMonth = tp.m;
  }

  function renderCalendar() {
    ensureCalMonth();

    var el = $('#calendarView');
    var tz = displayTZ();
    var nowParts = partsInZone(Date.now(), tz);

    var map = {};
    selectedEntries().forEach(function (e) {
      var p = partsInZone(e.start, tz);
      if (!p) return;
      var key = p.y + '-' + pad(p.m) + '-' + pad(p.d);
      (map[key] = map[key] || []).push(e);
    });

    var y = state.calYear;
    var m = state.calMonth;
    var firstDay = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    var startOffset = (firstDay + 6) % 7; // 周一开头
    var daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();

    var cells = '';
    for (var b = 0; b < startOffset; b++) cells += '<div class="cal-cell blank"></div>';
    for (var d = 1; d <= daysInMonth; d++) {
      var key = y + '-' + pad(m) + '-' + pad(d);
      var evs = map[key] || [];
      var cls = 'cal-cell' +
        (nowParts.y === y && nowParts.m === m && nowParts.d === d ? ' today' : '') +
        (state.calSelected === key ? ' selected' : '') +
        (evs.length ? ' has-event' : '');
      var dots = '';
      if (evs.length) {
        for (var k = 0; k < Math.min(3, evs.length); k++) {
          var col = state.data.streamers.length > 1 ? streamerColor(evs[k].streamerId) : '#5aa9ff';
          dots += '<i style="background:' + esc(col) + '"></i>';
        }
        dots = '<span class="cal-dots">' + dots + '</span>';
      }
      cells += '<button class="' + cls + '" data-date="' + key + '">' +
        '<span class="cal-day">' + d + '</span>' + dots + '</button>';
    }

    var weekdays = ['一', '二', '三', '四', '五', '六', '日'].map(function (w) {
      return '<div class="cal-weekday">' + w + '</div>';
    }).join('');

    var head = '<div class="cal-head">' +
      '<button class="icon-btn" data-cal="prev" aria-label="上个月">‹</button>' +
      '<div class="cal-title">' + y + ' 年 ' + m + ' 月</div>' +
      '<button class="icon-btn" data-cal="next" aria-label="下个月">›</button>' +
      '</div>';

    var detail;
    var selEvents = state.calSelected ? (map[state.calSelected] || []) : [];
    if (state.calSelected && selEvents.length) {
      detail = '<div class="cal-detail">' +
        '<div class="day-label">' + state.calSelected.replace(/-/g, '/') + '</div>' +
        '<div class="day-events">' + selEvents.map(function (e) { return eventCard(e, Date.now()); }).join('') + '</div>' +
        '</div>';
    } else if (state.calSelected) {
      detail = '<div class="cal-detail"><p class="hint">这一天没有排程。</p></div>';
    } else {
      detail = '<div class="cal-detail"><p class="hint">点击有圆点的日期查看当天直播。</p></div>';
    }

    el.innerHTML = head + '<div class="cal-grid">' + weekdays + cells + '</div>' + detail;
  }

  function shiftMonth(delta) {
    var m = state.calMonth + delta;
    var y = state.calYear;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    state.calYear = y;
    state.calMonth = m;
    state.calSelected = '';
  }

  function renderFooter() {
    var el = $('#updatedAt');
    if (!state.data.updatedAt) { el.textContent = '尚未更新'; return; }
    var p = partsInZone(state.data.updatedAt, displayTZ());
    if (!p) { el.textContent = '尚未更新'; return; }
    el.textContent = '数据更新于 ' + p.y + '/' + pad(p.m) + '/' + pad(p.d) + ' ' + pad(p.hh) + ':' + pad(p.mm);
  }

  function renderAll() {
    if (state.selectedStreamer !== 'all' && !streamerById(state.selectedStreamer)) {
      state.selectedStreamer = 'all';
    }
    renderHeader();
    renderPills();
    renderNext();
    renderList();
    if (state.view === 'calendar') renderCalendar();
    renderFooter();
    $('#filterField').hidden = state.view !== 'list';
  }

  /* ---------------- 草稿提示 ---------------- */
  function showDraftBanner(local) {
    var el = $('#draftBanner');
    var p = partsInZone(local.updatedAt, displayTZ());
    var when = p ? (p.y + '/' + pad(p.m) + '/' + pad(p.d) + ' ' + pad(p.hh) + ':' + pad(p.mm)) : '';
    el.innerHTML = '<span>本设备有未发布的修改' + (when ? '（' + esc(when) + '）' : '') + '</span>' +
      '<span class="banner-actions">' +
      '<button id="loadDraft" class="btn primary">载入草稿</button>' +
      '<button id="ignoreDraft" class="btn ghost">忽略</button>' +
      '</span>';
    el.classList.remove('hidden');
    $('#loadDraft').addEventListener('click', function () {
      state.data = local;
      saveLocal();
      el.classList.add('hidden');
      renderAll();
      toast('已载入本设备草稿');
    });
    $('#ignoreDraft').addEventListener('click', function () { el.classList.add('hidden'); });
  }

  /* ---------------- 管理面板：主播 ---------------- */
  function findAdminStreamer(id) {
    for (var i = 0; i < state.adminStreamers.length; i++) {
      if (state.adminStreamers[i].id === id) return state.adminStreamers[i];
    }
    return null;
  }

  function renderAdminStreamers() {
    var el = $('#adminStreamers');
    if (!state.adminStreamers.length) {
      el.innerHTML = '<p class="hint">还没有主播，点下面「添加主播」。</p>';
      return;
    }
    el.innerHTML = state.adminStreamers.map(function (s) {
      return '<div class="streamer-row" data-id="' + esc(s.id) + '">' +
        '<input type="color" class="s-color" value="' + esc(s.color) + '" aria-label="颜色">' +
        '<input type="text" class="s-name" value="' + esc(s.name) + '" placeholder="主播名">' +
        '<input type="text" class="s-x" value="' + esc(s.x) + '" placeholder="X 链接 https://x.com/...">' +
        '<input type="text" class="s-yt" value="' + esc(s.youtube) + '" placeholder="YouTube 链接 / @handle / 频道ID">' +
        '<button class="icon-btn s-del" title="删除主播" aria-label="删除主播">✕</button>' +
        '</div>';
    }).join('');
  }

  function syncStreamersFromDOM() {
    var rows = document.querySelectorAll('#adminStreamers .streamer-row');
    var map = {};
    state.adminStreamers.forEach(function (s) { map[s.id] = s; });
    rows.forEach(function (row) {
      var s = map[row.dataset.id];
      if (!s) return;
      var name = row.querySelector('.s-name').value.trim();
      var x = row.querySelector('.s-x').value.trim();
      var yt = row.querySelector('.s-yt').value.trim();
      var color = row.querySelector('.s-color').value;
      if (s.youtube !== yt) s.channelId = '';
      s.name = name || '未命名主播';
      s.x = x;
      s.youtube = yt;
      s.color = color;
    });
  }

  function onStreamerInput(ev) {
    var row = ev.target.closest('.streamer-row');
    if (!row) return;
    var s = findAdminStreamer(row.dataset.id);
    if (!s) return;
    if (ev.target.classList.contains('s-name')) {
      s.name = ev.target.value;
      fillAdminStreamerSelects();
    } else if (ev.target.classList.contains('s-x')) {
      s.x = ev.target.value;
    } else if (ev.target.classList.contains('s-yt')) {
      if (s.youtube !== ev.target.value) s.channelId = '';
      s.youtube = ev.target.value;
    } else if (ev.target.classList.contains('s-color')) {
      s.color = ev.target.value;
    }
  }

  function fillAdminStreamerSelects() {
    var cur = state.selectedStreamer;
    ['#parseStreamer', '#syncStreamer'].forEach(function (sel) {
      var el = $(sel);
      var prev = el.value;
      el.innerHTML = state.adminStreamers.map(function (s) {
        return '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>';
      }).join('');
      var want = '';
      if (prev && state.adminStreamers.some(function (s) { return s.id === prev; })) want = prev;
      else if (cur && cur !== 'all' && state.adminStreamers.some(function (s) { return s.id === cur; })) want = cur;
      else if (state.adminStreamers.length) want = state.adminStreamers[0].id;
      if (want) el.value = want;
    });
  }

  function addStreamer() {
    syncStreamersFromDOM();
    state.adminStreamers.push({
      id: uidS(),
      name: '新主播',
      youtube: '',
      x: '',
      tagline: '',
      color: PALETTE[state.adminStreamers.length % PALETTE.length],
      channelId: ''
    });
    renderAdminStreamers();
    fillAdminStreamerSelects();
    renderAdmin();
  }

  function deleteStreamer(id) {
    if (state.adminStreamers.length <= 1) { toast('至少保留一个主播'); return; }
    syncStreamersFromDOM();
    var s = findAdminStreamer(id);
    var name = s ? s.name : '该主播';
    var count = state.admin.filter(function (e) { return e.streamerId === id; }).length;
    if (!window.confirm('删除主播「' + name + '」' + (count ? '及其 ' + count + ' 条排程' : '') + '？')) return;
    state.adminStreamers = state.adminStreamers.filter(function (x) { return x.id !== id; });
    state.admin = state.admin.filter(function (e) { return e.streamerId !== id; });
    renderAdminStreamers();
    fillAdminStreamerSelects();
    renderAdmin();
  }

  /* ---------------- 管理面板：排程 ---------------- */
  function streamerOptions(selectedId) {
    return state.adminStreamers.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === selectedId ? ' selected' : '') + '>' + esc(s.name) + '</option>';
    }).join('');
  }

  function renderAdmin() {
    var el = $('#adminEntries');
    var offset = P.offsetOf(state.adminTz);

    if (!state.admin.length) {
      el.innerHTML = '<p class="hint">还没有记录。上面粘贴解析、从 YouTube 同步，或点「添加一行」。</p>';
      return;
    }

    el.innerHTML = state.admin.map(function (e) {
      var w = partsByOffset(e.start, offset) || { date: '', time: '' };
      return '<div class="entry-row" data-id="' + esc(e.id) + '">' +
        '<input type="date" class="e-date" value="' + w.date + '" aria-label="日期">' +
        '<input type="time" class="e-time" value="' + w.time + '" aria-label="时间">' +
        '<select class="e-streamer" aria-label="主播">' + streamerOptions(e.streamerId) + '</select>' +
        '<input type="text" class="e-title" value="' + esc(e.title) + '" placeholder="内容 / 标题">' +
        '<input type="text" class="e-note" value="' + esc(e.note) + '" placeholder="备注（可选）">' +
        '<button class="icon-btn e-del" title="删除" aria-label="删除">✕</button>' +
        '</div>';
    }).join('');
  }

  function openAdmin() {
    state.admin = clone(state.data.entries);
    state.adminStreamers = clone(state.data.streamers);
    $('#pasteArea').value = '';
    $('#ytKey').value = state.ytKey;
    $('#ghRepo').value = state.settings.repo;
    $('#ghBranch').value = state.settings.branch;
    $('#ghPath').value = state.settings.path;
    $('#ghToken').value = state.settings.token;
    $('#publishStatus').textContent = '';
    $('#publishStatus').className = 'status';
    $('#syncStatus').textContent = '';
    $('#syncStatus').className = 'status';

    fillAdminStreamerSelects();
    renderAdminStreamers();
    renderAdmin();

    $('#adminModal').classList.remove('hidden');
    document.body.classList.add('no-scroll');
    state.adminOpen = true;
  }

  function closeAdmin() {
    $('#adminModal').classList.add('hidden');
    document.body.classList.remove('no-scroll');
    state.adminOpen = false;
  }

  function syncAdminFromDOM() {
    var rows = document.querySelectorAll('#adminEntries .entry-row');
    var map = {};
    state.admin.forEach(function (e) { map[e.id] = e; });
    var invalid = 0;

    rows.forEach(function (row) {
      var e = map[row.dataset.id];
      if (!e) return;
      e.title = row.querySelector('.e-title').value;
      e.note = row.querySelector('.e-note').value;
      var sel = row.querySelector('.e-streamer');
      if (sel) e.streamerId = sel.value;

      var date = row.querySelector('.e-date').value;
      var time = row.querySelector('.e-time').value;
      if (!date || !time) {
        invalid++;
        e.start = '';
        return;
      }
      var dp = date.split('-').map(Number);
      var tp = time.split(':').map(Number);
      e.start = P.isoFor(dp[0], dp[1], dp[2], tp[0], tp[1], P.offsetOf(state.adminTz));
    });

    return invalid;
  }

  function onAdminInput(ev) {
    var row = ev.target.closest('.entry-row');
    if (!row) return;
    var entry = null;
    for (var i = 0; i < state.admin.length; i++) {
      if (state.admin[i].id === row.dataset.id) { entry = state.admin[i]; break; }
    }
    if (!entry) return;

    if (ev.target.classList.contains('e-title')) entry.title = ev.target.value;
    else if (ev.target.classList.contains('e-note')) entry.note = ev.target.value;
    else if (ev.target.classList.contains('e-streamer')) entry.streamerId = ev.target.value;
    else if (ev.target.classList.contains('e-date') || ev.target.classList.contains('e-time')) {
      var date = row.querySelector('.e-date').value;
      var time = row.querySelector('.e-time').value;
      if (date && time) {
        var dp = date.split('-').map(Number);
        var tp = time.split(':').map(Number);
        entry.start = P.isoFor(dp[0], dp[1], dp[2], tp[0], tp[1], P.offsetOf(state.adminTz));
      }
    }
  }

  function doParse() {
    var text = $('#pasteArea').value;
    if (!text.trim()) { toast('先把 X 上的排程文字粘进来'); return; }

    syncAdminFromDOM();
    var streamerId = $('#parseStreamer').value;
    if (!streamerId) { toast('请先添加并选择主播'); return; }

    state.adminTz = $('#parseTz').value;

    var found = P.parseSchedule(text, { defaultTz: state.adminTz });
    if (!found.length) {
      toast('没识别到带日期和时间的行，请检查格式');
      return;
    }

    found.forEach(function (e) {
      state.admin.push({
        id: uid(),
        streamerId: streamerId,
        start: e.start,
        title: e.title || '未命名直播',
        note: '',
        link: '',
        videoId: '',
        source: 'x'
      });
    });

    state.admin.sort(byStart);
    renderAdmin();
    toast('解析到 ' + found.length + ' 条，已加入 ' + streamerName(streamerId) + '，请核对');
  }

  function addRow() {
    syncAdminFromDOM();
    var streamerId = $('#parseStreamer').value;
    if (!streamerId) { toast('请先添加并选择主播'); return; }
    var offset = P.offsetOf(state.adminTz);
    var nowSrc = new Date(Date.now() + offset * 60000);
    state.admin.push({
      id: uid(),
      streamerId: streamerId,
      start: P.isoFor(nowSrc.getUTCFullYear(), nowSrc.getUTCMonth() + 1, nowSrc.getUTCDate(), 20, 0, offset),
      title: '',
      note: '',
      link: '',
      videoId: '',
      source: 'manual'
    });
    renderAdmin();
  }

  function collectGood() {
    return state.admin.filter(function (e) {
      return e.start && !isNaN(Date.parse(e.start));
    });
  }

  function applyWorking() {
    syncStreamersFromDOM();
    var invalid = syncAdminFromDOM();
    var good = collectGood();
    var streamers = state.adminStreamers.length ? state.adminStreamers : clone(state.data.streamers);
    state.data = buildPayload(streamers, good, new Date().toISOString());
    sortEntries(state.data.entries);
    state.calSelected = '';
    saveLocal();
    renderAll();
    if (invalid > 0) toast('已保存，忽略了 ' + invalid + ' 条缺日期/时间的记录');
    else toast('已保存到本设备');
  }

  function download(filename, text) {
    var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function doExport() {
    syncStreamersFromDOM();
    syncAdminFromDOM();
    var good = collectGood();
    sortEntries(good);
    var payload = buildPayload(
      state.adminStreamers.length ? state.adminStreamers : clone(state.data.streamers),
      good,
      new Date().toISOString()
    );
    download('schedule.json', JSON.stringify(payload, null, 2));
    toast('已导出 schedule.json，替换仓库里的同名文件即可');
  }

  /* ---------------- YouTube 半自动同步 ---------------- */
  async function resolveChannelId(streamer, key) {
    if (streamer.channelId) return streamer.channelId;
    var ref = P.parseChannelRef(streamer.youtube);
    if (ref.channelId) {
      streamer.channelId = ref.channelId;
      return ref.channelId;
    }
    var param;
    if (ref.handle) param = 'forHandle=' + encodeURIComponent(ref.handle);
    else if (ref.username) param = 'forUsername=' + encodeURIComponent(ref.username);
    else throw new Error('无法识别 YouTube 频道，请填完整链接（youtube.com/@xxx 或 youtube.com/channel/UC...）');

    var url = 'https://www.googleapis.com/youtube/v3/channels?part=id&key=' + encodeURIComponent(key) + '&' + param;
    var res = await fetch(url);
    if (!res.ok) {
      var msg = await res.text();
      throw new Error('解析频道失败（' + res.status + '）' + (msg ? '：' + msg.slice(0, 140) : ''));
    }
    var data = await res.json();
    if (!data.items || !data.items.length) throw new Error('没找到该 YouTube 频道，请检查链接');
    streamer.channelId = data.items[0].id;
    return streamer.channelId;
  }

  async function youtubeUpcoming(channelId, key) {
    var searchUrl = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&eventType=upcoming&order=date&maxResults=50' +
      '&channelId=' + encodeURIComponent(channelId) + '&key=' + encodeURIComponent(key);
    var res = await fetch(searchUrl);
    if (!res.ok) {
      var msg = await res.text();
      throw new Error('YouTube 搜索失败（' + res.status + '）' + (msg ? '：' + msg.slice(0, 140) : ''));
    }
    var data = await res.json();
    var ids = (data.items || []).map(function (it) { return it.id && it.id.videoId; }).filter(Boolean);
    if (!ids.length) return [];

    var listUrl = 'https://www.googleapis.com/youtube/v3/videos?part=snippet,liveStreamingDetails&id=' +
      ids.join(',') + '&key=' + encodeURIComponent(key);
    var vres = await fetch(listUrl);
    if (!vres.ok) {
      var vmsg = await vres.text();
      throw new Error('读取直播详情失败（' + vres.status + '）' + (vmsg ? '：' + vmsg.slice(0, 140) : ''));
    }
    var vdata = await vres.json();
    var out = [];
    (vdata.items || []).forEach(function (v) {
      var ld = v.liveStreamingDetails || {};
      var start = ld.scheduledStartTime;
      if (!start) return;
      out.push({
        videoId: v.id,
        start: start,
        title: decodeEntities((v.snippet && v.snippet.title) || '') || '未命名直播',
        url: 'https://www.youtube.com/watch?v=' + v.id
      });
    });
    out.sort(function (a, b) { return Date.parse(a.start) - Date.parse(b.start); });
    return out;
  }

  function mergeYoutube(items, streamerId) {
    var added = 0;
    var updated = 0;
    items.forEach(function (it) {
      var found = null;
      for (var i = 0; i < state.admin.length; i++) {
        var e = state.admin[i];
        if (e.streamerId !== streamerId) continue;
        if ((it.videoId && e.videoId === it.videoId) || Math.abs(Date.parse(e.start) - Date.parse(it.start)) < 60000) {
          found = e;
          break;
        }
      }
      if (found) {
        found.start = it.start;
        found.title = it.title;
        found.link = it.url;
        found.videoId = it.videoId;
        if (!found.source) found.source = 'youtube';
        updated++;
      } else {
        state.admin.push({
          id: uid(),
          streamerId: streamerId,
          start: it.start,
          title: it.title,
          note: '',
          link: it.url,
          videoId: it.videoId,
          source: 'youtube'
        });
        added++;
      }
    });
    return { added: added, updated: updated };
  }

  async function doYoutubeSync() {
    syncStreamersFromDOM();
    syncAdminFromDOM();
    fillAdminStreamerSelects();

    var streamerId = $('#syncStreamer').value;
    var streamer = null;
    for (var i = 0; i < state.adminStreamers.length; i++) {
      if (state.adminStreamers[i].id === streamerId) { streamer = state.adminStreamers[i]; break; }
    }
    if (!streamer) { toast('请先添加并选择主播'); return; }
    if (!streamer.youtube) { toast('请先在「主播管理」里填写该主播的 YouTube 链接'); return; }

    var key = $('#ytKey').value.trim();
    if (!key) { toast('请先填写 YouTube API Key'); return; }
    state.ytKey = key;
    try { localStorage.setItem(YT_KEY, key); } catch (e) { /* ignore */ }

    var btn = $('#syncBtn');
    var status = $('#syncStatus');
    btn.disabled = true;
    status.className = 'status';
    status.textContent = '正在解析频道…';

    try {
      var channelId = await resolveChannelId(streamer, key);
      status.textContent = '正在读取即将开始的直播…';
      var items = await youtubeUpcoming(channelId, key);
      var r = mergeYoutube(items, streamer.id);
      state.admin.sort(byStart);
      renderAdmin();

      status.className = 'status ok';
      status.textContent = '同步完成：新增 ' + r.added + ' 条，更新 ' + r.updated + ' 条' +
        (items.length ? '' : '（该频道目前没有已排定的直播）') + '。请核对后保存或发布。';
      toast('YouTube 同步完成：新增 ' + r.added + '，更新 ' + r.updated);
    } catch (err) {
      status.className = 'status err';
      status.textContent = '同步失败：' + (err && err.message ? err.message : String(err));
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------------- 保存与 GitHub 发布 ---------------- */
  function b64utf8(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function saveSettingsFromDOM() {
    state.settings = {
      repo: $('#ghRepo').value.trim(),
      branch: $('#ghBranch').value.trim() || 'main',
      path: $('#ghPath').value.trim() || 'schedule.json',
      token: $('#ghToken').value.trim()
    };
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) { /* ignore */ }
    toast('设置已保存');
  }

  async function publishGitHub(text) {
    var s = state.settings;
    if (!s.repo) throw new Error('请先填写仓库 owner/repo');
    if (!s.token) throw new Error('请先填写 GitHub Token');

    var branch = s.branch || 'main';
    var path = (s.path || 'schedule.json').replace(/^\/+/, '');
    var api = 'https://api.github.com/repos/' + s.repo + '/contents/' +
      path.split('/').map(encodeURIComponent).join('/');
    var headers = {
      'Authorization': 'Bearer ' + s.token,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };

    var getRes = await fetch(api + '?ref=' + encodeURIComponent(branch), {
      headers: headers,
      cache: 'no-store'
    });

    var sha = null;
    if (getRes.ok) {
      var info = await getRes.json();
      sha = info.sha;
    } else if (getRes.status !== 404) {
      var msg = await getRes.text();
      throw new Error('读取文件失败（' + getRes.status + '）' + (msg ? '：' + msg.slice(0, 160) : ''));
    }

    var body = {
      message: '更新直播日程 (' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC)',
      content: b64utf8(text),
      branch: branch
    };
    if (sha) body.sha = sha;

    var putRes = await fetch(api, {
      method: 'PUT',
      headers: headers,
      body: JSON.stringify(body)
    });
    if (!putRes.ok) {
      var msg2 = await putRes.text();
      throw new Error('提交失败（' + putRes.status + '）' + (msg2 ? '：' + msg2.slice(0, 160) : ''));
    }
  }

  async function doPublish() {
    syncStreamersFromDOM();
    var invalid = syncAdminFromDOM();
    var good = collectGood();
    if (!window.confirm('确认把当前 ' + good.length + ' 条排程发布到 GitHub？')) return;

    saveSettingsFromDOM();

    var btn = $('#publishBtn');
    var status = $('#publishStatus');
    btn.disabled = true;
    status.className = 'status';
    status.textContent = '正在提交到 GitHub…';

    try {
      var updatedAt = new Date().toISOString();
      var streamers = state.adminStreamers.length ? state.adminStreamers : clone(state.data.streamers);
      var payload = buildPayload(streamers, good, updatedAt);
      sortEntries(payload.entries);
      await publishGitHub(JSON.stringify(payload, null, 2));

      state.data = payload;
      saveLocal();
      state.calSelected = '';
      renderAll();

      status.className = 'status ok';
      status.textContent = '已发布。GitHub Pages 大约 1 分钟后生效，刷新页面即可看到。' +
        (invalid ? '（忽略了 ' + invalid + ' 条不完整记录）' : '');
      toast('发布成功');
    } catch (err) {
      status.className = 'status err';
      status.textContent = '发布失败：' + (err && err.message ? err.message : String(err));
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------------- 提示 ---------------- */
  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2800);
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    $('#tzSelect').addEventListener('change', function (ev) {
      state.tz = ev.target.value;
      try { localStorage.setItem(TZ_KEY, state.tz); } catch (e) { /* ignore */ }
      state.calSelected = '';
      renderAll();
    });

    $('#filterSelect').addEventListener('change', function (ev) {
      state.filter = ev.target.value;
      renderList();
    });

    $('#pills').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.pill');
      if (!btn) return;
      state.selectedStreamer = btn.dataset.streamer;
      try { localStorage.setItem(SELECTED_KEY, state.selectedStreamer); } catch (e) { /* ignore */ }
      state.calYear = 0;
      state.calMonth = 0;
      state.calSelected = '';
      renderAll();
    });

    document.querySelectorAll('.seg').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.view = btn.dataset.view;
        document.querySelectorAll('.seg').forEach(function (b) {
          b.classList.toggle('active', b === btn);
        });
        $('#listView').classList.toggle('hidden', state.view !== 'list');
        $('#calendarView').classList.toggle('hidden', state.view !== 'calendar');
        renderAll();
      });
    });

    $('#openAdmin').addEventListener('click', openAdmin);
    $('#closeAdmin').addEventListener('click', closeAdmin);
    $('#adminModal').addEventListener('click', function (ev) {
      if (ev.target === $('#adminModal')) closeAdmin();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && state.adminOpen) closeAdmin();
    });

    $('#parseBtn').addEventListener('click', doParse);
    $('#parseTz').addEventListener('change', function (ev) {
      syncAdminFromDOM();
      state.adminTz = ev.target.value;
      renderAdmin();
    });

    $('#addStreamerBtn').addEventListener('click', addStreamer);
    $('#adminStreamers').addEventListener('input', onStreamerInput);
    $('#adminStreamers').addEventListener('change', onStreamerInput);
    $('#adminStreamers').addEventListener('click', function (ev) {
      var del = ev.target.closest('.s-del');
      if (!del) return;
      var row = del.closest('.streamer-row');
      deleteStreamer(row.dataset.id);
    });

    $('#syncBtn').addEventListener('click', doYoutubeSync);

    $('#addRowBtn').addEventListener('click', addRow);
    $('#clearAllBtn').addEventListener('click', function () {
      if (!state.admin.length) { toast('列表已经是空的'); return; }
      if (!window.confirm('确定清空全部 ' + state.admin.length + ' 条排程吗？')) return;
      syncAdminFromDOM();
      state.admin = [];
      renderAdmin();
    });

    $('#applyBtn').addEventListener('click', applyWorking);
    $('#exportBtn').addEventListener('click', doExport);
    $('#saveSettingsBtn').addEventListener('click', saveSettingsFromDOM);
    $('#publishBtn').addEventListener('click', doPublish);

    $('#adminEntries').addEventListener('input', onAdminInput);
    $('#adminEntries').addEventListener('change', onAdminInput);
    $('#adminEntries').addEventListener('click', function (ev) {
      var del = ev.target.closest('.e-del');
      if (!del) return;
      var row = del.closest('.entry-row');
      syncAdminFromDOM();
      state.admin = state.admin.filter(function (e) { return e.id !== row.dataset.id; });
      renderAdmin();
    });

    $('#calendarView').addEventListener('click', function (ev) {
      var nav = ev.target.closest('[data-cal]');
      if (nav) {
        shiftMonth(nav.dataset.cal === 'next' ? 1 : -1);
        renderCalendar();
        return;
      }
      var cell = ev.target.closest('.cal-cell[data-date]');
      if (cell) {
        state.calSelected = cell.dataset.date;
        renderCalendar();
      }
    });
  }

  /* ---------------- 初始化 ---------------- */
  function buildSelects() {
    var tzSel = $('#tzSelect');
    TZ_CHOICES.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c.value;
      o.textContent = c.label;
      tzSel.appendChild(o);
    });
    var parseTz = $('#parseTz');
    ADMIN_TZS.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c.value;
      o.textContent = c.label;
      parseTz.appendChild(o);
    });
  }

  async function init() {
    buildSelects();

    try { state.tz = localStorage.getItem(TZ_KEY) || 'local'; } catch (e) { state.tz = 'local'; }
    $('#tzSelect').value = state.tz;

    try { state.selectedStreamer = localStorage.getItem(SELECTED_KEY) || 'all'; } catch (e) { state.selectedStreamer = 'all'; }
    try { state.ytKey = localStorage.getItem(YT_KEY) || ''; } catch (e) { state.ytKey = ''; }

    try {
      var savedSettings = localStorage.getItem(SETTINGS_KEY);
      if (savedSettings) Object.assign(state.settings, JSON.parse(savedSettings));
    } catch (e) { /* ignore */ }

    var remote = null;
    var remoteOk = false;
    try {
      var res = await fetch('schedule.json', { cache: 'no-store' });
      if (res.ok) {
        remote = normalizeData(await res.json());
        remoteOk = true;
      }
    } catch (e) { /* 本地 file:// 打开时可能失败，走本地数据 */ }

    var local = null;
    try {
      var rawLocal = localStorage.getItem(STORE_KEY);
      if (rawLocal) local = normalizeData(JSON.parse(rawLocal));
    } catch (e) { /* ignore */ }

    if (remoteOk) {
      state.data = remote;
      if (local && local.updatedAt && (!remote.updatedAt || local.updatedAt > remote.updatedAt)) {
        showDraftBanner(local);
      }
    } else if (local) {
      state.data = local;
    } else {
      state.data = normalizeData(DEFAULT_DATA);
    }

    bindEvents();
    renderAll();
    setInterval(renderNext, 1000);
  }

  init();
})();
