// 会话归属回归测试：sidebar_read 读的是「调用者的会话」，不是屏幕上那个。
//
// 背景（已修的 bug）：客户端原先用 `sidebarRight.mounted`（屏幕上的会话）当读取
// 目标，用户切到别的会话/窗口时，工具就会读到别人那条会话的侧栏——同一个对话里
// 连续两次读取返回不同 sessionId，而且拿不到自己会话的数据。
//
// 现在宿主把 exec.agent.session.id 随命令下发，客户端按它取数据；只有当屏幕会话
// 恰好等于目标会话时，active()/isExpanded() 才被询问（它们描述的是屏幕窗格）。
//
// 运行：node scripts/test-session-scope.mjs

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "..", "lib", "client.js"), "utf8");

const begin = source.indexOf("//#region src/client/sidebar-state.ts");
const end = source.indexOf("//#endregion", begin);
assert.ok(begin !== -1 && end > begin, "sidebar-state region not found in lib/client.js");
const region = source.slice(source.indexOf("\n", begin) + 1, end);
const { mountedSessionId, requestedSessionId, rightSidebarState } = new Function(
	`${region}\nreturn { mountedSessionId, requestedSessionId, rightSidebarState };`
)();

let passed = 0;
function check(name, fn) {
	fn();
	passed += 1;
	console.log(`ok ${passed} - ${name}`);
}

/** 假 ctx：active/isExpanded 被调用会记账，用来证明「非屏幕会话不去问它们」。 */
function makeCtx({ mounted = null, tabs = [], active = null, expanded = true } = {}) {
	const calls = { active: 0, expanded: 0 };
	const ctx = {
		sidebarRight: {
			mounted: { getSnapshot: () => mounted },
			openTabs: { getSnapshot: () => tabs },
			active: () => {
				calls.active += 1;
				return active;
			},
			isExpanded: () => {
				calls.expanded += 1;
				return expanded;
			}
		}
	};
	return { ctx, calls };
}

const tabsA = [
	{ sessionId: "s-a", tabId: "tab1", kind: "files", contentId: "sidebar://files" },
	{ sessionId: "s-a", tabId: "tab2", kind: "browser", contentId: "sidebar://browser/x" }
];
const tabsMixed = [...tabsA, { sessionId: "s-b", tabId: "tab9", kind: "terminal", contentId: "sidebar://terminal/y" }];

check("requested session wins over the mounted one", () => {
	const { ctx, calls } = makeCtx({ mounted: "s-b", tabs: tabsMixed });
	const state = rightSidebarState(ctx, { sessionId: "s-a" });
	assert.equal(state.sessionId, "s-a");
	assert.equal(state.mountedSessionId, "s-b");
	assert.equal(state.visible, false, "s-a is not the session on screen");
	assert.equal(state.active, null, "active() belongs to the on-screen pane, so it must be null");
	assert.equal(state.expanded, null);
	assert.equal(calls.active, 0, "active() must not be consulted for a foreign session");
	assert.equal(calls.expanded, 0);
});

check("tabs are filtered by the requested session, not the mounted one", () => {
	const { ctx } = makeCtx({ mounted: "s-b", tabs: tabsMixed });
	const state = rightSidebarState(ctx, { sessionId: "s-a" });
	assert.deepEqual(state.tabs.map((tab) => tab.id), ["tab1", "tab2"]);
});

check("no requested session falls back to the mounted session (old behaviour)", () => {
	const active = { id: "tab2", kind: "browser", title: "浏览器", contentId: "sidebar://browser/x" };
	const { ctx, calls } = makeCtx({ mounted: "s-a", tabs: tabsMixed, active });
	const state = rightSidebarState(ctx);
	assert.equal(state.sessionId, "s-a");
	assert.equal(state.visible, true);
	// 快照里的字段是归一化过的（id/type/title/path），不是原始 TabRecord。
	assert.deepEqual(state.active, { id: "tab2", type: "browser", title: "浏览器", path: "sidebar://browser/x" });
	assert.equal(state.expanded, true);
	assert.equal(calls.active, 1);
});

check("on-screen requested session still reports active and expanded", () => {
	const active = { id: "tab1", kind: "files", title: "文件", contentId: "sidebar://files" };
	const { ctx } = makeCtx({ mounted: "s-a", tabs: tabsA, active });
	const state = rightSidebarState(ctx, { sessionId: "s-a" });
	assert.equal(state.visible, true);
	assert.equal(state.active.id, "tab1");
	assert.equal(state.expanded, true);
});

check("no mounted and no requested session reports the honest error", () => {
	const { ctx } = makeCtx({ mounted: null });
	const state = rightSidebarState(ctx, {});
	assert.equal(state.error, "no session is on screen");
});

check("empty-string session is treated as absent", () => {
	const { ctx } = makeCtx({ mounted: "s-a", tabs: tabsA });
	const state = rightSidebarState(ctx, { sessionId: "" });
	assert.equal(state.sessionId, "s-a");
	assert.equal(state.visible, true);
});

check("helpers normalise their inputs", () => {
	assert.equal(requestedSessionId(undefined), null);
	assert.equal(requestedSessionId({ sessionId: 42 }), null);
	assert.equal(requestedSessionId({ sessionId: "s-z" }), "s-z");
	const { ctx } = makeCtx({ mounted: "s-a" });
	assert.equal(mountedSessionId(ctx), "s-a");
	assert.equal(mountedSessionId({}), null);
});

console.log(`\n${passed} checks passed`);
