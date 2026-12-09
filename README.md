# B站 Toy Guard

给 B 站 Toy 加一层护栏：**挡站外跳转、挡对外请求、给顶层导航兜底**。

闸门解锁默认关闭，只能在脚本配置区手动打开。

- 脚本：[`bili-toy-guard.user.js`](bili-toy-guard.user.js)
- 许可：[WTFPL](LICENSE)

---

## 声明

**这个脚本针对的是「违规 Toy」**：用官方三连/关注检测做闸门、门后把你送去站外网盘、内容与宣传不符的那一类。

**它不是用来白嫖正常 Toy 的。**

- 做得好的 Toy，值得你直接支持：三连、关注、投币，本来就是最便宜的鼓励。
- 遇到违规 Toy，**正确做法是举报**：举报它挂靠的视频、动态、评论，让平台处理。
- 「闸门解锁」默认关闭，且只能通过修改本文件里的 `CONFIG` 打开——这是刻意的。脚本不提供 UI、快捷键、控制台开关。

本脚本**不修改任何服务端数据**，不代替你点赞、投币、收藏、关注。

它只做两件事：挡住页面把你往站外带，和挡住页面往站外发东西。

---

## 它做什么

| 能力 | 生效位置 | 默认 |
|---|---|---|
| 站外跳转拦截：`window.open` / 表单提交 / `target=_top` 锚点 | Toy 内容帧 | 拦截 |
| 对外请求拦截：`fetch` / `XMLHttpRequest` / `sendBeacon` / `WebSocket` / `EventSource` | Toy 内容帧 | 拦截 |
| 资源注入拦截：`img` / `script` / `link` / `iframe` 等指向站外的节点 | Toy 内容帧 | 拦截 |
| 顶层导航兜底：`beforeunload` 确认 | 宿主页 | 开启 |
| 闸门解锁（三连 / 关注检测） | 宿主页 | **关闭** |

放行范围是 B 站自家域名（`bilibili.com`、`hdslb.com`、`bilivideo.com`、`bilibilitoy.com`、`bebox.net` 等），外加你写进 `requests.allowHosts` 的域名。

---

## 为什么需要 `beforeunload`

Toy 内容跑在 `www.bilibilitoy.com` 的跨域 iframe 里，沙箱给了 `allow-top-navigation-by-user-activation`——也就是说，**帧里一句 `top.location = 'https://...'` 就能把整个 B 站标签页带走**，而父页面拦不住：

- 改不了子帧里的 `location`（跨域）；
- 浏览器没有「将要被 iframe 导航」的事件；
- `top.location` 赋值发生在子帧的执行上下文里，父页面拿不到。

唯一能做的兜底，是父页面挂 `beforeunload`，让浏览器弹一次「确认离开」。代价是正常关标签页也会问一句——嫌烦就把 `navigation.guardTopNavigation` 改成 `false`。

---

## 安装

1. 装 Tampermonkey 或 Violentmonkey。
2. 新建脚本，粘贴 [`bili-toy-guard.user.js`](bili-toy-guard.user.js) 全文，保存。
3. 打开任意 Toy：`https://www.bilibili.com/toy/<slug>/`。

脚本在 `document-start` 注入，只匹配：

```
https://www.bilibili.com/toy/*
https://m.bilibili.com/toy/*
https://www.bilibilitoy.com/*  (含子域)
https://www.bebox.net/*        (含子域)
```

---

## 配置

全部集中在脚本顶部的 `CONFIG`。

```js
navigation: {
    mode: 'block',            // 'block' | 'warn' | 'off'
    guardTopNavigation: true, // 顶层导航兜底（关掉就不弹确认）
    allowSelfLeaveMs: 2000,   // 点 B 站自己的 UI 后这段时间内不弹
},
requests: {
    mode: 'block',            // 'block' | 'warn' | 'off'
    allowHosts: [],           // 额外放行的域名，后缀匹配，如 'example.com'
    watchDom: true,           // 拦 img/script/link/iframe 等资源注入
},
ui: {
    toast: true,              // 拦截时在页面底部弹一条提示
},
```

- `warn`：只记录 + 提示，不真的拦。想先观察某个 Toy 到底连了谁，用这个。
- `allowHosts`：有些正常的 Toy 会连自己的后端，先把域名加进来再玩，别一上来就报错。
- 拦截记录在控制台，前缀 `[ToyGuard]`；当前状态看 `window.__TOY_GUARD__`（只读）。

---

## 闸门解锁（默认关闭）

```js
gate: {
    enabled: false,   // ← 只有这里能开
    triple: true,
    coinCount: 2,
    follow: true,
    oldFan: true,
    fanMedal: false,  // 要花钱的东西，默认不碰
    charging: false,
},
```

它的原理是：Toy 的三连/关注判定发生在宿主页，读取的是 `api.bilibili.com` 两个接口的返回值。脚本只在这两个响应被读取时改写结果——**不发请求、不调写接口、不产生任何真实互动**，服务端数据一个字节都不会变。

但请记住开头那句话：**这只该对已经确认是违规引流的 Toy 用。** 一个认真做的 Toy，你给它一个三连，比什么脚本都值钱。

---

## 已知边界

1. **`top.location` 只能提示，不能阻止。** 这是浏览器能力边界，不是没做。
2. **`beforeunload` 会让正常关标签页也问一句。** 想安静就把 `guardTopNavigation` 关掉，代价是放弃顶层导航兜底。
3. **请求拦截按域名后缀判定。** 正常 Toy 如果连自建后端，会被一并拦住；先看控制台日志，把它加进 `allowHosts`，或者临时切 `warn`。
4. **DOM 资源拦截是尽力而为。** `MutationObserver` 在节点插入之后才跑，能拦掉大部分外链资源，但拦不住已经在加载的请求。
5. **拦不住「不联网的纯前端骗局」。** 比如画个假的三连按钮骗你点、或者本地 `localStorage` 记个假状态——这类不需要网络，也不在脚本职责内。
6. **和别的脚本/扩展可能打架。** 同样钩 `Response`、`fetch` 的脚本，行为取决于加载顺序。

---

## 测试

不需要浏览器、不联网：

```sh
node tests/run.mjs
```

覆盖：域名白名单与站外判定、默认不解锁、改配置后两个接口被改写、内容帧的 `fetch` / `window.open` / `sendBeacon` 拦截、顶层导航兜底的放行逻辑。

---

## 许可

WTFPL —— 见 [LICENSE](LICENSE)。
