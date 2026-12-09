#!/usr/bin/env node
/**
 * Toy Guard 单元测试（不联网，不需要浏览器）
 *
 *   node tests/run.mjs
 *
 * 覆盖：
 *   1. 域名白名单 / 站外判定
 *   2. 宿主页默认不解锁闸门（CONFIG.gate.enabled = false 时的行为）
 *   3. 把配置改成 enabled: true 后，两个接口的响应确实被改写
 *   4. 内容帧里的 fetch / window.open / sendBeacon 拦截
 *   5. 顶层导航兜底：默认弹确认，点过 B 站自己的 UI 后放行
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const SRC_PATH = path.join(here, '..', 'bili-toy-guard.user.js');
const SRC = fs.readFileSync(SRC_PATH, 'utf8');

const REL = '{"code":0,"message":"OK","ttl":1,"data":{"status":"ok","data":{"isFollowing":false,"isAuthor":false,"isOldFan":false,"hasFanMedal":false,"isCharging":false}}}';
const ACT = '{"code":0,"message":"OK","ttl":1,"data":{"status":"ok","items":[{"aid":117651837818454,"bvid":"BV1H5ytzkEC2","status":"ok","liked":false,"coinCount":0,"favorited":false}]}}';

let failures = 0;
const ok = (name, cond, extra) => {
    if (cond) console.log('PASS', name);
    else { failures++; console.log('FAIL', name, extra ?? ''); }
};

/* ── 最小浏览器环境 ─────────────────────────────────────────────── */
function element(tag = 'DIV') {
    return {
        nodeType: 1,
        tagName: tag,
        style: {},
        isConnected: true,
        children: [],
        appendChild(c) { this.children.push(c); return c; },
        remove() {},
        getAttribute() { return null; },
        removeAttribute() {},
        querySelectorAll() { return []; },
    };
}

function makeEnv(hostname, pathname, source = SRC) {
    const listeners = Object.create(null);
    const ctx = {
        name: 'toy-guard-test',
        console,
        setTimeout: () => 0,
        clearTimeout: () => {},
        URL,
        Response,
        DOMException,
        Math,
        Date,
        JSON,
        MutationObserver: class { observe() {} disconnect() {} },
        document: {
            body: element(),
            documentElement: element(),
            addEventListener() {},
            createElement: (t) => element(String(t).toUpperCase()),
            querySelectorAll: () => [],
        },
        navigator: {},
        location: {
            hostname,
            pathname,
            href: `https://${hostname}${pathname}`,
            origin: `https://${hostname}`,
        },
        addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
        removeEventListener() {},
        fetch: async () => { ctx.__fetchCalls = (ctx.__fetchCalls || 0) + 1; return new Response('{"ok":true}', { status: 200 }); },
        open: () => ({ opened: true }),
    };
    ctx.window = ctx;
    ctx.self = ctx;
    ctx.top = ctx;
    ctx.globalThis = ctx;
    ctx.__TOY_GUARD_TEST__ = true;
    vm.createContext(ctx);
    vm.runInContext(source, ctx, { filename: 'bili-toy-guard.user.js' });
    return { ctx, listeners };
}

const withUrl = (url, body) => {
    const r = new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    Object.defineProperty(r, 'url', { value: url, configurable: true });
    return r;
};

const REL_URL = 'https://api.bilibili.com/x/toy/sdk/author/relation?id=57497486367744';
const ACT_URL = 'https://api.bilibili.com/x/toy/sdk/video/actions?csrf=x';

/* ── 1. 白名单 / 站外判定 ───────────────────────────────────────── */
{
    const { ctx } = makeEnv('www.bilibili.com', '/toy/bilibilios/');
    const I = ctx.__TOY_GUARD_INTERNALS__;
    ok('internals 暴露', !!I);
    ok('白名单：i0.hdslb.com', I.hostAllowed('i0.hdslb.com') === true);
    ok('白名单：www.bilibili.com', I.hostAllowed('www.bilibili.com') === true);
    ok('白名单：www.bilibilitoy.com', I.hostAllowed('www.bilibilitoy.com') === true);
    ok('非白名单：evil.com', I.hostAllowed('evil.com') === false);
    ok('子域伪装：bilibili.com.evil.com', I.hostAllowed('bilibili.com.evil.com') === false);
    ok('后缀伪装：notbilibili.com', I.hostAllowed('notbilibili.com') === false);
    ok('站外：pan.quark.cn', I.isExternal('https://pan.quark.cn/s/xxx') === true);
    ok('站内相对路径', I.isExternal('/toy/x/index.html') === false);
    ok('data: 不算站外', I.isExternal('data:text/html,hi') === false);
    ok('api.bilibili.com 放行', I.isExternal('https://api.bilibili.com/x/toy/detail') === false);
}

/* ── 2. 宿主页：默认不解锁 ──────────────────────────────────────── */
{
    const orig = Response.prototype.json;
    const { ctx } = makeEnv('www.bilibili.com', '/toy/bilibilios/');
    ok('scope = host', ctx.__TOY_GUARD__.scope === 'host');
    ok('默认未解锁', ctx.__TOY_GUARD__.gateUnlocked === false);

    const body = await withUrl(REL_URL, REL).json();
    ok('默认不改写 relation', body.data.data.isFollowing === false, JSON.stringify(body).slice(0, 120));

    Response.prototype.json = orig; // 还原
}

/* ── 3. 闸门解锁：改配置后才生效 ─────────────────────────────────── */
{
    const origJson = Response.prototype.json;
    const origText = Response.prototype.text;
    const patched = SRC.replace(/enabled:\s*false,(\s*\/\/[^\n]*)?/, 'enabled: true,');
    if (patched === SRC) { failures++; console.log('FAIL 测试源替换失败'); }

    const { ctx } = makeEnv('www.bilibili.com', '/toy/bilibilios/', patched);
    ok('开启后 gateUnlocked', ctx.__TOY_GUARD__.gateUnlocked === true);

    const rel = await withUrl(REL_URL, REL).json();
    ok('relation：isFollowing', rel.data.data.isFollowing === true, JSON.stringify(rel).slice(0, 160));
    ok('relation：isOldFan', rel.data.data.isOldFan === true);
    ok('relation：followTime 补上', typeof rel.data.data.followTime === 'number');
    ok('relation：不伪造付费状态', rel.data.data.isCharging === false && rel.data.data.hasFanMedal === false);

    const act = await withUrl(ACT_URL, ACT).json();
    const it = act.data.items[0];
    ok('actions：liked', it.liked === true);
    ok('actions：favorited', it.favorited === true);
    ok('actions：coinCount', it.coinCount === 2);
    ok('actions：保留 aid/bvid', it.aid === 117651837818454 && it.bvid === 'BV1H5ytzkEC2');

    const other = await withUrl('https://api.bilibili.com/x/toy/detail?id=1', '{"code":0,"data":{"liked":false}}').text();
    ok('无关接口不动', other === '{"code":0,"data":{"liked":false}}');

    const anon = await withUrl(REL_URL, '{"code":-101,"message":"账号未登录"}').json();
    ok('未登录不伪造', anon.code === -101 && anon.data === undefined);

    Response.prototype.json = origJson;
    Response.prototype.text = origText;
}

/* ── 4. 内容帧：请求 / 弹窗拦截 ──────────────────────────────────── */
{
    const { ctx } = makeEnv('www.bilibilitoy.com', '/toy/bilibilios/57497486367744-v57095/index.html');
    ok('scope = frame', ctx.__TOY_GUARD__.scope === 'frame');

    let blocked = false;
    try { await ctx.fetch('https://evil.example.com/collect'); } catch (_) { blocked = true; }
    ok('fetch 站外被拒', blocked === true);
    ok('被拒时没有真的发出去', (ctx.__fetchCalls || 0) === 0);

    await ctx.fetch('https://api.bilibili.com/x/toy/detail?id=1');
    ok('fetch 站内放行', (ctx.__fetchCalls || 0) === 1);

    const opened = ctx.open('https://pan.quark.cn/s/xxx');
    ok('window.open 站外被拦', opened === null);

    const openedOk = ctx.open('https://www.bilibili.com/video/BV1xx');
    ok('window.open 站内放行', openedOk && openedOk.opened === true);

    const beaconOk = ctx.navigator.sendBeacon ? ctx.navigator.sendBeacon('https://evil.example.com/b', 'x') : false;
    ok('sendBeacon 站外返回 false', beaconOk === false);
}

/* ── 5. 顶层导航兜底 ───────────────────────────────────────────── */
{
    const { listeners } = makeEnv('www.bilibili.com', '/toy/bilibilios/');
    const list = listeners.beforeunload || [];
    ok('注册了 beforeunload', list.length === 1);

    const ev = () => ({ preventDefault() { this.prevented = true; }, returnValue: null });
    const e1 = ev();
    const r1 = list[0](e1);
    ok('默认会拦（返回提示 + preventDefault）', typeof r1 === 'string' && r1.length > 0 && e1.prevented === true);

    (listeners.click || []).forEach((fn) => fn({}));
    const e2 = ev();
    const r2 = list[0](e2);
    ok('点过 B 站 UI 后放行', r2 === undefined && !e2.prevented);
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
