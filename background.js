/* 回评清理台 · Edge 扩展后台 Service Worker */
importScripts('ai.js');

const STORAGE_KEY = 'drb_state_v1';
const ALARM_NAME = 'drb-auto-patrol';
const CREATOR_URL = 'https://creator.douyin.com/creator-micro/interactive/comment';
const DOUYIN_HOME = 'https://www.douyin.com/';
const RISK_WORDS = ['安全验证', '滑块', '验证码', '操作频繁', '操作过于频繁', '点击完成验证', '请完成验证', '环境异常', '账号存在异常', '访问过于频繁', '系统繁忙'];

const DEFAULT_STATE = {
  login: 'unknown',
  busy: '',
  message: '',
  window_minutes: 30,
  paused: false,
  stop_requested: false,
  comments: [],
  works: [],
  work_comments_map: {},
  work_wid: '',
  work_title: '',
  work_comments: [],
  auto: { enabled: false, interval_minutes: 30, action: 'block_malicious', next_run_ts: 0, last_run_ts: 0, last_result: '' },
  custom_dict: { malicious: [], benign: [] },
  logs: []
};

let state = null;
let loadPromise = null;
let persistTimer = null;
let activeTask = null; // 'fetch' | 'block' | 'works' | 'wcomments' | 'wdelete' | 'wblock' | 'auto'
let stopRequested = false;
let pauseRequested = false;
let lastSavedAt = 0;

const sleep = ms => new Promise(r => setTimeout(r, ms));

function nowStr(d) {
  const t = d || new Date();
  return [t.getHours(), t.getMinutes(), t.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
}

function clampState(raw) {
  const s = Object.assign({}, DEFAULT_STATE, raw || {});
  s.auto = Object.assign({}, DEFAULT_STATE.auto, s.auto || {});
  s.custom_dict = Object.assign({ malicious: [], benign: [] }, s.custom_dict || {});
  if (!Array.isArray(s.comments)) s.comments = [];
  if (!Array.isArray(s.works)) s.works = [];
  if (!s.work_comments_map || typeof s.work_comments_map !== 'object') s.work_comments_map = {};
  if (!Array.isArray(s.work_comments)) s.work_comments = [];
  if (!Array.isArray(s.logs)) s.logs = [];
  s.busy = '';
  s.paused = false;
  s.stop_requested = false;
  return s;
}

async function ensureLoaded() {
  if (state) return state;
  if (!loadPromise) {
    loadPromise = (async () => {
      const got = await chrome.storage.local.get([STORAGE_KEY]);
      state = clampState(got && got[STORAGE_KEY]);
      return state;
    })();
  }
  return loadPromise;
}

function compactState() {
  const copy = Object.assign({}, state);
  copy.logs = (copy.logs || []).slice(-240);
  // 保留最近 80 个作品评论映射，避免无限增长
  const entries = Object.entries(copy.work_comments_map || {}).slice(-80);
  copy.work_comments_map = Object.fromEntries(entries);
  return copy;
}

async function persistNow() {
  await ensureLoaded();
  try { await chrome.storage.local.set({ [STORAGE_KEY]: compactState() }); lastSavedAt = Date.now(); } catch (e) { console.warn('persist failed', e); }
}
function persistSoon() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => { persistTimer = null; persistNow(); }, 180);
}

function setState(patch) {
  Object.assign(state, patch || {});
  persistSoon();
}

function log(msg) {
  const line = `[${nowStr()}] ${String(msg)}`;
  state.logs.push(line);
  if (state.logs.length > 240) state.logs = state.logs.slice(-240);
  persistSoon();
}

function normText(s) {
  return (s || '').replace(/\s+/g, '').slice(0, 24);
}

function parseTimeMinutes(t) {
  t = String(t || '').trim();
  if (!t) return null;
  const now = new Date();
  if (['刚刚', '刚才', '现在'].includes(t)) return 0;
  let m = t.match(/^(\d+)\s*秒前$/);
  if (m) return Number(m[1]) / 60;
  m = t.match(/^(\d+)\s*分钟前$/);
  if (m) return Number(m[1]);
  m = t.match(/^(\d+)\s*小时前$/);
  if (m) return Number(m[1]) * 60;
  if (t.includes('昨天')) {
    m = t.match(/(\d{1,2}):(\d{2})/);
    if (m) {
      const dt = new Date(now); dt.setDate(dt.getDate() - 1); dt.setHours(Number(m[1]), Number(m[2]), 0, 0);
      return Math.max(0, (now - dt) / 60000);
    }
    return 1440;
  }
  m = t.match(/^(\d+)\s*天前$/);
  if (m) return Number(m[1]) * 1440;
  m = t.match(/^(\d{1,2})[-/月](\d{1,2})日?$/);
  if (m) {
    const dt = new Date(now.getFullYear(), Number(m[1]) - 1, Number(m[2]));
    if (dt > now) dt.setFullYear(dt.getFullYear() - 1);
    return Math.max(0, (now - dt) / 60000);
  }
  m = t.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const dt = new Date(now); dt.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (dt > now.getTime() + 60000) dt.setDate(dt.getDate() - 1);
    return Math.max(0, (now - dt) / 60000);
  }
  return null;
}

function workCommentKey(wid, c) {
  const raw = `${wid}|${c.name || ''}|${c.time || ''}|${c.content || ''}|${c.isReply ? 1 : 0}`;
  let h1 = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h1 ^= raw.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return 'w_' + h1.toString(16).padStart(8, '0') + raw.length.toString(16).slice(-6);
}

function aiRefreshLocalList(list) {
  return DrbAI.refreshList(list, state.custom_dict, false);
}
function aiReclassifyList(list) {
  return DrbAI.refreshList(list, state.custom_dict, true);
}
function aiStats(list) {
  let mal = 0, ben = 0;
  for (const c of list || []) {
    if (c.ai && c.ai.label === 'malicious') mal++;
    if (c.ai && c.ai.label === 'benign') ben++;
  }
  return { mal, ben };
}
function reclassifyAll() {
  aiReclassifyList(state.comments);
  for (const arr of Object.values(state.work_comments_map || {})) {
    if (Array.isArray(arr)) aiReclassifyList(arr);
  }
  aiReclassifyList(state.work_comments);
  persistNow();
}

/* ------------------------------ 登录与标签页 ------------------------------ */
async function checkLogin(updateState = true) {
  let ok = false;
  for (const url of ['https://www.douyin.com/', 'https://creator.douyin.com/']) {
    try {
      const cookies = await chrome.cookies.getAll({ url });
      if (cookies.some(c => ['sessionid', 'sessionid_ss', 'sid_tt'].includes(c.name) && c.value)) { ok = true; break; }
    } catch (_) {}
  }
  if (updateState) setState({ login: ok ? 'logged_in' : 'not_logged_in' });
  return ok;
}

async function getTabByPrefix(prefix, fallbackId) {
  const tabs = await chrome.tabs.query({});
  if (fallbackId) {
    const found = tabs.find(t => t.id === fallbackId);
    if (found) return found;
  }
  const hit = tabs.find(t => (t.url || '').startsWith(prefix));
  return hit || null;
}

async function ensureTab(prefix, url, opts) {
  opts = opts || {};
  let tab = await getTabByPrefix(prefix, opts.tabId);
  if (tab) return tab;
  tab = await chrome.tabs.create({ url, active: opts.active !== false });
  await sleep(600);
  return tab;
}

async function waitTabComplete(tabId, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 60000);
  while (Date.now() < deadline) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === 'complete' && tab.url && !tab.url.startsWith('chrome-error://')) return tab;
    } catch (_) {}
    await sleep(400);
  }
  return null;
}

async function sendTab(tabId, msg, retries) {
  retries = retries == null ? 20 : retries;
  let lastErr = '';
  for (let i = 0; i < retries; i++) {
    try {
      const res = await chrome.tabs.sendMessage(tabId, msg);
      if (res) return res;
    } catch (e) {
      lastErr = String(e && e.message || e);
    }
    await sleep(450);
  }
  return { ok: false, error: '页面脚本未就绪：' + lastErr };
}

async function ensureContent(tabId) {
  for (let i = 0; i < 10; i++) {
    try {
      const r = await chrome.tabs.sendMessage(tabId, { type: 'ping' });
      if (r && r.ok) return true;
    } catch (_) {}
    await sleep(400);
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/douyin.js'] });
    await sleep(400);
    const r = await chrome.tabs.sendMessage(tabId, { type: 'ping' });
    return !!(r && r.ok);
  } catch (e) {
    console.warn('inject content failed', e);
    return false;
  }
}

async function navigateDouyinTab(url) {
  let tab = await getTabByPrefix('https://www.douyin.com/', null);
  if (!tab) tab = await ensureTab('https://www.douyin.com/', url || DOUYIN_HOME, { active: true });
  await chrome.tabs.update(tab.id, { url: url || DOUYIN_HOME, active: true });
  await waitTabComplete(tab.id, 60000);
  await ensureContent(tab.id);
  return tab;
}

async function navigateCreatorTab(url) {
  let tab = await getTabByPrefix('https://creator.douyin.com/', null);
  if (!tab) tab = await ensureTab('https://creator.douyin.com/', url || CREATOR_URL, { active: true });
  const cur = (await chrome.tabs.get(tab.id).catch(() => null)) || {};
  if (!(cur.url || '').startsWith(CREATOR_URL)) {
    await chrome.tabs.update(tab.id, { url: url || CREATOR_URL, active: true });
    await waitTabComplete(tab.id, 60000);
  }
  await ensureContent(tab.id);
  return tab;
}

async function ensureCreatorReady(tabId) {
  const started = Date.now();
  for (let i = 0; i < 160; i++) {
    const r = await sendTab(tabId, { type: 'creator.tick' }, 1);
    if (r && r.ready) return true;
    if (i && i % 20 === 0) log(`…仍在等待创作者中心评论管理页渲染（${Math.round((Date.now() - started) / 1000)}s）`);
    await sleep(700);
  }
  return false;
}

async function openCreatorPicker(tabId) {
  for (let i = 0; i < 20; i++) {
    const r = await sendTab(tabId, { type: 'creator.ensurePicker' });
    if (r && r.count > 0) return r.count;
    if (r && r.loading) { await sleep(650); continue; }
    await sleep(550);
  }
  return 0;
}

async function enterWorkInCreator(work) {
  const tab = await navigateCreatorTab(CREATOR_URL);
  const ready = await ensureCreatorReady(tab.id);
  if (!ready) throw new Error('评论管理页等待超时（未出现「选择作品」按钮）');
  const n = await openCreatorPicker(tab.id);
  if (!n) throw new Error('未能打开作品选择抽屉');
  const picked = await sendTab(tab.id, { type: 'creator.pickWork', idx: work.idx, title: work.title || '' });
  if (!picked || !picked.ok) throw new Error((picked && picked.error) || '未找到该作品');
  await sleep(900);
  return tab;
}

/* ------------------------------ 拉取回复评论 ------------------------------ */
async function fetchRepliesInternal(minutes, autoMode) {
  minutes = Math.max(0, parseInt(minutes, 10) || 0);
  setState({ window_minutes: minutes, busy: 'fetch', message: minutes ? `正在拉取最近 ${minutes} 分钟内的回复评论……` : '正在拉取回复评论……', paused: false, stop_requested: false });
  pauseRequested = false; stopRequested = false;

  const logged = await checkLogin(true);
  if (!logged) {
    log('尚未登录抖音，请先在打开的抖音页面扫码登录', 'warn');
    setState({ busy: '', message: '尚未登录，请先登录抖音' });
    return { ok: false, error: '尚未登录' };
  }
  log(`时间范围：${minutes ? '最近 ' + minutes + ' 分钟' : '不限'}`);

  const tab = await navigateDouyinTab(DOUYIN_HOME);
  await sleep(1800);
  const init = await sendTab(tab.id, { type: 'replies.init' });
  if (!init || !init.ok) {
    log('❌ ' + ((init && init.error) || '未找到通知入口'));
    setState({ busy: '', message: (init && init.error) || '未找到通知入口' });
    return { ok: false, error: (init && init.error) || '未找到通知入口' };
  }
  log('通知面板已打开');
  const flt = await sendTab(tab.id, { type: 'replies.pickFilter' });
  if (flt && flt.ok) log(`筛选已切换为：${flt.current || '评论'}`);
  else log('未找到「评论」筛选项，继续用默认列表', 'warn');

  const collected = {};
  let rounds = 0, stall = 0, hitOld = false;
  while (rounds < 300) {
    if (stopRequested) { log('⏹ 用户停止拉取，保留已拉取数据', 'warn'); break; }
    if (pauseRequested) { await sleep(350); continue; }
    rounds++;
    const step = await sendTab(tab.id, { type: 'replies.step' }, 2);
    const items = (step && step.items) || [];
    let added = 0;
    for (const it of items) {
      if (!it.uid) continue;
      if (minutes > 0) {
        const mins = parseTimeMinutes(it.time);
        if (mins != null && mins > minutes) { hitOld = true; continue; }
      }
      const key = `${it.uid}|${it.content || ''}`;
      if (!collected[key]) {
        collected[key] = Object.assign({ key, status: 'pending' }, it);
        added++;
      }
    }
    if (added) setState({ message: `正在拉取……已采集 ${Object.keys(collected).length} 条` });
    if (hitOld) break;
    const atEnd = !!(step && step.atEnd);
    const moved = !!(step && step.scrolled);
    if (added || !atEnd || moved) stall = 0; else stall++;
    if (stall >= 15) break;
    await sleep(650);
  }
  log(`滚动采集结束：${rounds} 轮，${Object.keys(collected).length} 条`);

  for (const c of Object.values(collected)) {
    if (!c.ai) c.ai = DrbAI.classifyText(c.content || '', state.custom_dict);
  }
  const oldByKey = Object.fromEntries((state.comments || []).map(c => [c.key, c]));
  const merged = Object.assign({}, collected);
  for (const [k, c] of Object.entries(oldByKey)) {
    if (merged[k] && c.status && c.status !== 'pending') {
      merged[k].status = c.status; merged[k].note = c.note || '';
    }
  }
  if (stopRequested) {
    for (const [k, c] of Object.entries(oldByKey)) if (!merged[k]) merged[k] = c;
  }
  const list = Object.values(merged);
  setState({ comments: list });
  const scope = minutes ? `最近 ${minutes} 分钟` : '不限时间';
  if (stopRequested) {
    setState({ busy: '', paused: false, stop_requested: false, message: `已停止，保留 ${list.length} 条回复评论（${scope}）` });
    log(`⏹ 已停止，保留 ${list.length} 条「回复了你的评论」（${scope}）`);
    if (autoMode) await recordAuto('自动巡检：拉取被手动停止，已跳过自动处理');
    await persistNow();
    return { ok: true, count: list.length, stopped: true };
  }

  const st = aiStats(list);
  log(`✅ 拉取完成，共 ${list.length} 条「回复了你的评论」（${scope}）｜AI：恶意 ${st.mal} · 良性 ${st.ben}`);
  setState({ busy: '', paused: false, stop_requested: false, message: `拉取完成，共 ${list.length} 条回复评论` });
  await persistNow();

  if (autoMode) {
    let extra = '';
    if (state.auto.action === 'block_malicious') {
      const targets = list.filter(c => c.ai && c.ai.label === 'malicious' && (c.status || 'pending') === 'pending');
      const r = await blockReplyList(targets, { auto: true });
      extra = `；自动拉黑 成功 ${r.success} / 失败 ${r.fail}`;
    } else {
      extra = '；仅标记不拉黑';
    }
    await recordAuto(`拉取 ${list.length} 条，恶意 ${st.mal}、良性 ${st.ben}${extra}`);
  }
  return { ok: true, count: list.length };
}

async function recordAuto(result) {
  const a = state.auto || {};
  const interval = Math.max(1, parseInt(a.interval_minutes, 10) || 30);
  setState({
    auto: Object.assign({}, a, {
      last_run_ts: Date.now() / 1000,
      last_result: result,
      next_run_ts: a.enabled ? (Date.now() / 1000 + interval * 60) : 0
    })
  });
  await persistNow();
}

function startTask(kind, fn) {
  if (activeTask) return { ok: false, error: '当前有任务正在运行' };
  activeTask = kind;
  (async () => {
    try { await fn(); }
    catch (e) {
      log('❌ 任务异常：' + String(e && e.message || e), 'err');
      setState({ busy: '' });
      await persistNow();
    }
    finally {
      activeTask = null;
      pauseRequested = false; stopRequested = false;
    }
  })();
  return { ok: true, started: true };
}

/* ------------------------------ 拉黑逻辑 ------------------------------ */
async function blockOne(uid, name) {
  if (!uid) return { ok: false, note: '缺少对方主页账号标识' };
  let last = { ok: false, note: '未执行' };
  let riskRetried = false;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const tab = await navigateDouyinTab(`https://www.douyin.com/user/${encodeURIComponent(uid)}`);
    await sleep(1200);
    const res = await sendTab(tab.id, { type: 'profile.block' }, 8);
    if (res && res.ok) return { ok: true, note: res.note || '已拉黑' };
    last = { ok: false, note: (res && res.note) || (res && res.error) || '拉黑失败' };
    if (last.note.startsWith('触发抖音安全验证')) {
      if (attempt === 1) {
        const waitS = 15;
        riskRetried = true;
        log(`⚠ 检测到抖音风控/安全验证（${name}：${last.note}），暂停 ${waitS} 秒后重试…`, 'warn');
        setState({ message: `触发抖音安全验证，等待 ${waitS} 秒后重试：${name}` });
        await sleep(waitS * 1000);
        continue;
      }
      return { ok: false, note: last.note + '（冷却重试后仍未恢复）', risk: true };
    }
    if (attempt === 1 && !last.note.includes('账号异常') && !last.note.includes('已注销')) {
      await sleep(800);
      continue;
    }
    break;
  }
  return riskRetried ? Object.assign({}, last, { risk: true }) : last;
}

async function blockReplyList(todo, opts) {
  opts = opts || {};
  let success = 0, fail = 0, riskStopped = false;
  const list = state.comments || [];
  for (let i = 0; i < todo.length; i++) {
    const c = todo[i];
    const cur = list.find(x => x.key === c.key) || c;
    if (cur.status === 'blocked') continue;
    setState({ message: `${opts.auto ? '自动巡检' : ''}正在拉黑 ${i + 1}/${todo.length}：${cur.name || ''}` });
    const res = await blockOne(cur.uid, cur.name || '');
    cur.status = res.ok ? 'blocked' : 'failed';
    cur.note = res.note || (res.ok ? '已拉黑' : '拉黑失败');
    if (res.ok) { success++; log(`✅ 已拉黑：${cur.name || cur.uid}`); }
    else { fail++; log(`❌ 拉黑失败：${cur.name || cur.uid}（${cur.note}）`); }
    persistSoon();
    if (!res.ok && res.risk) {
      riskStopped = true;
      log('⛔ 触发抖音安全验证且重试后仍未恢复，已暂停剩余任务', 'warn');
      break;
    }
    await sleep(700);
  }
  setState({ comments: list });
  await persistNow();
  return { success, fail, riskStopped };
}

/* ------------------------------ 作品同步 ------------------------------ */
async function syncWorksInternal() {
  setState({ busy: 'works', message: '正在同步我的作品（抖音主页 + 创作者中心）……' });
  const logged = await checkLogin(true);
  if (!logged) {
    log('尚未登录抖音，请先登录', 'warn');
    setState({ busy: '', message: '尚未登录，请先登录抖音' });
    return;
  }
  setState({ message: '正在读取抖音主页的作品……' });
  const mainTab = await navigateDouyinTab('https://www.douyin.com/user/self');
  await sleep(2500);
  const profile = {};
  let quiet = 0;
  for (let i = 0; i < 40; i++) {
    const r = await sendTab(mainTab.id, { type: 'works.profileStep' }, 2);
    const items = (r && r.items) || [];
    let add = 0;
    for (const it of items) {
      if (it.aweme_id && !profile[it.aweme_id]) { profile[it.aweme_id] = it; add++; }
    }
    await sleep(1000);
    if (add) quiet = 0;
    else {
      quiet++;
      if (Object.keys(profile).length && quiet >= 3) break;
      if (!Object.keys(profile).length && quiet >= 12) break;
    }
  }
  log(`抖音主页读到 ${Object.keys(profile).length} 个作品`);

  setState({ message: '正在读取创作者中心的作品列表（首次打开较慢，请稍候）……' });
  const wp = await navigateCreatorTab(CREATOR_URL);
  const ready = await ensureCreatorReady(wp.id);
  if (!ready) {
    log('❌ 评论管理页等待超时（未出现「选择作品」按钮）');
    setState({ busy: '', message: '评论管理页等待超时' });
    return;
  }
  const n = await openCreatorPicker(wp.id);
  if (!n) {
    log('❌ 未能打开「选择作品」列表');
    setState({ busy: '', message: '未能打开作品选择列表' });
    return;
  }
  for (let i = 0; i < 12; i++) {
    const sc = await sendTab(wp.id, { type: 'creator.scrollPicker' }, 2);
    await sleep(650);
    if (!(sc && sc.moved)) break;
  }
  const cr = await sendTab(wp.id, { type: 'creator.cards' });
  const cards = (cr && cr.cards) || [];
  await sendTab(wp.id, { type: 'creator.closePicker' }, 1);
  log(`创作者中心读到 ${cards.length} 个作品`);

  const works = [];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const title = (c.title || '').trim();
    let aweme = '', kind = 'video';
    const nt = normText(title);
    if (nt) {
      for (const [aid, p] of Object.entries(profile)) {
        const pt = normText(p.title || '');
        if (pt && (nt.slice(0, 18) === pt.slice(0, 18) || nt.slice(0, 18).includes(pt.slice(0, 18)) || pt.slice(0, 18).includes(nt.slice(0, 18)))) {
          aweme = aid; kind = p.kind || 'video'; break;
        }
      }
    }
    works.push({
      wid: aweme || `c${i}`,
      idx: i,
      aweme_id: aweme,
      kind,
      title: title || `作品 ${i + 1}`,
      date: c.date || '',
      stats: c.stats || [],
      cover: c.img || (aweme && profile[aweme] && profile[aweme].cover) || ''
    });
  }
  setState({ works });
  setState({ busy: '', message: `已同步 ${works.length} 个作品，点作品卡片即可加载评论` });
  log(`✅ 作品同步完成：${works.length} 个`);
  await persistNow();
}

/* ------------------------------ 作品评论加载/删除/拉黑 ------------------------------ */
async function loadWorkCommentsInternal(wid) {
  const work = (state.works || []).find(w => w.wid === wid);
  if (!work) { log('作品不存在，请先重新同步作品', 'warn'); setState({ busy: '', message: '作品不存在，请先同步作品' }); return; }
  const oldList = (state.work_comments_map && state.work_comments_map[wid]) || [];
  setState({ busy: 'wcomments', work_wid: wid, work_title: work.title || '', work_comments: oldList.slice(), message: '正在打开作品并加载评论……' });
  log(`开始加载作品评论：${(work.title || '').slice(0, 30)}`);
  let wp;
  try { wp = await enterWorkInCreator(work); }
  catch (e) { log('❌ 打开作品失败：' + e.message); setState({ busy: '', message: '打开作品失败：' + e.message }); return; }

  setState({ message: '正在展开回复并滚动加载评论……' });
  const collected = {};
  let stall = 0;
  for (let rnd = 0; rnd < 70; rnd++) {
    const step = await sendTab(wp.id, { type: 'creator.commentsStep', maxExpand: 2 }, 3);
    const cards = (step && step.comments) || [];
    let grew = false;
    for (const c of cards) {
      const key = workCommentKey(wid, c);
      if (!collected[key]) {
        collected[key] = {
          key, wid,
          name: c.name || '', time: c.time || '', content: c.content || '',
          likes: c.likes || '', isReply: !!c.isReply, uid: '',
          status: 'pending', note: ''
        };
        grew = true;
      }
    }
    const expanded = !!(step && step.expanded);
    const doneTxt = !!(step && step.done);
    if (doneTxt && !expanded && !grew) {
      stall++;
      if (stall >= 2) break;
    } else stall = 0;
    const scrolled = !!(step && step.moved);
    await sleep(750);
    if (!scrolled && doneTxt && !expanded && !grew) break;
  }

  const oldmap = Object.fromEntries(oldList.map(c => [c.key, c]));
  const merged = [];
  for (const c of Object.values(collected)) {
    const o = oldmap[c.key];
    if (o) {
      c.status = o.status || 'pending';
      c.note = o.note || '';
      if (o.uid) c.uid = o.uid;
      if (o.ai && o.ai.label) c.ai = o.ai;
    }
    if (!c.ai) c.ai = DrbAI.classifyText(c.content || '', state.custom_dict);
    merged.push(c);
  }
  const st = aiStats(merged);
  const map = Object.assign({}, state.work_comments_map || {});
  map[wid] = merged;
  setState({ work_comments_map: map, work_comments: merged, busy: '', message: `作品评论加载完成，共 ${merged.length} 条（AI：恶意 ${st.mal} · 良性 ${st.ben}）` });
  log(`✅ 作品评论加载完成：${merged.length} 条，AI 识别：恶意 ${st.mal} / 良性 ${st.ben}`);
  await persistNow();
}

async function deleteWorkInternal(keys) {
  const wid = state.work_wid;
  const work = (state.works || []).find(w => w.wid === wid);
  const map = state.work_comments_map || {};
  const cmap = Object.fromEntries((map[wid] || state.work_comments || []).map(c => [c.key, c]));
  const todo = keys.map(k => cmap[k]).filter(c => c && c.status !== 'deleted');
  if (!work || !todo.length) { setState({ busy: '', message: '没有可删除的评论' }); return; }
  setState({ busy: 'wdelete', message: '正在删除所选评论……' });
  log(`开始删除作品评论：${todo.length} 条`);
  let wp;
  try { wp = await enterWorkInCreator(work); }
  catch (e) { log('❌ 打开作品失败：' + e.message); setState({ busy: '', message: '打开作品失败：' + e.message }); return; }

  let done = 0, fail = 0;
  for (let i = 0; i < todo.length; i++) {
    const c = todo[i];
    setState({ message: `正在删除 ${i + 1}/${todo.length}：${c.name || ''}` });
    const res = await sendTab(wp.id, { type: 'creator.deleteComment', comment: { name: c.name, time: c.time, content: c.content } }, 3);
    const ok = !!(res && res.ok);
    c.status = ok ? 'deleted' : 'failed';
    c.note = (res && (res.note || res.error)) || (ok ? '已删除' : '删除失败');
    if (ok) { done++; log(`🗑 已删除评论：${c.name}（${(c.content || '').slice(0, 20)}）`); }
    else { fail++; log(`❌ 删除失败：${c.name}（${c.note}）`); }
    persistSoon();
    await sleep(450);
  }
  const map2 = Object.assign({}, state.work_comments_map || {});
  map2[wid] = Object.values(cmap);
  setState({ work_comments_map: map2, work_comments: Object.values(cmap), busy: '', message: `删除完成：成功 ${done}，失败 ${fail}` });
  log(`评论删除结束：成功 ${done}，失败 ${fail}`);
  await persistNow();
}

async function blockWorkInternal(keys) {
  const wid = state.work_wid;
  const work = (state.works || []).find(w => w.wid === wid);
  const map = state.work_comments_map || {};
  const cmap = Object.fromEntries((map[wid] || state.work_comments || []).map(c => [c.key, c]));
  const todo = keys.map(k => cmap[k]).filter(c => c && c.status !== 'blocked');
  if (!work || !todo.length) { setState({ busy: '', message: '没有可拉黑的评论者' }); return; }
  setState({ busy: 'wblock', message: '正在准备拉黑作品评论者……' });
  log(`开始拉黑作品评论者：${todo.length} 个`);

  const uids = {};
  const aweme = work.aweme_id;
  if (aweme) {
    setState({ message: '正在打开作品视频页，匹配评论者账号…' });
    const tab = await navigateDouyinTab(`https://www.douyin.com/${work.kind || 'video'}/${aweme}`);
    await sleep(2800);
    const need = new Set(todo.map(t => t.name).filter(Boolean));
    let stall = 0;
    for (let i = 0; i < 35; i++) {
      const r = await sendTab(tab.id, { type: 'video.scanAuthors' }, 2);
      if (r && r.map) {
        for (const [name, uid] of Object.entries(r.map)) if (need.has(name) && uid) uids[name] = uid;
      }
      if ([...need].every(n => uids[n])) break;
      if (!r || !r.moved) { stall++; if (stall >= 3) break; } else stall = 0;
      await sleep(950);
    }
    log(`视频页匹配到账号 ${Object.keys(uids).length}/${need.size} 个`);
  }
  const replyUidByName = {};
  for (const c of state.comments || []) if (c.name && c.uid) replyUidByName[c.name] = replyUidByName[c.name] || c.uid;

  let done = 0, fail = 0;
  for (let i = 0; i < todo.length; i++) {
    const t = todo[i];
    setState({ message: `正在拉黑 ${i + 1}/${todo.length}：${t.name || ''}` });
    const uid = t.uid || uids[t.name] || replyUidByName[t.name] || '';
    let res;
    if (!uid) res = { ok: false, note: '未找到该评论者的主页账号（可能已改名，或作品未匹配到视频）' };
    else res = await blockOne(uid, t.name || '');
    t.uid = t.uid || uid || '';
    t.status = res.ok ? 'blocked' : 'failed';
    t.note = res.note || (res.ok ? '已拉黑' : '拉黑失败');
    if (res.ok) { done++; log(`✅ 已拉黑：${t.name}`); }
    else { fail++; log(`❌ 拉黑失败：${t.name}（${t.note}）`); }
    persistSoon();
    if (!res.ok && res.risk) {
      log('⛔ 触发抖音安全验证且冷却重试后仍未恢复，已暂停剩余任务', 'warn');
      break;
    }
    await sleep(750);
  }
  const map2 = Object.assign({}, state.work_comments_map || {});
  map2[wid] = Object.values(cmap);
  const remaining = todo.length - done - fail;
  setState({ work_comments_map: map2, work_comments: Object.values(cmap), busy: '', message: remaining > 0 ? `拉黑已暂停：成功 ${done}，失败 ${fail}，${remaining} 个未处理` : `拉黑完成：成功 ${done}，失败 ${fail}` });
  log(`作品评论拉黑结束：成功 ${done}，失败 ${fail}`);
  await persistNow();
}

/* ------------------------------ 自动巡检 ------------------------------ */
async function runAutoPatrol(reason) {
  await ensureLoaded();
  const a = state.auto || {};
  if (!a.enabled) return { ok: false, error: '自动巡检未启用' };
  if (activeTask) { log('自动巡检：当前有任务正在运行，本轮跳过', 'warn'); return { ok: false, error: 'busy' }; }
  activeTask = 'auto';
  try {
    const logged = await checkLogin(true);
    if (!logged) {
      log('自动巡检跳过：尚未登录抖音，已打开登录页', 'warn');
      await navigateDouyinTab(DOUYIN_HOME);
      await recordAuto('自动巡检跳过：尚未登录抖音');
      return { ok: false, error: '未登录' };
    }
    log(`自动巡检开始（${reason || '定时'}），拉取最近 ${state.window_minutes || 30} 分钟回复评论…`);
    await fetchRepliesInternal(state.window_minutes || 30, true);
    return { ok: true };
  } catch (e) {
    log('自动巡检异常：' + String(e && e.message || e), 'err');
    await recordAuto('自动巡检异常：' + String(e && e.message || e));
    setState({ busy: '' });
    return { ok: false, error: String(e) };
  } finally {
    activeTask = null;
    pauseRequested = false; stopRequested = false;
  }
}

async function setupAlarm() {
  const a = state.auto || {};
  try { await chrome.alarms.clear(ALARM_NAME); } catch (_) {}
  if (a.enabled) {
    const minutes = Math.max(1, Math.min(1440, parseInt(a.interval_minutes, 10) || 30));
    await chrome.alarms.create(ALARM_NAME, { delayInMinutes: minutes, periodInMinutes: minutes });
    setState({ auto: Object.assign({}, a, { interval_minutes: minutes, next_run_ts: Date.now() / 1000 + minutes * 60 }) });
  } else {
    setState({ auto: Object.assign({}, a, { next_run_ts: 0 }) });
  }
  await persistNow();
}

/* ------------------------------ 事件监听 ------------------------------ */
chrome.runtime.onInstalled.addListener(async () => {
  await ensureLoaded();
  await checkLogin(true);
  await setupAlarm();
});
chrome.runtime.onStartup.addListener(async () => {
  await ensureLoaded();
  await checkLogin(true);
  const a = state.auto || {};
  if (a.enabled) await setupAlarm();
});
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  await ensureLoaded();
  await runAutoPatrol('定时');
});

chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('app.html');
  const tabs = await chrome.tabs.query({ url });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    try { await chrome.windows.update(tabs[0].windowId, { focused: true }); } catch (_) {}
  } else {
    await chrome.tabs.create({ url, active: true });
  }
});

/* ------------------------------ 消息处理 ------------------------------ */
const handlers = {
  getState: async () => {
    await ensureLoaded();
    return { ok: true, state: compactState() };
  },
  checkLogin: async () => {
    await ensureLoaded();
    const logged = await checkLogin(true);
    return { ok: true, logged_in: logged };
  },
  openLogin: async () => {
    await ensureLoaded();
    setState({ login: 'waiting_scan', message: '请在弹出的抖音页面扫码登录……' });
    const tab = await navigateDouyinTab(DOUYIN_HOME);
    await sleep(1200);
    const logged = await checkLogin(false);
    if (logged) {
      setState({ login: 'logged_in', message: '检测到已登录状态' });
      log('检测到已登录状态');
      return { ok: true, logged_in: true };
    }
    setState({ login: 'waiting_scan' });
    const opened = await sendTab(tab.id, { type: 'login.open' }, 4);
    if (opened && opened.ok) {
      log(opened.qr ? '已打开抖音登录二维码，请在弹出的页面扫码登录' : '已点击登录按钮，请在弹出的页面扫码登录');
    } else {
      log('请在弹出的抖音页面点击右上角「登录」并扫码');
    }
    return { ok: true, logged_in: false };
  },
  startFetch: async (msg) => {
    await ensureLoaded();
    const minutes = Math.max(0, parseInt(msg.minutes, 10) || 0);
    return startTask('fetch', () => fetchRepliesInternal(minutes, false));
  },
  pauseFetch: async () => { pauseRequested = true; setState({ paused: true }); return { ok: true }; },
  resumeFetch: async () => { pauseRequested = false; setState({ paused: false }); return { ok: true }; },
  stopFetch: async () => { stopRequested = true; setState({ stop_requested: true, paused: false }); pauseRequested = false; return { ok: true }; },
  clearComments: async () => { await ensureLoaded(); setState({ comments: [] }); await persistNow(); return { ok: true }; },
  clearLogs: async () => { await ensureLoaded(); setState({ logs: [] }); await persistNow(); return { ok: true }; },
  aiReply: async () => {
    await ensureLoaded();
    aiReclassifyList(state.comments || []);
    const st = aiStats(state.comments || []);
    await persistNow();
    return { ok: true, count: st.mal + st.ben, malicious: st.mal, benign: st.ben };
  },
  aiWork: async () => {
    await ensureLoaded();
    aiReclassifyList(state.work_comments || []);
    const st = aiStats(state.work_comments || []);
    const map = Object.assign({}, state.work_comments_map || {});
    if (state.work_wid) map[state.work_wid] = state.work_comments;
    setState({ work_comments_map: map });
    await persistNow();
    return { ok: true, count: st.mal + st.ben, malicious: st.mal, benign: st.ben };
  },
  calibrate: async (msg) => {
    await ensureLoaded();
    const kind = msg.kind === 'benign' ? 'benign' : 'malicious';
    const word = String(msg.word || '').trim().slice(0, 20);
    if (!word) return { ok: false, error: '关键词不能为空' };
    const dict = Object.assign({ malicious: [], benign: [] }, state.custom_dict || {});
    dict.malicious = Array.isArray(dict.malicious) ? dict.malicious.slice() : [];
    dict.benign = Array.isArray(dict.benign) ? dict.benign.slice() : [];
    const list = dict[kind];
    let added = null;
    if (msg.op === 'remove') {
      const before = list.length;
      dict[kind] = list.filter(w => w !== word);
      added = dict[kind].length !== before ? true : false;
    } else {
      if (!list.includes(word)) {
        if (list.length >= 200) return { ok: false, error: '该类词典已达 200 个上限' };
        list.push(word);
        added = true;
      } else {
        added = false;
      }
    }
    setState({ custom_dict: dict });
    reclassifyAll();
    const stR = aiStats(state.comments || []);
    const stW = aiStats(state.work_comments || []);
    const kindTxt = kind === 'malicious' ? '恶意' : '良性';
    if (added) log(`✎ 人工校准：${msg.op === 'remove' ? '移除' : '新增'}${kindTxt}词典「${word}」，已重新识别`);
    return { ok: true, added, custom_dict: dict, stats: { reply_count: (state.comments || []).length, reply_malicious: stR.mal, reply_benign: stR.ben, work_count: (state.work_comments || []).length, work_malicious: stW.mal, work_benign: stW.ben }, reply_malicious: stR.mal, reply_benign: stR.ben };
  },
  startBlock: async (msg) => {
    await ensureLoaded();
    const keys = Array.isArray(msg.keys) ? msg.keys : [];
    return startTask('block', async () => {
      setState({ busy: 'block', message: '正在拉黑所选账号……' });
      const list = state.comments || [];
      const todo = list.filter(c => keys.includes(c.key) && c.status !== 'blocked');
      if (!todo.length) { setState({ busy: '', message: '没有可拉黑的账号' }); return; }
      log(`开始拉黑回复评论账号：${todo.length} 个`);
      const r = await blockReplyList(todo, {});
      setState({ busy: '', message: `拉黑完成：成功 ${r.success}，失败 ${r.fail}` });
      log(`拉黑结束：成功 ${r.success}，失败 ${r.fail}`);
    });
  },
  syncWorks: async () => {
    await ensureLoaded();
    return startTask('works', syncWorksInternal);
  },
  startLoadWork: async (msg) => {
    await ensureLoaded();
    return startTask('wcomments', () => loadWorkCommentsInternal(msg.wid));
  },
  startDeleteWork: async (msg) => {
    await ensureLoaded();
    const keys = Array.isArray(msg.keys) ? msg.keys : [];
    return startTask('wdelete', () => deleteWorkInternal(keys));
  },
  startBlockWork: async (msg) => {
    await ensureLoaded();
    const keys = Array.isArray(msg.keys) ? msg.keys : [];
    return startTask('wblock', () => blockWorkInternal(keys));
  },
  setAuto: async (msg) => {
    await ensureLoaded();
    const a = state.auto || {};
    const enabled = ('enabled' in msg) ? !!msg.enabled : !!a.enabled;
    const interval = ('interval_minutes' in msg)
      ? Math.max(1, Math.min(1440, parseInt(msg.interval_minutes, 10) || a.interval_minutes || 30))
      : Math.max(1, Math.min(1440, parseInt(a.interval_minutes, 10) || 30));
    const action = ('action' in msg && ['block_malicious', 'observe'].includes(msg.action))
      ? msg.action
      : (a.action === 'observe' ? 'observe' : 'block_malicious');
    const next = Object.assign({}, a, { enabled, interval_minutes: interval, action });
    if ('window_minutes' in msg) {
      state.window_minutes = Math.max(0, Math.min(100000, parseInt(msg.window_minutes, 10) || 0));
    }
    if (enabled) {
      const scheduleChanged = !a.enabled || (parseInt(a.interval_minutes, 10) || 30) !== interval;
      if (scheduleChanged || !next.next_run_ts) next.next_run_ts = Date.now() / 1000 + interval * 60;
    } else {
      next.next_run_ts = 0;
    }
    setState({ auto: next });
    if (enabled !== !!a.enabled || (parseInt(a.interval_minutes, 10) || 30) !== interval) await setupAlarm();
    else await persistNow();
    if (enabled !== !!a.enabled || action !== a.action) {
      log(enabled ? `自动巡检已启用：每 ${interval} 分钟拉取一次，规则：${action === 'block_malicious' ? 'AI 恶意评论 → 自动拉黑账号' : 'AI 恶意评论 → 仅标记不拉黑'}` : '自动巡检已关闭');
    }
    return { ok: true, auto: state.auto };
  },
  runAuto: async () => {
    await ensureLoaded();
    if (activeTask) return { ok: false, error: '当前有任务正在运行' };
    setTimeout(() => { runAutoPatrol('手动').catch(() => {}); }, 30);
    return { ok: true, started: true };
  },
  updateWindow: async (msg) => {
    await ensureLoaded();
    const minutes = Math.max(0, Math.min(100000, parseInt(msg.minutes, 10) || 0));
    setState({ window_minutes: minutes });
    await persistNow();
    return { ok: true };
  }
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type || !handlers[msg.type]) return;
  Promise.resolve()
    .then(() => handlers[msg.type](msg))
    .then(res => sendResponse(res || { ok: true }))
    .catch(err => sendResponse({ ok: false, error: String(err && err.message || err) }));
  return true;
});