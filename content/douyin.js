/* 抖音页面内容脚本：采集评论、作品、点击删除/拉黑。所有操作只在本机当前登录页面执行。 */
(function () {
  if (window.__DRB_CONTENT_LOADED__) return;
  window.__DRB_CONTENT_LOADED__ = true;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const vis = el => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const txt = el => ((el && el.innerText) || '').trim();
  const riskWords = ['安全验证', '滑块', '验证码', '操作频繁', '操作过于频繁', '点击完成验证', '请完成验证', '环境异常', '账号存在异常', '访问过于频繁', '系统繁忙'];

  function clickEl(el) {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (_) {}
    try { el.click(); return true; } catch (_) {}
    try {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      for (const type of ['mousedown', 'mouseup', 'click']) {
        el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y }));
      }
      return true;
    } catch (_) {}
    return false;
  }

  function findLeafByText(text, opts) {
    opts = opts || {};
    const nodes = [...document.querySelectorAll('*')].filter(e => {
      if (e.children.length > 0) return false;
      const t = (e.textContent || '').trim();
      if (opts.exact === false ? !t.includes(text) : t !== text) return false;
      if (!vis(e)) return false;
      const r = e.getBoundingClientRect();
      if (opts.maxY != null && r.top > opts.maxY) return false;
      if (opts.minX != null && r.left < opts.minX) return false;
      if (opts.maxX != null && r.right > opts.maxX) return false;
      return true;
    });
    return nodes.length ? nodes[nodes.length - 1] : null;
  }

  function riskSignal() {
    const body = document.body ? (document.body.innerText || '') : '';
    for (const kw of riskWords) if (body.includes(kw)) return kw;
    return '';
  }

  function extractReplies() {
    const panel = document.querySelector('[data-e2e="listDlgTest-container"]');
    if (!panel) return [];
    const out = [];
    panel.querySelectorAll('div.v4ybwR9T').forEach(el => {
      const foot = el.querySelector('.Q9Ls5TTX');
      if (!foot || !(foot.innerText || '').includes('回复了你的评论')) return;
      const a = el.querySelector('a[href*="/user/"]');
      const nameEl = el.querySelector('[data-e2e="user-name-card"]');
      const contentEl = el.querySelector('.EowGh8HD pre') || el.querySelector('.EowGh8HD');
      const spans = [...foot.querySelectorAll('span')].map(s => (s.innerText || '').trim()).filter(Boolean);
      const href = a ? (a.getAttribute('href') || '') : '';
      const m = href.match(/\/user\/([^/?#]+)/);
      const uid = m ? decodeURIComponent(m[1]) : '';
      const name = nameEl ? (nameEl.innerText || '').trim() : '';
      const content = contentEl ? (contentEl.innerText || '').trim() : '';
      let time = '';
      for (const s of spans) if (s !== '回复了你的评论') time = s;
      if (!uid) return;
      out.push({ uid, name, content, time, url: href });
    });
    return out;
  }

  function extractProfileWorks() {
    const out = [], seen = {};
    document.querySelectorAll('a[href*="/video/"], a[href*="/note/"]').forEach(a => {
      const href = a.getAttribute('href') || '';
      const m = href.match(/\/(video|note)\/(\d+)/);
      if (!m) return;
      const r = a.getBoundingClientRect();
      if (r.width < 80) return;
      const kind = m[1], id = m[2];
      if (seen[id]) return;
      seen[id] = 1;
      const img = a.querySelector('img');
      let title = (img && img.alt) ? img.alt : '';
      const lines = (a.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
      if (!title) {
        if (lines.length && /^[\d.]+[万wW]?$/.test(lines[0])) title = lines.slice(1).join(' ');
        else title = lines.join(' ');
      }
      title = title.replace(/^[^：:]{1,20}[：:]/, '').replace(/\s+/g, ' ').trim();
      out.push({ aweme_id: id, kind, title: title.slice(0, 120), cover: img ? img.src.slice(0, 300) : '' });
    });
    return out;
  }

  function creatorCards() {
    return [...document.querySelectorAll('.creator-unified-work')];
  }

  function extractCreatorCards() {
    return creatorCards().map((c, i) => {
      const lines = (c.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
      const img = c.querySelector('img');
      const titleEl = c.querySelector('.creator-unified-work-title');
      const dateLine = lines.find(s => /^发布于/.test(s)) || '';
      const title = titleEl ? (titleEl.innerText || '').trim() : (lines[0] || '');
      const rest = lines.filter(s => s !== title && !/^发布于/.test(s));
      return { i, title, date: dateLine.replace('发布于', '').trim(), stats: rest.slice(0, 2), img: img ? img.src : '' };
    });
  }

  function extractCreatorComments() {
    const out = [];
    [...document.querySelectorAll('.container-sXKyMs')].forEach(c => {
      const nameEl = c.querySelector('.username-aLgaNB');
      if (!nameEl) return;
      const name = (nameEl.innerText || '').trim();
      const timeEl = c.querySelector('.time-NRtTXO');
      const contentEl = c.querySelector('.comment-content-text-JvmAKq');
      const ops = c.querySelector('.operations-WFV7Am');
      let likes = '';
      if (ops) {
        const first = ops.querySelector('.item-M3fSkJ');
        if (first) likes = (first.innerText || '').replace(/[^\d.万千wW]/g, '').slice(0, 8);
      }
      const inReply = !!(c.closest('[class*="reply-list"]') || (c.parentElement && c.parentElement.closest('[class*="reply-list"]')));
      out.push({
        name,
        time: timeEl ? (timeEl.innerText || '').trim() : '',
        content: contentEl ? (contentEl.innerText || '').trim() : '',
        likes,
        isReply: inReply
      });
    });
    return out;
  }

  function scrollCreatorComments() {
    const c = document.querySelector('.container-sXKyMs');
    if (!c) return false;
    let el = c.parentElement;
    while (el && el !== document.body) {
      const cs = getComputedStyle(el);
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 10) {
        const b = el.scrollTop;
        el.scrollTop = b + Math.max(300, el.clientHeight * 0.85);
        return el.scrollTop > b + 1;
      }
      el = el.parentElement;
    }
    const b = window.scrollY;
    window.scrollBy(0, Math.round(window.innerHeight * 0.8));
    return window.scrollY > b + 1;
  }

  function findCommentCard(name, time, content) {
    const cards = [...document.querySelectorAll('.container-sXKyMs')];
    for (const c of cards) {
      const n = txt(c.querySelector('.username-aLgaNB'));
      const t = txt(c.querySelector('.time-NRtTXO'));
      const tx = txt(c.querySelector('.comment-content-text-JvmAKq'));
      if (n === name && t === time && tx === content) return c;
    }
    return null;
  }

  async function expandVisibleReplies(maxClicks) {
    let clicked = 0;
    for (let i = 0; i < maxClicks; i++) {
      const btns = [...document.querySelectorAll('[class*="load-more-"]')].filter(e => {
        if (!vis(e)) return false;
        if (!/查看\d+条回复/.test((e.innerText || '').trim())) return false;
        const n = Number(e.dataset.drbClickCount || 0);
        return n < 2;
      });
      if (!btns.length) break;
      const b = btns[0];
      b.dataset.drbClickCount = String(Number(b.dataset.drbClickCount || 0) + 1);
      clickEl(b);
      clicked++;
      await sleep(850);
    }
    return clicked;
  }

  function profileMoreCandidates() {
    const out = [];
    const add = (e, score) => {
      if (!e || !vis(e)) return;
      const r = e.getBoundingClientRect();
      if (r.top < 30 || r.top > 320 || r.left < Math.max(0, innerWidth - 550) || r.width > 150 || r.height > 90) return;
      out.push({ el: e, score });
    };
    document.querySelectorAll('.MJM2Upsp').forEach(e => add(e, 100));
    document.querySelectorAll('[aria-haspopup="true"]').forEach(e => add(e.tagName === 'BUTTON' ? e : (e.querySelector('button') || e), 70));
    document.querySelectorAll('button, [role="button"], svg').forEach(e => {
      const label = ((e.getAttribute && (e.getAttribute('aria-label') || '')) + ' ' + (e.getAttribute && (e.getAttribute('title') || ''))).trim();
      if (/更多|更多操作|menu|more/i.test(label)) add(e, 55);
    });
    out.sort((a, b) => b.score - a.score);
    const uniq = [];
    for (const o of out) {
      const r = o.el.getBoundingClientRect();
      if (!uniq.some(u => {
        const ur = u.el.getBoundingClientRect();
        return Math.abs((ur.left + ur.width / 2) - (r.left + r.width / 2)) < 10 && Math.abs((ur.top + ur.height / 2) - (r.top + r.height / 2)) < 10;
      })) uniq.push(o);
    }
    return uniq.slice(0, 5);
  }

  function profileMenuInfo() {
    const okBlock = t => {
      t = (t || '').trim();
      if (!t || t.length > 10) return false;
      if (t.includes('取消') || t.includes('解除') || t.includes('已拉黑') || t.includes('成功')) return false;
      return t === '拉黑' || t === '加入黑名单' || (t.startsWith('拉黑') && t.length <= 8);
    };
    const okUnblock = t => (t || '').includes('取消拉黑') || (t || '').includes('解除拉黑');
    const scopes = [...document.querySelectorAll('.semi-dropdown-menu, [role="menu"], [class*="dropdown"], [class*="popover"]')].filter(vis);
    let block = null, unblock = null;
    const texts = [];
    for (const sc of scopes) {
      (sc.innerText || '').split('\n').forEach(s => { s = s.trim(); if (s && s.length <= 20 && !texts.includes(s)) texts.push(s); });
      const items = [...sc.querySelectorAll('li, [role="menuitem"], .semi-dropdown-item, div, span')].filter(e => {
        if (!vis(e)) return false;
        const t = (e.innerText || '').trim();
        return okBlock(t) || okUnblock(t);
      }).filter(e => ![...e.children].some(ch => {
        const ct = (ch.innerText || '').trim();
        return okBlock(ct) || okUnblock(ct);
      }));
      for (const el of items) {
        const t = (el.innerText || '').trim();
        if (okUnblock(t) && !unblock) unblock = el;
        if (okBlock(t) && !block) block = el;
      }
    }
    if (!block && !unblock) {
      const fb = [...document.querySelectorAll('li, [role="menuitem"], .semi-dropdown-item, div, span')].filter(e => {
        const r = e.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0) || r.left < innerWidth - 650 || e.children.length) return false;
        const t = (e.innerText || '').trim();
        return okBlock(t) || okUnblock(t);
      });
      for (const el of fb) {
        const t = (el.innerText || '').trim();
        if (okUnblock(t) && !unblock) unblock = el;
        if (okBlock(t) && !block) block = el;
      }
    }
    return { texts: texts.slice(0, 20), block, unblock };
  }

  function confirmBlockButton() {
    const rankText = t => {
      if (!t || t.length > 10) return -1;
      if (t.includes('取消') || t.includes('关闭') || t.includes('再想想') || t.includes('不了')) return -1;
      if (t.includes('拉黑') && !t.includes('成功')) return 3;
      if (t === '确定' || t === '确认') return 2;
      return -1;
    };
    const inMenu = e => !!(e.closest('.semi-dropdown-menu, [role="menu"], [role="menuitem"]'));
    const cands = [];
    const collect = (root, scoped) => {
      if (!/(拉黑|黑名单)/.test(root.innerText || '')) return;
      [...root.querySelectorAll('button, [role="button"], .semi-button, [class*="btn"]')].filter(e => vis(e) && !inMenu(e)).forEach(b => {
        const t = (b.innerText || '').trim();
        const rk = rankText(t);
        if (rk < 0 || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
        cands.push({ el: b, rank: rk, scoped, text: t });
      });
    };
    const dlgSel = '[role="dialog"], .semi-modal-content, .semi-modal-wrap, .semi-modal, [class*="modal"], [class*="dialog"], [class*="confirm"], [class*="popconfirm"], [class*="popover"]';
    [...document.querySelectorAll(dlgSel)].filter(vis).forEach(e => collect(e, 1));
    if (!cands.length) {
      [...document.querySelectorAll('button, [role="button"], .semi-button')].filter(e => vis(e) && !inMenu(e)).forEach(b => {
        const t = (b.innerText || '').trim();
        const rk = rankText(t);
        if (rk < 1 || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
        cands.push({ el: b, rank: rk, scoped: 0, text: t });
      });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => (b.rank - a.rank) || (b.scoped - a.scoped));
    return cands[0];
  }

  async function blockOnProfile() {
    // 等待页面从骨架屏渲染出用户资料
    let body = '';
    for (let i = 0; i < 36; i++) {
      body = document.body ? (document.body.innerText || '') : '';
      if (body.includes('抖音号') || body.includes('你已经拉黑')) break;
      await sleep(450);
    }
    await sleep(700);
    body = document.body ? (document.body.innerText || '') : '';
    for (const w of ['账号已注销', '该用户不存在', '用户不存在', '页面不存在']) {
      if (body.includes(w)) return { ok: false, note: `对方账号异常：${w}` };
    }
    const rk0 = riskSignal();
    if (rk0 && !body.includes('抖音号')) return { ok: false, note: `触发抖音安全验证/风控（${rk0}）` };

    for (let i = 0; i < 8; i++) {
      if ((document.body.innerText || '').includes('你已经拉黑')) return { ok: true, note: '此前已是拉黑状态' };
      await sleep(400);
    }

    let opened = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const cands = profileMoreCandidates();
      if (!cands.length) {
        if (attempt === 3) {
          const rk = riskSignal();
          return { ok: false, note: rk ? `触发抖音安全验证/风控（${rk}）` : '页面上未找到「…」更多按钮' };
        }
        await sleep(600);
        continue;
      }
      for (const c of cands.slice(0, 3)) {
        clickEl(c.el);
        await sleep(650);
        const menu = profileMenuInfo();
        if (menu.block || menu.unblock) { opened = menu; break; }
      }
      if (opened) break;
      await sleep(450);
    }
    if (!opened) {
      const rk = riskSignal();
      return { ok: false, note: rk ? `触发抖音安全验证/风控（${rk}）` : '菜单未弹出或结构变化' };
    }
    if (opened.unblock) return { ok: true, note: '此前已是拉黑状态' };
    if (!opened.block) {
      const rk = riskSignal();
      return { ok: false, note: rk ? `触发抖音安全验证/风控（${rk}）` : `菜单中未找到「拉黑」（菜单项：${(opened.texts || []).slice(0, 6).join('、')}）` };
    }

    clickEl(opened.block);
    await sleep(900);

    let clickedText = '';
    for (let i = 0; i < 10; i++) {
      const btn = confirmBlockButton();
      if (btn) { clickEl(btn.el); clickedText = btn.text || '确定'; break; }
      const b = document.body.innerText || '';
      if (/(已拉黑|拉黑成功|你已经拉黑)/.test(b)) { clickedText = '直接生效'; break; }
      await sleep(320);
    }
    for (let i = 0; i < 2; i++) {
      await sleep(550);
      const btn = confirmBlockButton();
      if (!btn) break;
      clickEl(btn.el);
      clickedText = (clickedText || '确定') + '→' + (btn.text || '确定');
      await sleep(450);
    }
    await sleep(900);

    const checkSuccess = () => {
      const b = document.body.innerText || '';
      if (/(已拉黑|拉黑成功|你已经拉黑)/.test(b)) return { st: 'ok', note: '已拉黑' };
      for (const w of riskWords) if (b.includes(w)) return { st: 'risk', note: `触发抖音安全验证/风控（${w}）` };
      for (const w of ['拉黑失败', '操作失败', '请求失败', '网络异常', '系统异常', '服务器异常']) {
        if (b.includes(w)) return { st: 'error', note: `页面提示：${w}` };
      }
      return { st: 'none', note: '' };
    };
    for (let i = 0; i < 3; i++) {
      const r = checkSuccess();
      if (r.st === 'ok') return { ok: true, note: r.note };
      if (r.st === 'risk' || r.st === 'error') return { ok: false, note: r.note };
      await sleep(750);
    }

    // 再次打开菜单，检查是否已变成「取消拉黑/解除拉黑」
    let menu2 = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const cands = profileMoreCandidates();
      if (!cands.length) break;
      clickEl(cands[0].el);
      await sleep(650);
      menu2 = profileMenuInfo();
      if (menu2.unblock) return { ok: true, note: '已拉黑' };
      if (menu2.block) break;
    }
    const rk2 = riskSignal();
    if (rk2) return { ok: false, note: `触发抖音安全验证/风控（${rk2}）` };
    if (menu2 && menu2.block) return { ok: false, note: `未生效（菜单仍显示「拉黑」，已点击：${clickedText || '未出现确认弹窗'}）` };
    return { ok: false, note: `已点击拉黑，但未能确认结果（请人工检查；已点击：${clickedText || '无'}）` };
  }

  const handlers = {
    ping: () => ({ ok: true, host: location.host, href: location.href, title: document.title }),
    loginCheck: () => ({ ok: true, href: location.href, hasLoginBtn: !!findLeafByText('登录', { maxY: 160, exact: false }) }),

    // ---- 回复我的评论 ----
    'replies.init': async () => {
      const btn = findLeafByText('通知', { maxY: 130 });
      if (!btn) return { ok: false, error: '未找到顶部「通知」入口' };
      clickEl(btn);
      for (let i = 0; i < 30; i++) {
        if (document.querySelector('[data-e2e="listDlgTest-container"]')) return { ok: true };
        await sleep(350);
      }
      return { ok: false, error: '通知面板未出现' };
    },
    'replies.pickFilter': async () => {
      let f = document.querySelector('[data-e2e="cur-filter"]');
      if (!f) return { ok: true, current: '默认' };
      if ((f.innerText || '').trim() === '评论') return { ok: true, current: '评论' };
      clickEl(f);
      await sleep(700);
      const opts = [...document.querySelectorAll('div')].filter(e =>
        (typeof e.className === 'string' && e.className.split(/\s+/).includes('zO7imT_G')) && (e.textContent || '').trim() === '评论'
      );
      if (!opts.length) {
        // 兜底：任何可见的下拉选项
        const all = [...document.querySelectorAll('[role="option"], li, div')].filter(e => vis(e) && (e.textContent || '').trim() === '评论' && e.children.length === 0);
        if (all.length) clickEl(all[all.length - 1]);
        else return { ok: false, current: '' };
      } else {
        clickEl(opts[opts.length - 1]);
      }
      await sleep(1400);
      f = document.querySelector('[data-e2e="cur-filter"]');
      return { ok: true, current: f ? (f.innerText || '').trim() : '评论' };
    },
    'replies.step': () => {
      const items = extractReplies();
      const panel = document.querySelector('[data-e2e="listDlgTest-container"]');
      let scrolled = false, atEnd = true;
      if (panel) {
        const sc = panel.querySelector('.sKMx4DKd');
        if (sc) {
          const before = sc.scrollTop;
          sc.scrollTop = sc.scrollTop + 420;
          sc.dispatchEvent(new Event('scroll', { bubbles: true }));
          scrolled = sc.scrollTop > before;
          atEnd = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 5;
        }
      }
      return { ok: true, items, scrolled, atEnd };
    },

    // ---- 登录入口 ----
    'login.open': async () => {
      for (let i = 0; i < 10; i++) {
        const btn = findLeafByText('登录', { exact: true, maxY: 160 });
        if (btn) {
          clickEl(btn);
          await sleep(1300);
          const qr = /扫码登录|二维码/.test(document.body.innerText || '') || !!document.querySelector('img[src*="qrcode"], canvas');
          return { ok: true, clicked: true, qr };
        }
        await sleep(400);
      }
      return { ok: false, clicked: false, note: '未找到登录按钮' };
    },

    // ---- 抖音主页作品列表 ----
    'works.profileStep': () => {
      const items = extractProfileWorks();
      window.scrollTo(0, document.documentElement.scrollHeight);
      return { ok: true, items, y: window.scrollY, h: document.documentElement.scrollHeight };
    },

    // ---- 创作者中心 ----
    'creator.tick': () => {
      const guide = findLeafByText('知道了', { maxY: 220 });
      if (guide) clickEl(guide);
      const btn = findLeafByText('选择作品', { maxY: 500 });
      const cards = creatorCards().length;
      return { ok: true, ready: !!btn || cards > 0, cards, hasBtn: !!btn, href: location.href };
    },
    'creator.ensurePicker': async () => {
      let n = creatorCards().length;
      if (n) return { ok: true, count: n };
      const btn = findLeafByText('选择作品', { maxY: 500 });
      if (!btn) {
        const guide = findLeafByText('知道了', { maxY: 220 });
        if (guide) clickEl(guide);
        return { ok: false, count: 0, error: '未找到「选择作品」按钮' };
      }
      const now = Date.now();
      if (now - (window.__drbPickerClickAt || 0) > 1800) {
        window.__drbPickerClickAt = now;
        clickEl(btn);
      }
      await sleep(800);
      n = creatorCards().length;
      const loading = !!document.querySelector('[class*="picker-"]');
      return { ok: true, count: n, loading, clicked: true };
    },
    'creator.scrollPicker': () => {
      const card = document.querySelector('.creator-unified-work');
      if (!card) return { ok: true, moved: false };
      let el = card.parentElement;
      while (el && el !== document.body) {
        const cs = getComputedStyle(el);
        if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 10) {
          const b = el.scrollTop;
          el.scrollTop = el.scrollHeight;
          return { ok: true, moved: el.scrollTop !== b };
        }
        el = el.parentElement;
      }
      return { ok: true, moved: false };
    },
    'creator.cards': () => ({ ok: true, cards: extractCreatorCards() }),
    'creator.closePicker': async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      await sleep(400);
      return { ok: true };
    },
    'creator.pickWork': async (msg) => {
      const cards = creatorCards();
      if (!cards.length) return { ok: false, error: '作品列表未打开' };
      const norm = s => (s || '').replace(/\s+/g, '').slice(0, 20);
      const title = msg.title || '';
      let el = null;
      const idx = Number(msg.idx);
      if (Number.isInteger(idx) && cards[idx]) {
        const t = txt(cards[idx].querySelector('.creator-unified-work-title') || cards[idx]);
        if (!title || norm(t) === norm(title) || norm(t).includes(norm(title).slice(0, 12))) el = cards[idx];
      }
      if (!el) el = cards.find(c => norm(txt(c.querySelector('.creator-unified-work-title') || c)).includes(norm(title).slice(0, 12))) || null;
      if (!el) return { ok: false, error: '作品抽屉里未找到该作品，请重新同步作品' };
      clickEl(el);
      for (let i = 0; i < 24; i++) {
        await sleep(500);
        if (document.querySelector('.container-sXKyMs')) return { ok: true, ready: true };
        const b = document.body.innerText || '';
        if (/没有更多评论|暂无更多评论|暂无评论/.test(b)) return { ok: true, ready: true };
      }
      return { ok: true, ready: false };
    },
    'creator.commentsStep': async (msg) => {
      const maxExpand = Number(msg.maxExpand == null ? 2 : msg.maxExpand);
      const expanded = maxExpand > 0 ? await expandVisibleReplies(maxExpand) : 0;
      if (expanded) await sleep(350);
      const comments = extractCreatorComments();
      const done = /没有更多评论|暂无更多评论/.test(document.body.innerText || '');
      const moved = scrollCreatorComments();
      return { ok: true, comments, done, expanded, moved };
    },
    'creator.deleteComment': async (msg) => {
      const c = msg.comment || {};
      const card = findCommentCard(c.name || '', c.time || '', c.content || '');
      if (!card) return { ok: false, note: '未找到这条评论（可能已被删除）' };
      const ops = card.querySelector('.operations-WFV7Am');
      if (!ops) return { ok: false, note: '未找到评论操作区' };
      const del = [...ops.querySelectorAll('.item-M3fSkJ, .item-M3fSkJ *')].find(e => (e.innerText || '').trim() === '删除' && e.children.length <= 1);
      if (!del) return { ok: false, note: '未找到「删除」按钮' };
      clickEl(del);
      await sleep(900);
      let okBtn = null;
      for (let i = 0; i < 10; i++) {
        const wraps = [...document.querySelectorAll('.douyin-creator-interactive-modal-wrap, [class*="modal-wrap"], [role="dialog"]')]
          .filter(e => /确定要删除/.test(e.innerText || '') && vis(e));
        if (wraps.length) {
          const btns = [...wraps[0].querySelectorAll('button, span, div')].filter(e => vis(e) && (e.innerText || '').trim() === '确定' && e.children.length <= 1);
          okBtn = btns.length ? btns[btns.length - 1] : null;
          if (okBtn) break;
        }
        await sleep(300);
      }
      if (!okBtn) return { ok: false, note: '点击删除后未出现确认弹窗' };
      clickEl(okBtn);
      await sleep(1300);
      if (findCommentCard(c.name || '', c.time || '', c.content || '')) return { ok: false, note: '已点确定，但评论仍然存在（请人工检查）' };
      return { ok: true, note: '已删除' };
    },

    // ---- 作品视频页匹配评论作者 ----
    'video.scanAuthors': () => {
      const map = {};
      document.querySelectorAll('[data-e2e="comment-item"]').forEach(it => {
        const a = it.querySelector('a[href*="/user/"]');
        if (!a) return;
        const name = (a.innerText || '').trim();
        const uid = (a.getAttribute('href') || '').split('/user/')[1] || '';
        if (name && uid && !map[name]) map[name] = decodeURIComponent(uid.split(/[?#]/)[0]);
      });
      const c = document.querySelector('[data-e2e="comment-item"]');
      let moved = false;
      if (c) {
        let el = c.parentElement;
        while (el && el !== document.body) {
          const cs = getComputedStyle(el);
          if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 10) {
            const b = el.scrollTop;
            el.scrollTop = b + Math.max(300, el.clientHeight * 0.85);
            moved = el.scrollTop > b + 1;
            break;
          }
          el = el.parentElement;
        }
        if (!moved) {
          const b = window.scrollY;
          window.scrollBy(0, Math.round(window.innerHeight * 0.8));
          moved = window.scrollY > b + 1;
        }
      }
      return { ok: true, map, moved, atEnd: !moved };
    },

    // ---- 用户主页拉黑 ----
    'profile.block': async () => {
      try {
        return { ok: true, ...(await blockOnProfile()) };
      } catch (e) {
        return { ok: false, note: `异常：${String(e && e.message || e).slice(0, 180)}` };
      }
    }
  };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !handlers[msg.type]) return;
    Promise.resolve()
      .then(() => handlers[msg.type](msg))
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ ok: false, error: String(err && err.stack || err) }));
    return true;
  });
})();