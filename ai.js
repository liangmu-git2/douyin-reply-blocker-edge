/* 本地离线 AI 评论识别：规则 + 人工校准词典（与本地版算法保持一致） */
(function (global) {
  const AI_RULES = [
    [/(傻[逼屌叉缺]|傻[比bB](?![a-zA-Z])|大傻子|傻子|真傻)/g, 80, '辱骂'],
    [/(煞[笔比]|沙[比币雕])/g, 80, '辱骂'],
    [/(脑[残瘫]|脑壳有包)/g, 80, '辱骂'],
    [/(智障|弱智|低能儿)/g, 80, '辱骂'],
    [/(蠢[货猪驴东西]|蠢死|蠢蛋|真蠢)/g, 75, '辱骂'],
    [/(废物|窝囊废|饭桶)/g, 70, '辱骂'],
    [/(贱[人货]|小贱人)/g, 80, '辱骂'],
    [/(婊子|荡妇|骚货)/g, 90, '辱骂'],
    [/(人渣|败类|畜生|禽兽不如)/g, 80, '辱骂'],
    [/(杂种|狗杂种|狗东西|狗腿子|狗屁)/g, 75, '辱骂'],
    [/(混蛋|王八蛋|王八羔子)/g, 70, '辱骂'],
    [/(神经病|有病吧|脑子有病|脑子进水|脑子瓦特)/g, 70, '辱骂'],
    [/(不要脸|没教养|没爹妈教|有人生没人养|缺德)/g, 65, '辱骂'],
    [/(舔狗|水军|杠精|键盘侠|喷子|阴阳人)/g, 55, '攻击'],
    [/(丑八怪|长得丑|丑死了|死胖子|肥猪|土鳖|乡巴佬|穷鬼|屌丝|土狗|下头男|下头女|普信男|普信女)/g, 60, '攻击'],
    [/(滚蛋|滚开|滚吧|滚粗|滚出去|给我滚|死开)/g, 60, '辱骂'],
    [/(闭嘴|少放屁|放屁)/g, 50, '辱骂'],
    [/恶心(?:人|玩意|死了|透顶)?|恶臭|下头/g, 40, '攻击'],
    [/(装逼|装B|装b(?![a-zA-Z])|装什么|别装了|你装啥)/g, 45, '攻击'],
    [/(睁眼说瞎话|胡说八道|一派胡言|满嘴跑火车)/g, 40, '攻击'],
    [/他妈的|他妈(?![a-zA-Z])/g, 65, '脏话'],
    [/(?<![我他])妈的/g, 60, '脏话'],
    [/(尼玛|你妈[的逼死]|你妈逼)/g, 70, '脏话'],
    [/[草艹]泥马/g, 80, '脏话'],
    [/(?<![a-zA-Z])(?:cnm|nmsl|wcnm|nmb)(?![a-zA-Z])/g, 80, '脏话'],
    [/(?<![a-zA-Z])sb(?![a-zA-Z])/g, 65, '脏话'],
    [/(?<![a-zA-Z])tmd(?![a-zA-Z])/g, 50, '脏话'],
    [/(去死|死全家|死一户口本|全家死光|不得好死|断子绝孙)/g, 100, '威胁'],
    [/(弄死你|砍死你|杀了你|捅死你|打死你|人肉你|开盒你|曝光你|举报你|投诉你)/g, 70, '威胁'],
    [/(呵呵|笑死|就这|你行你上|笑嘻了|绷不住)/g, 12, '嘲讽'],
    [/护主/g, 60, '嘲讽'],
    [/维护主子/g, 60, '嘲讽'],
    [/嘴硬/g, 30, '嘲讽'],
    [/还.{0,2}嘴硬|嘴真硬/g, 35, '嘲讽'],
    [/主子|洗地|孝子|奴才/g, 35, '嘲讽'],
    [/走狗|鹰犬|狗腿/g, 60, '辱骂'],
    [/继续叫|叫唤|狂吠|犬吠|叫吧/g, 30, '嘲讽'],
    [/急成|急了|急眼|破防|跳脚|气急败坏|气死你/g, 30, '嘲讽'],
    [/气的.{0,6}(?:吧|了)/g, 25, '嘲讽'],
    [/牙碎/g, 25, '嘲讽'],
    [/做梦吧|不如做梦|做梦去/g, 25, '嘲讽'],
    [/你配吗|也配|配吗/g, 40, '嘲讽'],
    [/小丑|跳梁小丑/g, 30, '嘲讽'],
    [/带节奏|蹭流量|蹭热度|黑子|阴阳怪气|闻着味/g, 35, '攻击'],
    [/不是蠢就是坏|非蠢即坏/g, 55, '辱骂'],
    [/吃饱了撑|闲得慌|闲的没事/g, 30, '嘲讽'],
    [/加(?:我)?(?:微信|vx|VX|v信|V信)|加[vV](?![a-zA-Z])|私信(?:我)?领|互关|互粉|回关|刷单|兼职日结|日结兼职|代刷|低价代充|免费领取|点我头像|主页(?:有|领|看)|扫码领|引流/g, 60, '引流']
  ];

  const AI_THREAT = ['去死', '死全家', '死一户口本', '全家死光', '不得好死', '断子绝孙',
    '弄死你', '砍死你', '杀了你', '捅死你', '打死你', '人肉你', '开盒你'];
  const AI_POSITIVE = ['谢谢', '感谢', '支持', '厉害', '学到了', '受教', '点赞', '优秀', '喜欢', '认同',
    '有道理', '干货', '收藏', '加油', '佩服', '讲得好', '说得对', '受益匪浅', '同感',
    '共鸣', '真实', '好看', '正能量', '值得学习', '好棒', '牛啊', '太牛了'];
  const AI_CRITIC = ['不认同', '不赞同', '不同意', '不敢苟同', '反对', '不看好', '不靠谱', '说错了',
    '不好用', '不好看', '偏贵', '太贵', '太假', '不真实', '标题党', '哗众取宠', '有问题', '吐槽'];
  const TARGET_RE = /你|你们|作者|博主|[uU][pP]主?|主播|楼主|小编|这人|这种人|这货|那货|他(?!妈)|她/;
  const PERSON_WORDS = /你|你们|作者|博主|[uU][pP]|主播|楼主|小编|这人|这种人|这货|那货|他|她/;

  function classifyText(text, custom) {
    custom = custom || {};
    let t = String(text || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/\[[^\[\]]{1,10}\]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) {
      return { label: 'benign', labelText: '良性评论', score: 5, conf: 95, reason: '无文本内容', source: 'local' };
    }
    const cmal = (custom.malicious || []).filter(Boolean);
    const cben = (custom.benign || []).filter(Boolean);
    const tl = t.toLowerCase();
    const customMal = cmal.filter(w => tl.includes(String(w).toLowerCase()));
    const customBen = cben.filter(w => tl.includes(String(w).toLowerCase()));

    let score = 0;
    const cats = [];
    const terms = [];
    let threat = false;
    for (const [rx, w, cat] of AI_RULES) {
      rx.lastIndex = 0;
      const ms = [...t.matchAll(rx)];
      if (!ms.length) continue;
      const uniq = [];
      for (const m of ms) {
        const g = String(m[0] || '').trim();
        if (g && !uniq.includes(g)) uniq.push(g);
      }
      if (!uniq.length) continue;
      score += w + Math.min(15, 5 * (uniq.length - 1));
      if (!cats.includes(cat)) cats.push(cat);
      for (const g of uniq) if (!terms.includes(g)) terms.push(g);
      if (cat === '威胁' || AI_THREAT.some(x => t.includes(x))) threat = true;
    }

    if (customMal.length) {
      score += 60 + Math.min(30, 10 * (customMal.length - 1));
      if (!cats.includes('人工校准')) cats.push('人工校准');
      for (const w of customMal) if (!terms.includes(w)) terms.push(w);
    }

    if (t.includes('垃圾')) {
      const r = /垃圾(?:玩意|东西|人)?/g;
      for (const m of t.matchAll(r)) {
        const seg = t.slice(Math.max(0, m.index - 8), Math.min(t.length, m.index + m[0].length + 8));
        if (PERSON_WORDS.test(seg)) {
          score += 65;
          if (!cats.includes('辱骂')) cats.push('辱骂');
        } else {
          score += 25;
          if (!cats.includes('贬损')) cats.push('贬损');
        }
        if (!terms.includes(m[0])) terms.push(m[0]);
      }
    }

    if (score > 0 && TARGET_RE.test(t)) score += 10;

    if (customBen.length && !threat && !customMal.length) score -= 65;

    const posHits = [];
    let tPos = t;
    for (const w of AI_POSITIVE) {
      for (const neg of ['不', '没', '别', '未']) tPos = tPos.replaceAll(neg + w, '');
    }
    if (!/[?？吗]/.test(t)) {
      for (const w of AI_POSITIVE) if (tPos.includes(w) && !posHits.includes(w)) posHits.push(w);
    }
    if (posHits.length) score -= Math.min(45, 15 * posHits.length);

    const critic = AI_CRITIC.some(w => t.includes(w));
    score = Math.max(0, Math.min(100, Math.round(score)));
    if (threat) score = Math.max(score, 96);

    if (score >= 50) {
      const conf = Math.max(60, Math.min(98, Math.round(55 + (score - 50) * 0.9)));
      let reason;
      if (customMal.length) reason = `人工校准恶意词：${customMal.slice(0, 3).join('、')}`;
      else if (terms.length) reason = `命中${cats.slice(0, 2).join('/')}：${terms.slice(0, 4).join('、')}`;
      else reason = '存在明显攻击/威胁倾向';
      if (cats[0] === '引流' && !customMal.length) reason = `广告引流话术：${terms.slice(0, 3).join('、')}`;
      return { label: 'malicious', labelText: '恶意评论', score, conf, reason, source: 'local' };
    }

    const conf = Math.max(60, Math.min(98, 100 - score));
    let reason;
    if (customBen.length && !customMal.length && !threat) reason = `人工校准良性词：${customBen.slice(0, 3).join('、')}`;
    else if (posHits.length && !critic) reason = `正向/友善表达（${posHits.slice(0, 3).join('、')}）`;
    else if (critic || score >= 20) reason = '理性批评或不同意见，未构成人身攻击';
    else if (/[?？]/.test(t)) reason = '提问或正常讨论';
    else reason = '未发现辱骂、攻击或引流特征';
    return { label: 'benign', labelText: '良性评论', score, conf, reason, source: 'local' };
  }

  function refreshList(list, custom, redo) {
    let n = 0;
    for (const item of list || []) {
      if (redo || !item.ai || !item.ai.label) {
        item.ai = classifyText(item.content || '', custom);
        n++;
      }
    }
    return n;
  }

  global.DrbAI = { classifyText, refreshList };
})(typeof globalThis !== 'undefined' ? globalThis : self);