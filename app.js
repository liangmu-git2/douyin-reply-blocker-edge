
/* ============================ 状态 ============================ */
let state = {login:'unknown', busy:'', message:'', comments:[], logs:[], window_minutes:30, paused:false, works:[], work_wid:'', work_title:'', work_comments:[], auto:{enabled:false, interval_minutes:30, action:'block_malicious', next_run_ts:0, last_run_ts:0, last_result:''}, custom_dict:{malicious:[],benign:[]}};
let selected = new Set();
let selectedW = new Set();
let tab = 'reply';
let q = '';
let onlyPending = false;
let aiFilter = 'all';
let wq = '';
let wOnlyPending = false;
let wAiFilter = 'all';
let prevWKeys = new Set();
let prevBusy = '';
let prevKeys = new Set();      // 上一轮已渲染过的 key，用于入场动画
let winInit = false;
let fetchStart = 0;
let logsSig = '';
let prevLogCount = 0;
let logsClearedAt = 0;         // 客户端「清空」后从该下标开始显示新日志

const $ = id => document.getElementById(id);
const esc = s => (s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* 头像渐变（按名字哈希取色） */
const PALETTES = [
  ['#fe2c55','#ff8a5c'], ['#6366f1','#22d3ee'], ['#f59e0b','#ef4444'],
  ['#10b981','#3b82f6'], ['#8b5cf6','#ec4899'], ['#0ea5e9','#818cf8'],
  ['#f43f5e','#f97316'], ['#14b8a6','#84cc16']
];
function hash(s){let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;return h;}
function pal(name){return PALETTES[hash(name||'')%PALETTES.length];}
function initial(name){const c=[...((name||'?').trim()||'?')].find(ch=>/[\w\u4e00-\u9fa5]/.test(ch)); return (c||'?').toUpperCase();}

/* ============================ 右侧：运行日志 ============================ */
function parseLogLine(line){
  const m = /^\[(\d{2}:\d{2}:\d{2})\]\s*(.*)$/.exec(line || '');
  const t = m ? m[1] : '';
  const text = m ? m[2] : String(line || '');
  let level = 'info';
  if (/^❌/.test(text) || (/失败/.test(text) && !/完成/.test(text))) level = 'err';
  else if (/^✅|完成|已拉黑|已登录|成功|保留/.test(text)) level = 'ok';
  else if (/暂停|停止|⚠/.test(text)) level = 'warn';
  return {t, level, text};
}
function visibleLogs(){
  const logs = state.logs || [];
  if (logsClearedAt > logs.length) logsClearedAt = 0;
  return logs.slice(logsClearedAt);
}
function renderLogs(){
  const logs = visibleLogs();
  const sig = logsClearedAt + '|' + logs.length + '|' + (logs[logs.length - 1] || '');
  if (sig === logsSig) return;
  const stream = $('logStream');
  const grew = logs.length > prevLogCount;
  logsSig = sig;
  prevLogCount = logs.length;
  if (!logs.length){
    stream.innerHTML = `<div class="log-empty">暂无运行日志。开始拉取或处理评论后，日志会实时显示在这里。</div>`;
    $('logCount').textContent = '0';
    return;
  }
  stream.innerHTML = logs.map((line, i) => {
    const it = parseLogLine(line);
    const isNew = grew && i === logs.length - 1;
    return `<div class="log-item ${it.level}${isNew ? ' new' : ''}"><span class="lt">${esc(it.t)}</span><span class="lv"></span><span class="txt">${esc(it.text)}</span></div>`;
  }).join('');
  if (grew) stream.scrollTop = stream.scrollHeight;
  $('logCount').textContent = logs.length;
}
function renderTask(){
  const card = $('taskCard');
  const st = $('taskState');
  const busy = state.busy || '';
  card.classList.remove('running', 'paused');
  st.classList.remove('run', 'pause', 'done');
  let label = '空闲', mode = '', live = false;
  if (busy === 'fetch'){
    if (state.paused){ label = `已暂停 · 保留 ${(state.comments || []).length} 条`; mode = 'paused'; st.classList.add('pause'); }
    else { label = state.message || '正在拉取回复评论…'; mode = 'running'; st.classList.add('run'); live = true; }
  } else if (busy === 'block'){ label = state.message || '正在拉黑所选账号…'; mode = 'running'; st.classList.add('run'); live = true; }
  else if (busy === 'login'){ label = state.login === 'waiting_scan' ? '等待扫码登录…' : '正在打开浏览器并登录…'; mode = 'running'; st.classList.add('run'); live = true; }
  else if (busy === 'works'){ label = state.message || '正在同步我的作品…'; mode = 'running'; st.classList.add('run'); live = true; }
  else if (busy === 'wcomments'){ label = state.message || '正在加载作品评论…'; mode = 'running'; st.classList.add('run'); live = true; }
  else if (busy === 'wdelete'){ label = state.message || '正在删除所选评论…'; mode = 'running'; st.classList.add('run'); live = true; }
  else if (busy === 'wblock'){ label = state.message || '正在拉黑作品评论者…'; mode = 'running'; st.classList.add('run'); live = true; }
  else {
    const n = tab === 'reply' ? (state.comments || []).length : (state.work_comments || []).length;
    label = tab === 'reply' ? `空闲 · 已采集 ${n} 条` : `空闲 · 当前作品 ${n} 条`;
    if (n > 0) st.classList.add('done');
  }
  $('taskStateTxt').textContent = label;
  if (mode === 'running') card.classList.add('running');
  if (mode === 'paused') card.classList.add('paused');
  $('logPanel').classList.toggle('live', live);
  $('taskTime').textContent = fmtTime(fetchStart ? Date.now() - fetchStart : 0);
  if (tab === 'reply'){
    $('taskScope').textContent = scopeText();
    $('taskCount').textContent = (state.comments || []).length;
    $('taskThirdK').textContent = '已勾选';
    $('taskThirdV').textContent = selected.size;
    const cs = state.comments || [];
    setDist(cs.filter(c => (c.ai || {}).label === 'malicious').length, cs.filter(c => (c.ai || {}).label === 'benign').length);
  } else {
    const wc = state.work_comments || [];
    $('taskScope').textContent = '作品控评';
    $('taskCount').textContent = wc.length;
    $('taskThirdK').textContent = '作品数';
    $('taskThirdV').textContent = (state.works || []).length;
    setDist(wc.filter(c => (c.ai || {}).label === 'malicious').length, wc.filter(c => (c.ai || {}).label === 'benign').length);
  }
}
function setDist(mal, ben){
  const total = mal + ben || 1;
  $('distMal').textContent = mal; $('distBen').textContent = ben;
  $('distMalBar').style.width = (mal / total * 100) + '%';
  $('distBenBar').style.width = (ben / total * 100) + '%';
}

/* ============================ 自动巡检 ============================ */
function autoCfg(){
  return state.auto || {enabled:false, interval_minutes:30, action:'block_malicious', next_run_ts:0, last_run_ts:0, last_result:''};
}
function getWinMinutes(){
  let m = parseInt($('minutes').value, 10);
  if (isNaN(m) || m < 0) m = 0;
  return m;
}
function fmtClock(ts){
  const d = new Date(ts * 1000);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(x => String(x).padStart(2,'0')).join(':');
}
function fmtRemain(sec){
  sec = Math.max(0, Math.ceil(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? String(h).padStart(2,'0') + ':' : '') + String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0');
}
function updateAutoCountdown(){
  const a = autoCfg();
  const el = $('autoNextTxt');
  if (!el) return;
  const btn = $('btnAutoRun');
  if (btn) btn.disabled = !a.enabled || !!state.busy || state.login !== 'logged_in';
  if (!a.enabled){
    el.textContent = '自动巡检未启用';
    el.classList.remove('due');
    return;
  }
  const nextTs = Number(a.next_run_ts || 0);
  if (!nextTs){
    el.textContent = '自动巡检已启用，等待排期…';
    el.classList.remove('due');
    return;
  }
  const remain = nextTs - Date.now() / 1000;
  if (remain <= 0){
    el.textContent = state.busy ? '已到执行时间，等待当前任务结束…' : '即将执行自动巡检…';
    el.classList.add('due');
  } else {
    el.innerHTML = `下次 <b>${fmtClock(nextTs)}</b>（还剩 <b>${fmtRemain(remain)}</b>）`;
    el.classList.remove('due');
  }
}
function renderAuto(){
  const a = autoCfg();
  $('autoCard').classList.toggle('on', !!a.enabled);
  if (document.activeElement !== $('autoInterval')) $('autoInterval').value = a.interval_minutes || 30;
  if (document.activeElement !== $('autoAction')) $('autoAction').value = a.action || 'block_malicious';
  if (document.activeElement !== $('autoEnabled')) $('autoEnabled').checked = !!a.enabled;
  const last = $('autoLastTxt');
  if (a.last_result){
    const t = a.last_run_ts ? fmtClock(a.last_run_ts).slice(0, 5) + ' ' : '';
    last.textContent = `上次：${t}${a.last_result}`;
    last.title = last.textContent;
    last.classList.toggle('err', /失败|出错|跳过|异常/.test(a.last_result));
  } else {
    last.textContent = '上次：暂无执行记录';
    last.title = '';
    last.classList.remove('err');
  }
  updateAutoCountdown();
}
async function saveAuto(payload, okMsg){
  const r = await post('/api/auto', payload);
  if (r && r.ok && r.data && r.data.auto){
    state.auto = r.data.auto;
    renderAuto();
    pollSoon(60);
    if (okMsg) toast(okMsg);
  }
  return r;
}
$('autoEnabled').addEventListener('change', async e => {
  const want = e.target.checked;
  const cfg = autoCfg();
  let iv = parseInt($('autoInterval').value, 10);
  if (isNaN(iv)) iv = cfg.interval_minutes || 30;
  iv = Math.min(1440, Math.max(1, iv));
  const action = $('autoAction').value || cfg.action || 'block_malicious';
  if (want){
    e.target.checked = false;
    const win = getWinMinutes();
    const rule = action === 'block_malicious'
      ? '并对 AI 判定为「恶意评论」且未处理的账号自动拉黑（良性评论不处理）'
      : '并用 AI 识别标记恶意评论（不自动拉黑）';
    openDialog({
      title: '启用自动巡检？',
      desc: `启用后每 ${iv} 分钟自动拉取最近 ${win ? win + ' 分钟' : '全部历史'}的回复评论，${rule}。${action === 'block_malicious' ? '会自动对真实账号执行拉黑操作，' : ''}可随时关闭。`,
      names: [],
      okText: '启用自动巡检',
      violet: action !== 'block_malicious',
      onOk: async () => {
        const r = await saveAuto({enabled: true, interval_minutes: iv, action, window_minutes: win}, `已启用自动巡检：每 <b>${iv}</b> 分钟执行一次`);
        if (!(r && r.ok)) renderAuto();
      }
    });
    return;
  }
  const r = await saveAuto({enabled: false}, '已关闭自动巡检');
  if (!(r && r.ok)) e.target.checked = true;
});
$('autoInterval').addEventListener('change', async e => {
  const cfg = autoCfg();
  let v = parseInt(e.target.value, 10);
  if (isNaN(v)) v = cfg.interval_minutes || 30;
  v = Math.min(1440, Math.max(1, v));
  e.target.value = v;
  if (v === (cfg.interval_minutes || 30)){ e.target.blur(); return; }
  const r = await saveAuto({interval_minutes: v, window_minutes: getWinMinutes()}, cfg.enabled ? `自动巡检间隔已更新：每 <b>${v}</b> 分钟` : `已保存间隔：每 ${v} 分钟`);
  if (!(r && r.ok)) e.target.value = cfg.interval_minutes || 30;
  e.target.blur();
});
$('autoAction').addEventListener('change', async e => {
  const cfg = autoCfg();
  const val = e.target.value;
  const prev = cfg.action || 'block_malicious';
  if (val === prev) return;
  if (cfg.enabled && val === 'block_malicious'){
    e.target.value = prev;
    openDialog({
      title: '切换为「恶意评论自动拉黑」？',
      desc: '切换后，之后每次自动巡检都会把 AI 判定为「恶意评论」且未处理的账号自动拉黑，是否切换？',
      names: [],
      okText: '确认切换',
      onOk: async () => { await saveAuto({action: 'block_malicious'}, '规则已切换：AI 恶意评论 → 自动拉黑'); }
    });
    return;
  }
  const r = await saveAuto({action: val}, val === 'observe' ? '规则已切换：仅标记，不自动拉黑' : '规则已保存：AI 恶意评论 → 自动拉黑');
  if (!(r && r.ok)) e.target.value = prev;
});
$('btnAutoRun').onclick = () => {
  const a = autoCfg();
  if (!a.enabled || state.busy) return;
  const win = getWinMinutes();
  const runNow = async () => {
    const r = await post('/api/auto/run', {});
    if (r && r.ok) toast('已触发自动巡检，拉取完成后将按 AI 结果处理');
    pollSoon(150);
  };
  if (a.action === 'block_malicious'){
    openDialog({
      title: '立即执行一次自动巡检？',
      desc: `将立即拉取最近 ${win ? win + ' 分钟' : '全部历史'}的回复评论，并把 AI 判定为「恶意评论」且未处理的账号自动拉黑。`,
      names: [],
      okText: '立即执行',
      onOk: runNow
    });
  } else {
    runNow();
  }
};

/* ============================ 人工校准 ============================ */
let calibCtx = {key:'', source:'reply', kind:'malicious'};
function reasonTerms(reason){
  const r = String(reason || '');
  let body = '';
  let m = /(?:命中[^：:]*|人工校准(?:恶意|良性)词|广告引流话术)[：:]\s*(.+)$/.exec(r);
  if (m) body = m[1];
  else { m = /正向\/友善表达（(.+?)）/.exec(r); if (m) body = m[1]; }
  if (!body) return [];
  const out = [];
  body.split(/[、,，\/]/).forEach(x => {
    const w = x.trim();
    if (w && w.length <= 12 && w !== '存在明显攻击/威胁倾向' && !out.includes(w)) out.push(w);
  });
  return out.slice(0, 6);
}
function openCalib(c, source){
  if (!c) return;
  calibCtx = {key: c.key, source: source || 'reply', kind: 'malicious'};
  $('calibQuote').textContent = c.content || '（无评论内容）';
  const a = c.ai || {};
  $('calibMeta').innerHTML = `<span>${esc(c.name || '未知账号')}</span>${aiBadge(c)}<span>当前：${esc(a.reason || '尚未识别')}</span>`;
  const terms = reasonTerms(a.reason || '');
  const input = $('calibWord');
  input.value = terms[0] || '';
  $('calibSuggest').innerHTML = terms.length
    ? `<span style="font-size:10.5px;color:var(--faint)">评论中的识别词：</span>` + terms.map(t => `<button type="button" class="sug-chip" data-sug="${esc(t)}">${esc(t)}</button>`).join('')
    : '';
  setCalibKind('malicious');
  renderCalibDict();
  $('calibMask').classList.add('show');
  setTimeout(() => { try { input.focus(); input.select(); } catch(e){} }, 60);
}
function setCalibKind(kind){
  calibCtx.kind = kind === 'benign' ? 'benign' : 'malicious';
  [...$('calibKind').querySelectorAll('button[data-v]')].forEach(b => b.classList.toggle('on', b.dataset.v === calibCtx.kind));
  const btn = $('calibSave');
  btn.className = 'btn ' + (calibCtx.kind === 'malicious' ? 'danger solid' : 'ok solid');
  btn.textContent = calibCtx.kind === 'malicious' ? '加入恶意词典并重新识别' : '加入良性词典并重新识别';
  $('calibWord').placeholder = calibCtx.kind === 'malicious' ? '输入关键词，例如：护主' : '输入关键词，例如：开玩笑';
}
function renderCalibDict(){
  const d = state.custom_dict || {malicious:[], benign:[]};
  const mal = d.malicious || [], ben = d.benign || [];
  const chips = [];
  mal.forEach(w => chips.push(`<span class="dict-chip bad" title="人工校准恶意词">${esc(w)}<button type="button" data-rm-kind="malicious" data-rm-word="${esc(w)}" title="移除并重新识别">×</button></span>`));
  ben.forEach(w => chips.push(`<span class="dict-chip ok" title="人工校准良性词">${esc(w)}<button type="button" data-rm-kind="benign" data-rm-word="${esc(w)}" title="移除并重新识别">×</button></span>`));
  $('calibDictChips').innerHTML = chips.length ? chips.join('') : '<span class="dict-empty">还没有自定义词条，添加后会显示在这里，可点 × 移除</span>';
  $('calibDictCount').textContent = (mal.length || ben.length) ? `恶意 ${mal.length} · 良性 ${ben.length}` : '';
}
function closeCalib(){ $('calibMask').classList.remove('show'); }

/* ============================ 列表 ============================ */
function currentList(){
  const kw = q.trim().toLowerCase();
  return state.comments.filter(c => {
    const st = c.status || 'pending';
    if (onlyPending && st !== 'pending') return false;
    if (aiFilter !== 'all' && ((c.ai || {}).label || '') !== aiFilter) return false;
    if (kw && !((String(c.name||'')).toLowerCase().includes(kw) || (String(c.content||'')).toLowerCase().includes(kw))) return false;
    return true;
  });
}

/* AI 识别结果徽章（恶意评论 / 良性评论） */
function aiBadge(c){
  const a = c.ai;
  if (!a || !a.label) return `<span class="chip ai-none" title="尚未识别，可点「AI 重新识别」">未识别</span>`;
  const mal = a.label === 'malicious';
  const label = mal ? '恶意评论' : '良性评论';
  const pct = (a.conf != null ? a.conf : (mal ? a.score : 100 - (a.score || 0))) + '%';
  const src = a.source === 'llm' ? '大模型识别' : '内置智能识别';
  const tip = `${src} · 置信度 ${pct}${a.score != null ? ' · 风险分 ' + a.score : ''} · ${a.reason || ''}`;
  const ico = mal
    ? `<svg viewBox="0 0 256 256" fill="currentColor"><path d="M128 24a104 104 0 1 0 104 104A104.11 104.11 0 0 0 128 24Zm0 192a88 88 0 1 1 88-88 88.1 88.1 0 0 1-88 88Zm21.66-125.66L128 112l-21.66-21.66a8 8 0 0 0-11.31 11.32L116.69 124l-21.66 21.66a8 8 0 0 0 11.31 11.32L128 135.31l21.66 21.66a8 8 0 0 0 11.32-11.32L139.31 124l21.66-21.66a8 8 0 0 0-11.31-11.32Z"/></svg>`
    : `<svg viewBox="0 0 256 256" fill="currentColor"><path d="M104 172.7 65.7 134.3a8 8 0 0 1 11.3-11.3L104 150.1l73.4-73.4a8 8 0 0 1 11.3 11.3l-84.7 84.7Z"/></svg>`;
  return `<span class="chip ${mal ? 'ai-bad' : 'ai-ok'}" title="${esc(tip)}">${ico}${label} · ${esc(pct)}</span>`;
}

function rowHTML(c, animate, selSet){
  const sel = selSet || selected;
  const st = (c.status === 'deleted') ? 'deleted' : (c.status || 'pending');
  const bg = `linear-gradient(135deg,${pal(c.name)[0]},${pal(c.name)[1]})`;
  const blockingNow = (state.busy === 'block' || state.busy === 'wblock') && st !== 'blocked' && st !== 'deleted' && (state.message || '').includes(c.name);
  let chip;
  if (st === 'blocked'){
    chip = `<span class="chip blocked"><svg viewBox="0 0 256 256" fill="currentColor"><path d="M104 172.7 65.7 134.3a8 8 0 0 1 11.3-11.3L104 150.1l73.4-73.4a8 8 0 0 1 11.3 11.3l-84.7 84.7Z"/></svg>已拉黑</span>`;
  } else if (blockingNow){
    chip = `<span class="chip blocking"><i class="spin"></i>拉黑中…</span>`;
  } else if (st === 'deleted'){
    chip = `<span class="chip deleted">已删除</span>`;
  } else if (st === 'failed'){
    chip = `<span class="chip failed" title="${esc(c.note || '处理失败')}">失败</span>`;
  } else {
    chip = `<span class="chip pending">未处理</span>`;
  }
  const checked = sel.has(c.key) ? 'checked' : '';
  const disabled = (st === 'blocked' || blockingNow || st === 'deleted') ? 'disabled' : '';
  const cls = ['row'];
  if (st === 'blocked') cls.push('blocked');
  if (st === 'deleted') cls.push('deleted');
  if (blockingNow) cls.push('blocking');
  if (checked) cls.push('picked');
  if (animate) cls.push('enter');
  if (c.ai && c.ai.label === 'malicious') cls.push('malicious');
  return `<div class="${cls.join(' ')}" data-key="${esc(c.key)}">
    <label class="cb"><input type="checkbox" class="pick" ${checked} ${disabled}><span class="box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span></label>
    <div class="user">
      <span class="avatar" style="background:${bg}">${esc(initial(c.name))}</span>
      <div class="meta"><span class="uname" title="${esc(c.name)}">${esc(c.name)}</span><span class="uid" title="${esc(c.uid || '')}">${esc(c.uid || (c.isReply ? '↳ 回复评论' : ''))}</span></div>
    </div>
    <div class="content" title="${esc(c.content)}">${esc(c.content)}</div>
    <div class="ai-cell">${aiBadge(c)}</div>
    <div class="time">${esc(c.time || '')}</div>
    <div>${chip}</div>
    <div class="calib-cell"><button class="calib-btn" type="button" data-calib="1" title="人工校准：把关键词加入恶意/良性词典并立即重新识别">校准</button></div>
  </div>`;
}

function renderList(animateNew){
  const tbody = $('tbody');
  const sc = tbody.scrollTop;
  const list = currentList();
  const fetching = state.busy === 'fetch';
  const anim = new Set();
  if (animateNew){
    for (const c of list) if (!prevKeys.has(c.key)) anim.add(c.key);
  }
  if (!list.length){
    tbody.innerHTML = '';
    $('empty').style.display = '';
    $('emptyTxt').textContent = state.comments.length
      ? '当前筛选条件下没有匹配的评论。'
      : '还没有数据。设置好时间窗口后，点「开始拉取」自动收集「回复了你的评论」。';
  } else {
    $('empty').style.display = 'none';
    tbody.innerHTML = list.map(c => rowHTML(c, anim.has(c.key))).join('');
  }
  tbody.scrollTop = sc;
  prevKeys = new Set(state.comments.map(c => c.key));
  return list;
}

/* ============================ 渲染 ============================ */
function scopeText(){
  const m = parseInt($('minutes').value, 10) || 0;
  return m > 0 ? `最近 ${m} 分钟` : '不限时间';
}

function fmtTime(ms){
  const sec = Math.max(0, Math.floor(ms / 1000));
  return String(Math.floor(sec/60)).padStart(2,'0') + ':' + String(sec%60).padStart(2,'0');
}

function render(){
  const fetching = state.busy === 'fetch';
  const blocking = state.busy === 'block';

  // 登录状态胶囊
  const pill = $('loginPill');
  const lm = {
    logged_in: ['', '已登录 · 登录态已保存'],
    not_logged_in: ['off', '未登录，点击登录抖音'],
    waiting_scan: ['wait', '等待扫码登录…'],
    logged_out: ['off', '未登录（扫码超时，请重试）'],
    unknown: ['off', '登录状态：未知'],
  }[state.login] || ['off', '登录状态：未知'];
  pill.className = 'login-pill ' + lm[0];
  $('loginTxt').textContent = lm[1];

  // 列表（同时把勾选收敛到「当前筛选下可见且未拉黑」的行）
  const list = currentList();
  const visKeys = new Set(list.filter(c => (c.status || 'pending') !== 'blocked').map(c => c.key));
  for (const k of [...selected]) if (!visKeys.has(k)) selected.delete(k);
  renderList(fetching);

  const blockedCount = state.comments.filter(c => c.status === 'blocked').length;
  $('cntAll').textContent = state.comments.length;
  $('cntShown').textContent = list.length;
  $('cntPicked').textContent = selected.size;
  $('stCollected').textContent = state.comments.length;
  $('stPicked').textContent = selected.size;
  $('stBlocked').textContent = blockedCount;
  const selectable = list.filter(c => (c.status || 'pending') !== 'blocked');
  $('checkAll').checked = selectable.length > 0 && selectable.every(c => selected.has(c.key));
  $('btnBlock').disabled = !!state.busy || selected.size === 0;
  $('btnBlockTxt').textContent = blocking ? `拉黑中…（${selected.size}）` : `拉黑所选（${selected.size}）`;
  $('aiMalCnt').textContent = state.comments.filter(c => (c.ai || {}).label === 'malicious').length;
  $('aiBenCnt').textContent = state.comments.filter(c => (c.ai || {}).label === 'benign').length;
  $('btnAiReply').disabled = !!state.busy;

  // 按钮状态
  $('btnFetch').hidden = fetching;
  $('btnPause').hidden = !fetching;
  $('btnStop').hidden = !fetching;
  $('btnPauseTxt').textContent = state.paused ? '继续拉取' : '暂停';
  $('btnPause').classList.toggle('amber', !state.paused);
  $('btnFetch').disabled = !!state.busy;
  $('btnLogin').disabled = !!state.busy;
  $('btnLogin').textContent = state.login === 'logged_in' ? '重新登录' : '① 启动并登录抖音';
  $('btnLogin').classList.toggle('primary', state.login !== 'logged_in');
  $('btnClear').disabled = !!state.busy;
  $('minutes').disabled = fetching;
  $('minus').disabled = fetching;
  $('plus').disabled = fetching;

  if (!winInit && state.window_minutes != null && document.activeElement !== $('minutes')){
    $('minutes').value = state.window_minutes;
    winInit = true;
  }

  // 进度区（控制台内嵌紧凑版）
  const msg = state.message || '';
  const scan = $('scan');
  scan.classList.toggle('on', fetching && !state.paused);
  scan.classList.toggle('paused', fetching && !!state.paused);
  const panel = $('panel');
  panel.classList.toggle('fetching', fetching && !state.paused);
  panel.classList.toggle('paused', fetching && !!state.paused);
  const fill = $('barFill');
  if (fetching){
    if (state.paused){
      $('scanLabel').textContent = `已暂停 · 已保留 ${state.comments.length} 条`;
    } else {
      $('scanLabel').textContent = msg || '正在拉取「回复我的评论」…';
    }
    if (!fetchStart) fetchStart = Date.now();
    $('scanTime').textContent = fmtTime(Date.now() - fetchStart);
  } else {
    fetchStart = 0;
    $('scanLabel').textContent = msg || '就绪 · 点「开始拉取」采集回复评论';
    $('scanTime').textContent = '00:00';
    fill.style.width = state.comments.length ? '100%' : '0';
  }
  $('scanCount').textContent = state.comments.length;
  $('scanScope').textContent = scopeText();

  // 右侧日志 & 任务状态
  renderLogs();
  renderWork(state.busy === 'wcomments');
  renderTask();
  renderAuto();
}

/* ============================ 作品控评 ============================ */
function currentWList(){
  const kw = wq.trim().toLowerCase();
  return (state.work_comments || []).filter(c => {
    const st = c.status || 'pending';
    if (wOnlyPending && st !== 'pending') return false;
    if (wAiFilter !== 'all' && ((c.ai || {}).label || '') !== wAiFilter) return false;
    if (kw && !((String(c.name || '')).toLowerCase().includes(kw) || (String(c.content || '')).toLowerCase().includes(kw))) return false;
    return true;
  });
}

function renderWork(animateNew){
  const works = state.works || [];
  $('stWorks').textContent = works.length;
  $('workEmpty').style.display = works.length ? 'none' : '';
  $('workList').innerHTML = works.map(w => {
    const act = w.wid === state.work_wid;
    return `<button type="button" class="work${act ? ' active' : ''}" data-wid="${esc(w.wid)}" title="${esc(w.title)}">
      <div class="wt">${esc(w.title)}</div>
      <div class="wd"><span><i class="dotl"></i>${act ? '当前作品' : '点击查看评论'}</span>${w.date ? `<span>${esc(w.date)}</span>` : ''}</div>
    </button>`;
  }).join('');

  const busy = !!state.busy;
  const isW = ['wcomments', 'wdelete', 'wblock'].includes(state.busy);
  $('btnSyncWorks').disabled = busy;
  $('btnSyncWorks').textContent = state.busy === 'works' ? '正在同步作品…' : (works.length ? '重新同步我的作品' : '① 同步我的作品');
  $('btnReloadWork').hidden = !works.length;
  $('btnReloadWork').disabled = busy;
  const wmsg = state.message || '';
  const showWMsg = (isW || state.busy === 'works') && wmsg;
  $('wMsg').textContent = showWMsg ? wmsg : (works.length ? (state.work_wid ? `当前作品：${(state.work_title || '').slice(0, 44)}` : '点上方作品卡片即可加载该作品的评论') : '还没有作品列表。点「① 同步我的作品」从创作者中心读取。');
  $('wMsg').className = 'work-hint' + (showWMsg && /出错|失败|超时|未找到/.test(wmsg) ? ' warn' : '');

  const list = currentWList();
  const visKeys = new Set(list.filter(c => !['blocked', 'deleted'].includes(c.status || 'pending')).map(c => c.key));
  for (const k of [...selectedW]) if (!visKeys.has(k)) selectedW.delete(k);

  const tbody = $('wTbody');
  const sc = tbody.scrollTop;
  const anim = new Set();
  if (animateNew === true) for (const c of list) if (!prevWKeys.has(c.key)) anim.add(c.key);
  if (!list.length){
    tbody.innerHTML = '';
    $('wEmpty').style.display = '';
    $('wEmptyTxt').textContent = (state.work_comments || []).length
      ? '当前筛选条件下没有匹配的评论。'
      : (works.length ? '这个作品还没有加载到评论。点作品卡片重新加载。' : '先在「我的作品」里选择要处理的作品，即可加载该作品下的评论。');
  } else {
    $('wEmpty').style.display = 'none';
    tbody.innerHTML = list.map(c => rowHTML(c, anim.has(c.key), selectedW)).join('');
  }
  tbody.scrollTop = sc;
  prevWKeys = new Set((state.work_comments || []).map(c => c.key));

  const wc = state.work_comments || [];
  const doneCnt = wc.filter(c => ['blocked', 'deleted'].includes(c.status)).length;
  $('wCntAll').textContent = wc.length;
  $('wCntShown').textContent = list.length;
  $('wCntPicked').textContent = selectedW.size;
  $('stWAll').textContent = wc.length;
  $('stWPicked').textContent = selectedW.size;
  $('stWDone').textContent = doneCnt;
  const selectable = list.filter(c => !['blocked', 'deleted'].includes(c.status || 'pending'));
  $('wCheckAll').checked = selectable.length > 0 && selectable.every(c => selectedW.has(c.key));
  $('btnDelete').disabled = busy || selectedW.size === 0;
  $('btnBlockW').disabled = busy || selectedW.size === 0;
  $('btnDeleteTxt').textContent = state.busy === 'wdelete' ? `删除中…（${selectedW.size}）` : `删除所选（${selectedW.size}）`;
  $('btnBlockWTxt').textContent = state.busy === 'wblock' ? `拉黑中…（${selectedW.size}）` : `拉黑所选（${selectedW.size}）`;
  $('wAiMalCnt').textContent = wc.filter(c => (c.ai || {}).label === 'malicious').length;
  $('wAiBenCnt').textContent = wc.filter(c => (c.ai || {}).label === 'benign').length;
  $('btnAiWork').disabled = busy || !wc.length;
  $('tabCntReply').textContent = (state.comments || []).length;
  $('tabCntWork').textContent = wc.length;
}

function setTab(t){
  tab = t;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  $('viewReply').hidden = t !== 'reply';
  $('viewWork').hidden = t !== 'work';
  render();
}
$('tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (b) setTab(b.dataset.tab);
});

$('workList').addEventListener('click', async e => {
  const b = e.target.closest('.work');
  if (!b || state.busy) return;
  const wid = b.dataset.wid;
  selectedW.clear();
  wq = ''; $('wSearch').value = '';
  toast('正在打开作品并加载评论…');
  const r = await post('/api/work/comments', {wid});
  pollSoon(150);
});
$('btnSyncWorks').onclick = async () => {
  toast('正在同步我的作品（抖音主页 + 创作者中心）…');
  const r = await post('/api/works/sync');
  pollSoon(150);
};
$('btnReloadWork').onclick = async () => {
  if (!state.work_wid) return;
  selectedW.clear();
  toast('正在重新加载本作品的评论…');
  await post('/api/work/comments', {wid: state.work_wid});
  pollSoon(150);
};
$('wTbody').addEventListener('change', e => {
  if (!e.target.classList.contains('pick')) return;
  const row = e.target.closest('.row');
  const key = row && row.dataset.key;
  if (!key) return;
  if (e.target.checked) selectedW.add(key); else selectedW.delete(key);
  row.classList.toggle('picked', e.target.checked);
  $('stWPicked').textContent = selectedW.size;
  $('wCntPicked').textContent = selectedW.size;
  $('btnDelete').disabled = !!state.busy || selectedW.size === 0;
  $('btnBlockW').disabled = !!state.busy || selectedW.size === 0;
  $('btnDeleteTxt').textContent = `删除所选（${selectedW.size}）`;
  $('btnBlockWTxt').textContent = `拉黑所选（${selectedW.size}）`;
  const selectable = currentWList().filter(c => !['blocked', 'deleted'].includes(c.status || 'pending'));
  $('wCheckAll').checked = selectable.length > 0 && selectable.every(c => selectedW.has(c.key));
  renderTask();
});
$('wCheckAll').addEventListener('change', e => {
  const list = currentWList().filter(c => !['blocked', 'deleted'].includes(c.status || 'pending'));
  list.forEach(c => e.target.checked ? selectedW.add(c.key) : selectedW.delete(c.key));
  renderWork();
  renderTask();
});
$('wSearch').addEventListener('input', e => { wq = e.target.value; renderWork(); });
$('wOnlyPending').addEventListener('change', e => { wOnlyPending = e.target.checked; renderWork(); });
$('aiSeg').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  aiFilter = b.dataset.v;
  [...$('aiSeg').querySelectorAll('button[data-v]')].forEach(x => x.classList.toggle('on', x === b));
  render();
});
$('wAiSeg').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  wAiFilter = b.dataset.v;
  [...$('wAiSeg').querySelectorAll('button[data-v]')].forEach(x => x.classList.toggle('on', x === b));
  renderWork();
});
$('btnAiWork').onclick = async () => {
  if (state.busy) return;
  toast('正在用 AI 重新识别本作品评论…');
  const r = await post('/api/work/ai', {redo: true});
  const j = (r && r.data) || {};
  if (r && r.ok && j.ok) toast(`AI 识别完成：恶意 <b>${j.malicious}</b> · 良性 <b>${j.benign}</b>`);
  pollSoon(50);
};
$('btnAiReply').onclick = async () => {
  if (state.busy) return;
  toast('正在用 AI 重新识别回复评论…');
  const r = await post('/api/ai/reply', {redo: true});
  const j = (r && r.data) || {};
  if (r && r.ok && j.ok) toast(`AI 识别完成：恶意 <b>${j.malicious}</b> · 良性 <b>${j.benign}</b>`);
  pollSoon(50);
};

$('btnDelete').onclick = () => {
  const targets = (state.work_comments || []).filter(c => selectedW.has(c.key));
  if (!targets.length) return;
  openDialog({
    title: `确认删除 ${targets.length} 条评论？`,
    desc: '删除后这些评论会从你的作品下移除，评论者不会收到通知，但删除不可恢复；只删评论，不拉黑账号。',
    names: targets.map(t => `${t.name}：${(t.content || '').slice(0, 14)}`),
    okText: `确认删除（${targets.length}）`,
    violet: true,
    onOk: async () => {
      toast(`开始删除 <b>${targets.length}</b> 条评论…`);
      await post('/api/work/delete', {keys: targets.map(t => t.key)});
      pollSoon(150);
    }
  });
};
$('btnBlockW').onclick = () => {
  const targets = (state.work_comments || []).filter(c => selectedW.has(c.key));
  if (!targets.length) return;
  openDialog({
    title: `确认拉黑 ${targets.length} 个账号？`,
    desc: '会在该作品的视频评论区按昵称匹配评论者账号，再逐个进入主页拉黑；拉黑后对方无法搜索到你，也不能给你发私信。',
    names: targets.map(t => t.name),
    okText: `确认拉黑（${targets.length}）`,
    onOk: async () => {
      toast(`开始拉黑 <b>${targets.length}</b> 个账号…`);
      await post('/api/work/block', {keys: targets.map(t => t.key)});
      pollSoon(150);
    }
  });
};

/* ============================ 提示 ============================ */
let toastTimer;
function toast(html, ms){
  const el = $('toast');
  el.innerHTML = html;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2600);
}

/* ============================ 交互 ============================ */
$('tbody').addEventListener('change', e => {
  if (!e.target.classList.contains('pick')) return;
  const row = e.target.closest('.row');
  const key = row && row.dataset.key;
  if (!key) return;
  if (e.target.checked) selected.add(key); else selected.delete(key);
  row.classList.toggle('picked', e.target.checked);
  $('stPicked').textContent = selected.size;
  $('cntPicked').textContent = selected.size;
  $('btnBlock').disabled = !!state.busy || selected.size === 0;
  $('btnBlockTxt').textContent = `拉黑所选（${selected.size}）`;
  const selectable = currentList().filter(c => (c.status || 'pending') !== 'blocked');
  $('checkAll').checked = selectable.length > 0 && selectable.every(c => selected.has(c.key));
  renderTask();
});

$('checkAll').addEventListener('change', e => {
  const list = currentList().filter(c => (c.status || 'pending') !== 'blocked');
  list.forEach(c => e.target.checked ? selected.add(c.key) : selected.delete(c.key));
  render();
});

$('search').addEventListener('input', e => { q = e.target.value; render(); });
$('onlyPending').addEventListener('change', e => { onlyPending = e.target.checked; render(); });

$('minus').onclick = () => { const el = $('minutes'); el.value = Math.max(0, (parseInt(el.value,10)||0) - 10); syncMinutesHint(); };
$('plus').onclick = () => { const el = $('minutes'); el.value = Math.max(0, (parseInt(el.value,10)||0) + 10); syncMinutesHint(); };
$('minutes').addEventListener('input', syncMinutesHint);
$('minutes').addEventListener('change', async () => {
  const m = getWinMinutes();
  $('minutes').value = m;
  if (state.busy === 'fetch') return;
  await post('/api/auto', {window_minutes: m});
  pollSoon(60);
});
function syncMinutesHint(){ if (state.busy === 'fetch') return; $('scanScope').textContent = scopeText(); renderTask(); updateAutoCountdown(); }

/* ============================ 右侧日志操作 ============================ */
$('btnCopyLog').onclick = async () => {
  const text = visibleLogs().join('\n');
  if (!text){ toast('当前没有可复制的日志'); return; }
  try {
    await navigator.clipboard.writeText(text);
    toast(`已复制 <b>${visibleLogs().length}</b> 条运行日志`);
  } catch (err) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('已复制运行日志'); } catch(e2){ toast('复制失败，请手动选择日志'); }
    document.body.removeChild(ta);
  }
};
$('btnClearLog').onclick = () => {
  logsClearedAt = (state.logs || []).length;
  logsSig = ''; prevLogCount = 0;
  renderLogs();
  toast('已清空当前运行日志显示，新日志会继续出现');
};

/* ============================ 确认弹窗 ============================ */
let dlgHandler = null;
function openDialog({title, desc, names, okText, onOk, violet}){
  $('dlgTitle').textContent = title;
  $('dlgDesc').textContent = desc || '';
  const arr = names || [];
  $('dlgNames').innerHTML = arr.slice(0, 8).map(n => `<span>${esc(n)}</span>`).join('') + (arr.length > 8 ? `<span>+${arr.length - 8}</span>` : '');
  $('dlgOk').textContent = okText || '确认';
  $('dlgOk').className = 'btn ' + (violet ? 'violet solid' : 'danger solid');
  $('dlgIcon').classList.toggle('violet', !!violet);
  dlgHandler = onOk || null;
  $('mask').classList.add('show');
}
function closeDialog(){ $('mask').classList.remove('show'); dlgHandler = null; }
$('dlgCancel').onclick = closeDialog;
$('mask').addEventListener('click', e => { if (e.target === $('mask')) closeDialog(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape'){ closeDialog(); closeCalib(); closeDonate(); } });
$('dlgOk').onclick = () => { const h = dlgHandler; closeDialog(); if (h) h(); };

/* ---------- 捐助支持弹窗 ---------- */
function openDonate(){ $('donateMask').classList.add('show'); }
function closeDonate(){ $('donateMask').classList.remove('show'); }
$('btnDonate').onclick = openDonate;
$('donateClose').onclick = closeDonate;
$('donateMask').addEventListener('click', e => { if (e.target === $('donateMask')) closeDonate(); });

/* ---------- 人工校准弹窗交互 ---------- */
$('tbody').addEventListener('click', e => {
  const b = e.target.closest('.calib-btn');
  if (!b) return;
  const row = b.closest('.row'); if (!row) return;
  const c = (state.comments || []).find(x => x.key === row.dataset.key);
  if (c) openCalib(c, 'reply');
});
$('wTbody').addEventListener('click', e => {
  const b = e.target.closest('.calib-btn');
  if (!b) return;
  const row = b.closest('.row'); if (!row) return;
  const c = (state.work_comments || []).find(x => x.key === row.dataset.key);
  if (c) openCalib(c, 'work');
});
$('calibKind').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]');
  if (b) setCalibKind(b.dataset.v);
});
$('calibSuggest').addEventListener('click', e => {
  const b = e.target.closest('.sug-chip');
  if (!b) return;
  $('calibWord').value = b.dataset.sug || '';
  $('calibWord').focus();
});
$('calibCancel').onclick = closeCalib;
$('calibMask').addEventListener('click', e => { if (e.target === $('calibMask')) closeCalib(); });
$('calibWord').addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); $('calibSave').click(); } });
$('calibSave').onclick = async () => {
  const word = $('calibWord').value.trim();
  if (!word){ toast('请输入要加入词典的关键词'); $('calibWord').focus(); return; }
  const kind = calibCtx.kind || 'malicious';
  const kindTxt = kind === 'malicious' ? '恶意' : '良性';
  const r = await post('/api/ai/calibrate', {op:'add', kind, word});
  const j = (r && r.data) || {};
  if (!(r && r.ok && j.ok)) return;
  if (j.custom_dict) state.custom_dict = j.custom_dict;
  if (j.added === false){
    toast(`「${esc(word)}」已在${kindTxt}词典中`);
    renderCalibDict();
    return;
  }
  closeCalib();
  toast(`已加入${kindTxt}词典：<b>${esc(word)}</b>，已重新识别（回复评论 恶意 ${j.reply_malicious} · 良性 ${j.reply_benign}）`, 3600);
  pollSoon(60);
};
$('calibDictChips').addEventListener('click', async e => {
  const b = e.target.closest('button[data-rm-word]');
  if (!b) return;
  const kind = b.dataset.rmKind, word = b.dataset.rmWord;
  const kindTxt = kind === 'malicious' ? '恶意' : '良性';
  const r = await post('/api/ai/calibrate', {op:'remove', kind, word});
  const j = (r && r.data) || {};
  if (!(r && r.ok && j.ok)) return;
  if (j.custom_dict) state.custom_dict = j.custom_dict;
  renderCalibDict();
  toast(`已移除${kindTxt}词典：<b>${esc(word)}</b>，已重新识别`, 3000);
  pollSoon(60);
});

/* ============================ API（Edge 扩展消息） ============================ */
const EXT_ACTIONS = {
  '/api/login': 'openLogin',
  '/api/fetch': 'startFetch',
  '/api/pause': 'pauseFetch',
  '/api/resume': 'resumeFetch',
  '/api/stop': 'stopFetch',
  '/api/clear': 'clearComments',
  '/api/block': 'startBlock',
  '/api/works/sync': 'syncWorks',
  '/api/work/comments': 'startLoadWork',
  '/api/work/delete': 'startDeleteWork',
  '/api/work/block': 'startBlockWork',
  '/api/work/ai': 'aiWork',
  '/api/ai/reply': 'aiReply',
  '/api/ai/calibrate': 'calibrate',
  '/api/auto': 'setAuto',
  '/api/auto/run': 'runAuto'
};
async function post(url, body){
  try{
    const payload = body || {};
    let type = EXT_ACTIONS[url];
    let msg = Object.assign({}, payload, {type});
    if (url === '/api/auto' && Object.keys(payload).length === 1 && 'window_minutes' in payload){
      msg = {type: 'setAuto', window_minutes: payload.window_minutes};
    }
    if (!type) return {ok: false, data: {error: '未知操作'}};
    const j = await chrome.runtime.sendMessage(msg);
    const ok = !!(j && j.ok !== false);
    if (!ok) toast(esc((j && (j.error || j.msg)) || '操作失败'));
    return {ok, data: j};
  }catch(e){
    toast('操作失败：' + esc(String(e)));
    return {ok: false};
  }
}

$('btnLogin').onclick = async () => {
  toast('正在打开抖音……首次使用请在弹出的浏览器窗口里用抖音 App 扫码');
  await post('/api/login');
};
$('btnFetch').onclick = async () => {
  let m = parseInt($('minutes').value, 10);
  if (isNaN(m) || m < 0) m = 0;
  $('minutes').value = m;
  fetchStart = Date.now();
  const r = await post('/api/fetch', {minutes: m});
  if (!r.ok) fetchStart = 0;
  pollSoon(150);
};
$('btnPause').onclick = async () => {
  const toPause = !state.paused;
  await post(toPause ? '/api/pause' : '/api/resume');
  toast(toPause ? `已暂停，保留已拉取的 <b>${state.comments.length}</b> 条` : '继续拉取…');
  pollSoon(120);
};
$('btnStop').onclick = async () => {
  await post('/api/stop');
  pollSoon(150);
};
$('btnClear').onclick = () => {
  openDialog({
    title: '清空本地列表？',
    desc: '只会清空本工具里已采集的评论列表，不会影响抖音上的任何数据。已拉黑的记录也会从列表里移除。',
    names: [],
    okText: '确认清空',
    onOk: async () => { await post('/api/clear'); toast('已清空本地列表'); pollSoon(100); }
  });
};
$('btnBlock').onclick = () => {
  const targets = state.comments.filter(c => selected.has(c.key));
  if (!targets.length) return;
  openDialog({
    title: `确认拉黑 ${targets.length} 个账号？`,
    desc: '拉黑后对方将无法搜索到你，也不能给你发私信。',
    names: targets.map(t => t.name),
    okText: `确认拉黑（${targets.length}）`,
    onOk: async () => {
      toast(`开始拉黑 <b>${targets.length}</b> 个账号…`);
      await post('/api/block', {keys: targets.map(t => t.key)});
      pollSoon(150);
    }
  });
};

/* ============================ 轮询 ============================ */
let pollTimer = null;
function pollSoon(ms){
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, ms || 60);
}

async function poll(){
  clearTimeout(pollTimer);
  let next = 1100;
  try{
    const resp = await chrome.runtime.sendMessage({type:'getState'});
    if (!resp || !resp.ok) throw new Error('无法读取扩展状态');
    const j = resp.state || {};
    state = Object.assign({login:'unknown', busy:'', message:'', comments:[], logs:[], window_minutes:30, paused:false, works:[], work_wid:'', work_title:'', work_comments:[], auto:{enabled:false, interval_minutes:30, action:'block_malicious', next_run_ts:0, last_run_ts:0, last_result:''}, custom_dict:{malicious:[],benign:[]}}, j);
    next = state.busy ? 650 : 1100;

    // 状态跃迁提示（只在任务结束回到空闲时提示，自动巡检中 拉取→拉黑 不弹中间提示）
    const msg = state.message || '';
    const ended = prevBusy && state.busy !== prevBusy;
    if (ended && state.busy === '' && ['fetch', 'block', 'works', 'wcomments', 'wdelete', 'wblock'].includes(prevBusy)){
      toast(esc(msg || '已完成'), 3400);
    }
    if (ended && prevBusy === 'login' && state.login === 'logged_in'){
      toast('登录成功，登录态已保存');
    }
    if (prevBusy !== 'fetch' && state.busy === 'fetch'){
      fetchStart = Date.now();
    }
    if (state.busy === '' && /^(出错|未找到|尚未登录)/.test(msg) && msg !== prevMsg){
      toast(esc(msg), 3600);
    }
    prevMsg = msg;
    prevBusy = state.busy;
    render();
  }catch(e){ /* 服务未启动时静默重试 */ }
  pollTimer = setTimeout(poll, next);
}
let prevMsg = '';

/* 计时器：拉取中每 250ms 刷新一次用时（列表内嵌进度 + 右侧任务卡） */
setInterval(() => {
  if (state.busy === 'fetch' && fetchStart){
    const t = fmtTime(Date.now() - fetchStart);
    $('scanTime').textContent = t;
    $('taskTime').textContent = t;
  }
  updateAutoCountdown();
}, 250);

poll();

/* 扩展初始化：登录态巡检 */
chrome.runtime.sendMessage({type:'checkLogin'}).catch(()=>{});
setInterval(() => {
  if (state.login !== 'logged_in') chrome.runtime.sendMessage({type:'checkLogin'}).catch(()=>{});
}, 2500);
