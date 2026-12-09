// ==UserScript==
// @name         B站 Toy Guard
// @name:en      Bilibili Toy Guard
// @namespace    https://github.com/yandujun363/bili-toy-guard
// @version      1.0.0
// @description  给 B 站 Toy 加一层护栏：拦站外跳转、拦对外请求、给顶层导航兜底。闸门解锁默认关闭，只能在脚本配置区手动打开。
// @author       yandujun363
// @match        https://www.bilibili.com/toy/*
// @match        https://m.bilibili.com/toy/*
// @match        https://www.bilibilitoy.com/*
// @match        https://*.bilibilitoy.com/*
// @match        https://www.bebox.net/*
// @match        https://*.bebox.net/*
// @run-at       document-start
// @grant        none
// @sandbox      raw
// @license      WTFPL
// ==/UserScript==

/* ============================================================================
 * 声明
 * ----------------------------------------------------------------------------
 * 这个脚本针对的是「违规 Toy」：用官方三连/关注检测做闸门、门后把你送去站外
 * 网盘、内容与宣传不符的那一类。
 *
 * 它不是用来白嫖正常 Toy 的。
 *
 *   - 做得好的 Toy，值得你直接支持：三连、关注、投币，本来就是最便宜的鼓励。
 *   - 遇到违规 Toy，正确做法是举报：举报它挂靠的视频、动态、评论，让平台处理。
 *   - 「闸门解锁」默认关闭，且只能通过修改本文件里的 CONFIG 打开——这是刻意的。
 *
 * 本脚本不修改任何服务端数据，不代替你点赞、投币、收藏、关注。
 * 它只做两件事：挡住页面把你往站外带，和挡住页面往站外发东西。
 * ==========================================================================*/

(function () {
    'use strict';

    if (window.__TOY_GUARD__ && window.__TOY_GUARD__.version) return; // 幂等：重复注入直接退出

    const VERSION = '1.0.0';
    const LOG = '[ToyGuard]';

    /* ════════════════════════════════════════════════════════════════════
     * 配置区
     *
     * 想改行为，只改这里。脚本不提供 UI、快捷键或控制台开关——
     * 尤其是闸门解锁，它不该是「随手一开」的东西。
     * ════════════════════════════════════════════════════════════════════ */
    const CONFIG = {

        /* ── 闸门解锁 ───────────────────────────────────────────────────
         * 默认关闭。想用，把 enabled 改成 true，并接受这条规则：
         * 只对「已经确认是违规引流」的 Toy 开；正常的 Toy 请直接支持作者。
         * ─────────────────────────────────────────────────────────────── */
        gate: {
            enabled: false,   // ← 只有这里能开
            triple: true,     // liked + coinCount + favorited
            coinCount: 2,
            follow: true,     // isFollowing
            oldFan: true,     // isOldFan，并按 followDaysAgo 补一个关注时间
            followDaysAgo: 400,
            fanMedal: false,  // 粉丝牌（要花钱，默认不碰）
            charging: false,  // 包月充电（同上）
        },

        /* ── 外跳防护 ─────────────────────────────────────────────────── */
        navigation: {
            mode: 'block',            // 'block' | 'warn' | 'off'
            guardTopNavigation: true, // iframe 拦不住 top.location，只能靠 beforeunload 兜底
            allowSelfLeaveMs: 2000,   // 点 B 站自己的 UI（侧栏、详情栏）后这段时间内不弹确认
        },

        /* ── 对外请求拦截 ─────────────────────────────────────────────── */
        requests: {
            mode: 'block',            // 'block' | 'warn' | 'off'
            allowHosts: [],           // 额外放行的域名（后缀匹配），如 'example.com'
            watchDom: true,           // 顺带拦 img/script/link/iframe 等资源注入
        },

        ui: {
            toast: true,              // 拦截时在页面里弹一条提示
        },

        debug: false,
    };

    /* ── 内置白名单：B 站自家域名 ─────────────────────────────────────── */
    const BUILTIN_ALLOW = [
        'bilibili.com',
        'bilibili.tv',
        'hdslb.com',
        'bilivideo.com',
        'bilivideo.cn',
        'biliapi.net',
        'biliapi.com',
        'bilibilitoy.com',
        'bebox.net',
        'biliimg.com',
        'bstarstatic.com',
        'acgvideo.com',
        'biligame.com',
    ];

    const TAG_ATTR = {
        IMG: 'src',
        SCRIPT: 'src',
        LINK: 'href',
        IFRAME: 'src',
        FRAME: 'src',
        VIDEO: 'src',
        AUDIO: 'src',
        SOURCE: 'src',
        TRACK: 'src',
        EMBED: 'src',
        OBJECT: 'data',
    };

    /* ── 运行环境判定 ─────────────────────────────────────────────────── */
    const HOST = String(location.hostname || '').toLowerCase();
    const IS_TOY_PAGE = /(^|\.)bilibili\.com$/.test(HOST) && String(location.pathname || '').indexOf('/toy/') === 0;
    const IS_TOY_FRAME = /(^|\.)bilibilitoy\.com$/.test(HOST) || /(^|\.)bebox\.net$/.test(HOST);

    /* ════════════════════════════════════════════════════════════════════
     * 工具
     * ════════════════════════════════════════════════════════════════════ */

    function debug() {
        if (!CONFIG.debug) return;
        try { console.debug.apply(console, [LOG].concat([].slice.call(arguments))); } catch (_) {}
    }

    function extraAllow() {
        const list = Array.isArray(CONFIG.requests.allowHosts) ? CONFIG.requests.allowHosts : [];
        return list.map(function (s) { return String(s || '').toLowerCase().replace(/^\./, ''); }).filter(Boolean);
    }

    function hostAllowed(host) {
        if (!host) return true;
        const h = String(host).toLowerCase();
        const list = BUILTIN_ALLOW.concat(extraAllow());
        for (let i = 0; i < list.length; i++) {
            const s = list[i];
            if (h === s || h.slice(-(s.length + 1)) === '.' + s) return true;
        }
        return false;
    }

    function normalize(raw, base) {
        if (raw == null) return null;
        let s = raw;
        if (typeof s !== 'string') {
            if (typeof s.href === 'string') s = s.href;
            else if (typeof s.url === 'string') s = s.url;
            else return null;
        }
        s = String(s).trim();
        if (!s) return null;
        if (/^(data|blob|about|javascript|mailto|tel):/i.test(s)) return { protocol: 'self', host: '', href: s };
        try {
            const u = new URL(s, base || location.href);
            return { protocol: u.protocol, host: u.hostname.toLowerCase(), href: u.href };
        } catch (_) {
            return null;
        }
    }

    function isExternal(raw, base) {
        const u = normalize(raw, base);
        if (!u) return false;
        if (!u.host) return false;
        if (!/^(https?:|wss?:)$/.test(u.protocol)) return false;
        return !hostAllowed(u.host);
    }

    /* ── 提示条 ───────────────────────────────────────────────────────── */
    let toastHost = null;
    let toastCount = 0;

    function toast(text) {
        if (!CONFIG.ui.toast) return;
        if (toastCount >= 6) return;
        try {
            const root = document.body || document.documentElement;
            if (!root) return;
            if (!toastHost || !toastHost.isConnected) {
                toastHost = document.createElement('div');
                toastHost.id = '__toy_guard_toast__';
                toastHost.style.cssText =
                    'position:fixed;z-index:2147483647;left:0;right:0;bottom:24px;display:flex;' +
                    'flex-direction:column;align-items:center;gap:8px;pointer-events:none;';
                root.appendChild(toastHost);
            }
            const el = document.createElement('div');
            el.textContent = text;
            el.style.cssText =
                'max-width:min(560px,80vw);padding:10px 14px;border-radius:10px;' +
                'background:rgba(24,24,27,.94);color:#f4f4f5;font:13px/1.5 system-ui,' +
                '-apple-system,"Microsoft YaHei",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);' +
                'border:1px solid rgba(255,255,255,.12);';
            toastHost.appendChild(el);
            toastCount++;
            setTimeout(function () {
                try { el.remove(); } catch (_) {}
                toastCount = Math.max(0, toastCount - 1);
            }, 4000);
        } catch (_) {}
    }

    /* ── 判定 + 上报（同一地址只提示一次） ─────────────────────────────── */
    const REPORTED = Object.create(null);

    function decide(kind, raw, base) {
        if (!isExternal(raw, base)) return 'allow';
        const mode = kind === 'request' ? CONFIG.requests.mode : CONFIG.navigation.mode;
        if (mode === 'off') return 'allow';

        const u = normalize(raw, base);
        const url = u ? u.href : String(raw);
        const key = kind + '|' + url;
        if (!REPORTED[key]) {
            if (Object.keys(REPORTED).length > 300) {
                for (const k in REPORTED) delete REPORTED[k];
            }
            REPORTED[key] = 1;
            const label = kind === 'request' ? '对外请求' : '站外跳转';
            try { console.warn(LOG, '已拦截' + label + '：', url); } catch (_) {}
            toast('Toy Guard 已拦截' + label + '：' + shorten(url));
        }
        return mode === 'block' ? 'block' : 'warn';
    }

    function shorten(url) {
        const s = String(url);
        return s.length > 90 ? s.slice(0, 87) + '...' : s;
    }

    /* ════════════════════════════════════════════════════════════════════
     * 宿主页（www.bilibili.com/toy/*）
     * ════════════════════════════════════════════════════════════════════ */

    /* ── 闸门解锁：只在 CONFIG.gate.enabled === true 时安装 ───────────── */
    function installGateUnlock() {
        if (!CONFIG.gate.enabled) {
            debug('闸门解锁未启用（这是默认行为）');
            return;
        }
        const G = CONFIG.gate;
        const proto = window.Response && window.Response.prototype;
        if (!proto) return;

        const nativeJson = proto.json;
        const nativeText = proto.text;

        function patchRelation(payload) {
            const wrapper = payload && payload.data;
            if (!wrapper || typeof wrapper !== 'object' || Array.isArray(wrapper)) return payload;
            if (!wrapper.data || typeof wrapper.data !== 'object' || Array.isArray(wrapper.data)) return payload;
            if (wrapper.status !== undefined && wrapper.status !== 'ok') return payload;

            const out = Object.assign({}, wrapper.data);
            if (G.follow) {
                out.isFollowing = true;
                if (out.followTime === undefined || out.followTime === null || out.followTime === 0) {
                    out.followTime = Math.floor(Date.now() / 1000) - G.followDaysAgo * 86400;
                }
            }
            if (G.oldFan) out.isOldFan = true;
            if (G.fanMedal) {
                out.hasFanMedal = true;
                out.isFanMedalActive = true;
                if (typeof out.fanMedalLevel !== 'number' || out.fanMedalLevel < 1) out.fanMedalLevel = 21;
                if (!out.fanMedalName) out.fanMedalName = '玩具';
            }
            if (G.charging) out.isCharging = true;

            return Object.assign({}, payload, { data: Object.assign({}, wrapper, { data: out }) });
        }

        function patchActions(payload) {
            if (!payload || !payload.data || !Array.isArray(payload.data.items)) return payload;
            const st = payload.data.status;
            if (st !== undefined && st !== 'ok' && st !== 'partial') return payload;

            const items = payload.data.items.map(function (item) {
                if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
                const out = Object.assign({}, item);
                if (G.triple) {
                    out.liked = true;
                    out.favorited = true;
                    out.coinCount = Math.max(Number(item.coinCount) || 0, G.coinCount);
                }
                return out;
            });

            return Object.assign({}, payload, {
                data: Object.assign({}, payload.data, { items: items }),
            });
        }

        function kindOf(url) {
            try {
                const u = new URL(String(url), location.href);
                if (u.origin !== 'https://api.bilibili.com') return null;
                const p = u.pathname.replace(/\/+$/, '');
                if (p === '/x/toy/sdk/video/actions') return 'actions';
                if (p === '/x/toy/sdk/author/relation') return 'relation';
                return null;
            } catch (_) {
                return null;
            }
        }

        function patchText(text, kind) {
            let payload;
            try { payload = JSON.parse(text); } catch (_) { return text; }
            if (!payload || payload.code !== 0) return text;

            const next = kind === 'relation' ? patchRelation(payload) : patchActions(payload);
            if (next === payload) return text;
            debug('gate patched', kind);
            return JSON.stringify(next);
        }

        if (typeof nativeJson === 'function') {
            proto.json = function json() {
                const kind = kindOf(this.url);
                if (!kind) return nativeJson.call(this);
                return nativeText.call(this).then(function (t) { return JSON.parse(patchText(t, kind)); });
            };
        }

        if (typeof nativeText === 'function') {
            proto.text = function text() {
                const kind = kindOf(this.url);
                const p = nativeText.call(this);
                return kind ? p.then(function (t) { return patchText(t, kind); }) : p;
            };
        }

        debug('闸门解锁已启用');
    }

    /* ── 顶层导航兜底 ─────────────────────────────────────────────────
     * 跨域 iframe 里的 top.location = url 在父页面拦不住，浏览器也没有事件。
     * 唯一能做的兜底是 beforeunload：离开前弹一次系统确认。
     * 代价是正常关标签页也会问一句；嫌烦把 guardTopNavigation 改成 false。
     * ─────────────────────────────────────────────────────────────── */
    function installTopNavGuard() {
        if (!CONFIG.navigation.guardTopNavigation) return;

        let allowUntil = 0;
        const arm = function () { allowUntil = Date.now() + CONFIG.navigation.allowSelfLeaveMs; };

        window.addEventListener('click', arm, true);
        window.addEventListener('keydown', function (e) {
            if (!e) return;
            if (e.key === 'Enter' || e.key === ' ') arm();
        }, true);
        window.addEventListener('beforeunload', function (e) {
            if (Date.now() < allowUntil) return undefined;
            const warn = 'Toy Guard：页面想把你带走，确认离开？';
            if (e) {
                e.preventDefault();
                e.returnValue = warn;
            }
            return warn;
        });
    }

    /* ════════════════════════════════════════════════════════════════════
     * Toy 内容帧（www.bilibilitoy.com / www.bebox.net）
     * ════════════════════════════════════════════════════════════════════ */

    function installFrameGuards() {
        const w = window;

        /* ── fetch ─────────────────────────────────────────────────── */
        const nativeFetch = w.fetch;
        if (typeof nativeFetch === 'function') {
            w.fetch = function fetch(input) {
                let raw = null;
                try {
                    raw = typeof input === 'string' ? input
                        : (input && (input.url || input.href)) || null;
                } catch (_) {}
                if (raw && decide('request', raw) === 'block') {
                    return Promise.reject(new TypeError('ToyGuard: blocked request to ' + raw));
                }
                return nativeFetch.apply(this, arguments);
            };
        }

        /* ── XMLHttpRequest ────────────────────────────────────────── */
        const XHR = w.XMLHttpRequest;
        if (XHR && XHR.prototype) {
            const p = XHR.prototype;
            const nativeOpen = p.open;
            const nativeSend = p.send;

            p.open = function open(method, url) {
                try { this.__tgUrl = url; } catch (_) {}
                return nativeOpen.apply(this, arguments);
            };
            p.send = function send() {
                if (this.__tgUrl && decide('request', this.__tgUrl) === 'block') {
                    throw new DOMException('ToyGuard: blocked request', 'SecurityError');
                }
                return nativeSend.apply(this, arguments);
            };
        }

        /* ── sendBeacon ────────────────────────────────────────────── */
        try {
            const nav = w.navigator;
            if (nav && typeof nav.sendBeacon === 'function') {
                const nativeBeacon = nav.sendBeacon.bind(nav);
                nav.sendBeacon = function sendBeacon(url, data) {
                    if (url && decide('request', String(url)) === 'block') return false;
                    return nativeBeacon(url, data);
                };
            }
        } catch (_) {}

        /* ── WebSocket / EventSource ──────────────────────────────── */
        function wrapCtor(Native, name) {
            if (typeof Native !== 'function') return Native;
            const Guarded = function (url) {
                if (decide('request', String(url)) === 'block') {
                    throw new DOMException('ToyGuard: blocked ' + name, 'SecurityError');
                }
                return new (Function.prototype.bind.apply(Native, [null].concat([].slice.call(arguments))))();
            };
            Guarded.prototype = Native.prototype;
            try { Object.setPrototypeOf(Guarded, Native); } catch (_) {}
            return Guarded;
        }
        try { if (w.WebSocket) w.WebSocket = wrapCtor(w.WebSocket, 'WebSocket'); } catch (_) {}
        try { if (w.EventSource) w.EventSource = wrapCtor(w.EventSource, 'EventSource'); } catch (_) {}

        /* ── window.open ──────────────────────────────────────────── */
        const nativeOpenWindow = w.open;
        if (typeof nativeOpenWindow === 'function') {
            w.open = function open(url) {
                if (url != null && String(url).trim() && decide('nav', String(url)) === 'block') {
                    return null;
                }
                return nativeOpenWindow.apply(w, arguments);
            };
        }

        /* ── 表单 ─────────────────────────────────────────────────── */
        document.addEventListener('submit', function (e) {
            const form = e && e.target;
            if (!form || form.tagName !== 'FORM') return;
            const action = form.getAttribute('action') || location.href;
            if (decide('nav', action) === 'block') {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        }, true);

        const FP = w.HTMLFormElement && w.HTMLFormElement.prototype;
        if (FP && typeof FP.submit === 'function') {
            const nativeSubmit = FP.submit;
            FP.submit = function submit() {
                const action = this.getAttribute('action') || location.href;
                if (decide('nav', action) === 'block') return;
                return nativeSubmit.call(this);
            };
        }

        /* ── target=_top / _parent 的锚点 ─────────────────────────── */
        document.addEventListener('click', function (e) {
            const t = e && e.target;
            const a = t && t.closest ? t.closest('a[href]') : null;
            if (!a) return;
            const target = String(a.getAttribute('target') || '').toLowerCase();
            if (target !== '_top' && target !== '_parent') return;
            const href = a.getAttribute('href') || '';
            if (decide('nav', href) === 'block') {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        }, true);

        /* ── DOM 资源注入（尽力而为） ─────────────────────────────── */
        if (CONFIG.requests.watchDom && typeof w.MutationObserver === 'function') {
            const tags = Object.keys(TAG_ATTR).join(',');

            function checkEl(el) {
                if (!el || el.nodeType !== 1) return;
                const attr = TAG_ATTR[el.tagName];
                if (!attr) return;
                const val = el.getAttribute && el.getAttribute(attr);
                if (val && decide('request', val) === 'block') {
                    try { el.removeAttribute(attr); } catch (_) {}
                }
            }

            function scan(node) {
                checkEl(node);
                if (!node || node.nodeType !== 1 || !node.firstElementChild) return;
                if (!node.querySelectorAll) return;
                const list = node.querySelectorAll(tags);
                for (let i = 0; i < list.length; i++) checkEl(list[i]);
            }

            const mo = new w.MutationObserver(function (records) {
                for (let i = 0; i < records.length; i++) {
                    const added = records[i].addedNodes || [];
                    for (let j = 0; j < added.length; j++) scan(added[j]);
                }
            });

            const start = function () {
                try { mo.observe(document.documentElement, { childList: true, subtree: true }); } catch (_) {}
            };
            if (document.documentElement) start();
            else document.addEventListener('DOMContentLoaded', start, { once: true });
        }
    }

    /* ════════════════════════════════════════════════════════════════════
     * 启动
     * ════════════════════════════════════════════════════════════════════ */

    try {
        if (IS_TOY_PAGE) {
            installGateUnlock();
            installTopNavGuard();
        } else if (IS_TOY_FRAME) {
            installFrameGuards();
        }
    } catch (err) {
        try { console.warn(LOG, '初始化失败：', err); } catch (_) {}
    }

    /* ── 只读运行状态（调试用） ─────────────────────────────────────── */
    try {
        Object.defineProperty(window, '__TOY_GUARD__', {
            value: Object.freeze({
                version: VERSION,
                scope: IS_TOY_PAGE ? 'host' : (IS_TOY_FRAME ? 'frame' : 'none'),
                gateUnlocked: !!CONFIG.gate.enabled,
                navigation: CONFIG.navigation.mode,
                requests: CONFIG.requests.mode,
            }),
            configurable: false,
            writable: false,
        });
    } catch (_) {}

    /* ── 测试注入（生产环境不会走到） ─────────────────────────────── */
    try {
        if (window.__TOY_GUARD_TEST__ === true) {
            window.__TOY_GUARD_INTERNALS__ = {
                hostAllowed: hostAllowed,
                isExternal: isExternal,
                normalize: normalize,
                decide: decide,
                config: CONFIG,
            };
        }
    } catch (_) {}
})();
