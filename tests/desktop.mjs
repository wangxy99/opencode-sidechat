import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { createInterface } from "node:readline"
import { resolve, join } from "node:path"
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import { isolated } from "./server.mjs"
import { recovery } from "./recovery.mjs"

const exe = process.argv[3] || join(process.env.LOCALAPPDATA, "Programs", "@opencode-aidesktop", "opencode-desktop.exe")
const plugin = resolve(process.env.SIDECHAT_TEST_DIR || "gui")
const installed = process.env.SIDECHAT_TEST_INSTALL === "1"
const legacy = process.env.SIDECHAT_TEST_LEGACY

async function desktop({ url, cwd, desktopEnv, pluginDir }, main, restart, run) {
  const app = spawn(exe, [
    "--server", url, "--directory", cwd, "--session", main.id, "--live", "--harness-writes",
    ...(installed && !pluginDir ? [] : ["--plugin-dir", pluginDir || plugin]),
    "--theme", restart ? "light" : "dark", "--scale", "1", "--size", "1520x850",
    "--tab-layout", "vertical",
    "--reduced-motion", "--realtime", "--max-duration", "90", "--inspect-socket", "stdin",
  ], { env: desktopEnv, cwd, windowsHide: true })
  let next = 0
  const calls = new Map()
  app.stderr.resume()
  createInterface({ input: app.stdout }).on("line", line => {
    if (!line.startsWith("{")) return
    const reply = JSON.parse(line)
    calls.get(reply.id)?.(reply)
  })
  const rpc = (method, params = {}) => new Promise((ok, fail) => {
    const id = ++next
    const timeout = setTimeout(() => fail(new Error(`No ${method} response`)), 7000)
    calls.set(id, reply => {
      clearTimeout(timeout)
      calls.delete(id)
      if (reply.error) fail(new Error(`Desktop RPC ${method} failed (${reply.error.code})`))
      else ok(reply.result)
    })
    app.stdin.write(JSON.stringify({ id, jsonrpc: "2.0", method, params }) + "\n")
  })
  try {
    await run(rpc)
    const closed = once(app, "exit")
    await rpc("quit", { confirm: true })
    await Promise.race([closed, delay(3500, null, { ref: false })])
    assert.notEqual(app.exitCode, null, "test desktop did not exit normally")
  } finally {
    if (app.exitCode === null) {
      const exit = once(app, "exit")
      app.kill()
      await exit
    }
  }
}

async function client(sandbox, main, restart, run) {
  const { cwd } = sandbox
  await desktop(sandbox, main, restart, async rpc => {
    await rpc("hello")
    async function find(label, clickable = false, ready = () => true) {
      let nodes
      for (let i = 0; i < 70; i++) {
        nodes = []
        const visit = node => {
          if (!node || typeof node !== "object") return
          if (node.bounds && node.role) nodes.push(node)
          Object.values(node).forEach(visit)
        }
        visit((await rpc("tree")).tree.accessibility)
        const target = nodes.find(n => [n.key, n.name, n.placeholder].includes(label) &&
          (!clickable || (!n.states?.includes("disabled") && n.role !== "label")) && ready(n))
        if (target) return target
        await delay(120)
      }
      await snap("failure")
      assert.fail(`Missing ${label}; inspect the local failure screenshot`)
    }
    const input = (...events) => rpc("input", { events })
    async function click(label, dx = 0.5, dy = 0.5) {
      // The host initially paints an 800px pane and then applies our 420px width.
      // Clicking its initial center can land outside the resized text field.
      const { bounds: [x, y, w, h] } = await find(label, true,
        n => !["输入追问…", "Ask a follow-up…"].includes(label) || (n.bounds[2] > 0 && n.bounds[2] <= 420))
      await input({ type: "click", x: x + w * dx, y: y + h * dy })
    }
    async function snap(name) {
      mkdirSync(".test-output", { recursive: true })
      const path = join(cwd, `${name}.png`)
      await delay(360)
      await rpc("snap", { path })
      copyFileSync(path, resolve(`.test-output/${name}.png`))
    }
    async function blank() {
      await find("想顺便问点什么？")
      const tree = JSON.stringify((await rpc("tree")).tree.accessibility)
      assert.doesNotMatch(tree, /升为新会话|合入主会话|已合入|核对追问结果|核对合入结果/)
      assert.equal((await find("输入追问…")).value || "", "")
    }
    async function resume(title) {
      await click("历史")
      await click(`继续侧聊：${title}`)
    }
    async function language(name) {
      await input({ type: "key", name: ",", code: "Comma", cmd: true })
      await click("settings-language-select-trigger")
      await click(name)
      await click("settings-back")
    }
    await run({ rpc, find, input, click, snap, blank, resume, language })
  })
}

await isolated(async sandbox => {
  const { request, cwd } = sandbox
  const { data: main } = await request("POST", "/api/session", {
    location: { directory: cwd }, title: "Desktop test", agent: "build", model: { providerID: "fixture", id: "demo" },
  })
  await request("PATCH", `/api/session/${main.id}`, { permissions: [{ action: "edit", resource: "*", effect: "ask" }] })
  await request("POST", `/api/session/${main.id}/prompt`, { text: "Main test context" })
  let before
  let side
  const faults = process.env.SIDECHAT_TEST_FAULTS === "1"
  if (legacy) {
    assert.ok(!faults)
    await client({ ...sandbox, pluginDir: resolve(legacy) }, main, false, async ({ find, click, input }) => {
      await find("Desktop test")
      const english = existsSync(join(legacy, "i18n.ts"))
      const field = english ? "Ask a follow-up…" : "输入追问…"
      await click(english ? "Sidechat · /sidechat" : "侧边追问 · /sidechat")
      await click(field)
      await delay(160)
      await input({ type: "type", text: "Legacy question" })
      await click(english ? "Send" : "发送")
      await find(english ? "Merge into main" : "合入主会话")
      await click(field)
      await delay(160)
      await input({ type: "type", text: "Legacy unsent text" })
      await find(field, true, n => n.value === "Legacy unsent text")
      await delay(450)
    })
    if (installed) sandbox.installPlugin(plugin)
  }
  const phases = [...(installed ? ["install"] : []), ...(faults ? [] : ["first", "restore"])]
  for (const phase of phases) await client(sandbox, main, phase === "restore", async ({ rpc, find, input, click, snap, blank, resume, language }) => {
    const restart = phase === "restore"
    if (phase === "install") {
      // Only approve our own copy in the isolated client's temporary profile.
      const target = join(sandbox.desktopEnv.HOME, ".config", "opencode", "plugins", "opencode-sidechat")
      await find('Enable plugin "OpenCode Sidechat"?')
      await find(target)
      await find("plugin-trust-cap-server-write")
      await snap("discovery")
      await click("Enable")
      await find("Desktop test")
      await delay(700)
      console.log("PASS plugin auto-discovery and permission prompt in temporary profile")
      return
    }
    await find("Desktop test")
    if (!restart) {
      await delay(350)
      await find("Sidechat · /sidechat")
      if (!JSON.stringify((await rpc("tree")).tree.accessibility).includes("Ask a follow-up…")) {
        await click("Sidechat · /sidechat")
      }
      await find("Ask a follow-up…")
      await snap("english-panel")
      await click("Ask a follow-up…")
      await delay(160)
      await input({ type: "type", text: "Keep this draft" })
      await find("Ask a follow-up…", true, n => n.value === "Keep this draft")
      await language("繁體中文")
      assert.equal((await find("輸入追問…")).value, "Keep this draft")
      await find("側邊追問 · /sidechat")
      await snap("traditional")
      await language("简体中文")
      assert.equal((await find("输入追问…")).value, "Keep this draft")
      await find("侧边追问 · /sidechat")
      await click("新建侧聊")
      console.log("PASS live Desktop locale switch: English → 繁體中文 → 简体中文")
      await snap("open")
      await blank()
      await find("定位主会话消息")
      await click("定位主会话消息")
      if (legacy) {
        await click("历史")
        await snap("legacy")
        await click("继续侧聊：Legacy question")
        await find("合入主会话")
        await find("Legacy question")
        assert.equal((await find("输入追问…")).value, "Legacy unsent text")
        await find("模式: Plan")
        await click("发送")
        await find("Legacy unsent text")
        await find("归档侧聊", true)
        const migrated = (await request("GET", "/api/session")).data.find(s => s.fork?.sessionID === main.id)
        assert.equal(migrated.agent, "plan")
        assert.ok(!migrated.permissions?.some(r => r.action === "*" && r.effect === "deny"))
        await click("归档侧聊")
        await click("归档侧聊")
        await find("想顺便问点什么？")
        await click("新建侧聊")
        await blank()
        console.log("PASS previous release's sidechat and unsent draft recovered from history")
      }
      const forks = async () => (await request("GET", "/api/session")).data.filter(s => s.fork?.sessionID === main.id && !s.time.archived)
      assert.equal((await forks()).length, 0)
      await click("输入追问…")
      await delay(150)
      await input({ type: "type", text: "Side question" })
      before = (await request("GET", `/api/session/${main.id}`)).data.permissions || []
      await click("发送")
      await find("合入主会话")
      await snap("first")
      await click("侧边追问 · /sidechat")
      await delay(250)
      await input({ type: "key", name: "j", cmd: true, shift: true, code: "KeyJ" })
      await blank()
      await click("历史")
      await snap("history")
      await click("继续侧聊：Side question")
      await find("合入主会话")
      await click("side-tab-close-opencode-sidechat-chat")
      await delay(250)
      await click("侧边追问 · /sidechat")
      await blank()
      await resume("Side question")
      await find("合入主会话")
      await click("新建侧聊")
      await blank()
      await click("模式: Plan")
      await click("Build")
      await find("Build 会直接修改与主会话共享的项目文件。")
      await click("模型: Fixture / Demo")
      await click("搜索模型或提供商")
      await delay(180)
      await input({ type: "type", text: "alt" })
      await find("搜索模型或提供商", true, n => n.value === "alt")
      await snap("models")
      await click("Fixture / Alternate")
      await click("推理强度: Medium")
      await snap("effort")
      await click("High")
      await find("推理强度: High")
      await click("输入追问…")
      await delay(160)
      await input({ type: "type", text: "SLOW second branch" })
      await click("发送")
      await find("停止", true)
      await click("模式: Build")
      await click("Plan")
      await click("推理强度: High")
      await click("Low")
      await find("下方设置对下一条消息生效。")
      await click("侧边追问 · /sidechat")
      await delay(200)
      await click("侧边追问 · /sidechat")
      await blank()
      await click("输入追问…")
      await delay(160)
      await input({ type: "type", text: "Standalone draft" })
      await find("发送", true)
      await click("新建侧聊")
      await blank()
      await click("历史")
      await snap("branches")
      await click("继续侧聊：SLOW second branch")
      await find("模式: Plan")
      await find("模型: Fixture / Alternate")
      await find("推理强度: Low")
      await find("合入主会话", true)
      const all = await forks()
      assert.equal(all.length, 2)
      const second = all.find(s => s.title.includes("second branch"))
      assert.equal(second.outcome, "succeeded")
      assert.equal(second.agent, "build")
      assert.equal(second.model.variant, "high")
      const sent = sandbox.requests.find(r => r.messages.at(-1)?.content === "SLOW second branch")
      assert.equal(sent.model, "alternate")
      assert.equal(sent.reasoning_effort, "high")
      const unchanged = (await request("GET", `/api/session/${main.id}`)).data
      assert.equal(unchanged.model.id, "demo")
      assert.equal(unchanged.agent, "build")
      console.log("PASS Build, searchable models, effort, next-turn selections and main isolation")
      assert.ok(!sandbox.requests.find(r => r.messages.at(-1)?.content === "SLOW second branch")
        .messages.some(m => JSON.stringify(m.content).includes("Side question")))
      await resume("Side question")
      await click("合入主会话")
      await find("确认合入")
      await snap("merge")
      await click("当前问答")
      await delay(200)
      await find("输入要合入的内容")
      await input({ type: "type", text: " Edited by user" })
      await snap("editing")
      await click("全部记录")
      await delay(160)
      await click("当前问答")
      await snap("edited")
      const edited = (await find("输入要合入的内容")).value
      await language("English")
      assert.equal((await find("Message to merge")).value, edited)
      await snap("english-merge")
      await language("简体中文")
      assert.equal((await find("输入要合入的内容")).value, edited)
      await click("确认合入")
      await find("已合入")
      side = (await forks()).find(s => s.id !== second.id)
      assert.ok(side)
      console.log("PASS blank reopen, multiple independent forks, background completion, restore and merge")
      await delay(450)
      await click("输入追问…", 0.12)
      await delay(180)
      await input({ type: "type", text: "SLOW saved draft" })
      await find("发送", true)
      assert.equal((await find("输入追问…")).value, "SLOW saved draft")
      await delay(500)
      await snap("draft")
      return
    }
    await delay(400)
    if (!JSON.stringify((await rpc("tree")).tree.accessibility).includes("输入追问…")) {
      await click("侧边追问 · /sidechat")
    }
    await blank()
    await resume("Standalone draft")
    assert.equal((await find("输入追问…")).value, "Standalone draft")
    await resume("SLOW second branch")
    await find("模式: Plan")
    await find("推理强度: Low")
    await click("输入追问…")
    await delay(180)
    await input({ type: "type", text: "Use next settings" })
    await click("发送")
    await find("Use next settings")
    await find("归档侧聊", true)
    const previous = (await request("GET", "/api/session")).data.find(s => s.title.includes("second branch"))
    assert.equal(previous.agent, "plan")
    assert.equal(previous.model.variant, "low")
    assert.equal(sandbox.requests.find(r => r.messages.at(-1)?.content === "Use next settings").reasoning_effort, "low")
    const permission = `/api/session/${previous.id}/permission`
    await click("模式: Plan")
    await click("Build")
    for (const decision of ["拒绝", "允许一次"]) {
      await click("输入追问…")
      await delay(180)
      await input({ type: "type", text: "Write fixture file" })
      await click("发送")
      await find("等待授权 · edit")
      assert.ok((await request("GET", permission)).data[0].resources.some(p => p.endsWith("fixture.txt")))
      assert.equal(existsSync(join(cwd, "fixture.txt")), false)
      await snap(decision === "拒绝" ? "approval" : "approval-once")
      await click(decision)
      await find("归档侧聊", true)
      assert.deepEqual((await request("GET", permission)).data, [])
    }
    assert.equal(readFileSync(join(cwd, "fixture.txt"), "utf8").trim(), "approved")
    console.log("PASS persisted Plan and Low on next request, reject and allow once")
    await resume("Side question")
    await find("已合入")
    await snap("restore")
    const getMessages = async id => (await request("GET", `/api/session/${id}/message?order=desc&limit=20`)).data
    const merged = (await getMessages(main.id)).filter(m => m.type === "user" && m.text.includes("来自侧边追问"))
    assert.equal(merged.length, 1)
    assert.match(merged[0].text, /问：Side question/)
    assert.match(merged[0].text, /答：Test reply/)
    assert.match(merged[0].text, /Edited by user/)
    await click("发送")
    await find("停止", true)
    await snap("stream")
    await click("停止")
    await find("已停止生成。")
    assert.equal((await request("GET", `/api/session/${side.id}`)).data.outcome, "interrupted")
    assert.ok(sandbox.requests.some(r => r.messages.at(-1)?.content === "SLOW saved draft"))
    console.log("PASS panel reopen, edited preview, restart, saved draft, side interrupt")
    await click("升为新会话")
    await find("会话标题")
    await snap("promote")
    await click("升为新会话")
    const tab = await find(`sec-tab-${side.id}`)
    assert.equal(tab.name, "Side question")
    await snap("promoted")
    const promoted = (await request("GET", `/api/session/${side.id}`)).data
    assert.equal(promoted.title, "Side question")
    const desktopTools = rule => !["browser", "skill"].includes(rule.action)
    assert.deepEqual((promoted.permissions || []).filter(desktopTools), before.filter(desktopTools))
    const calls = sandbox.requests.filter(r => r.stream && r.messages.at(-1)?.content === "Side question")
    assert.equal(calls.length, 1)
    assert.equal(promoted.agent, "plan")
    assert.ok(calls[0].tools.some(t => t.function.name === "shell"))
    await click(`sec-tab-${main.id}`)
    await find("想顺便问点什么？")
    await click(`sec-tab-${side.id}`)
    await find("SLOW saved draft")
    await click(`sec-tab-${main.id}`)
    await find("想顺便问点什么？")
    await delay(450)
    await click("输入追问…", 0.1, 0.2)
    await delay(180)
    await input({ type: "type", text: "Another question" })
    await snap("reopen")
    assert.equal((await find("输入追问…")).value, "Another question")
    await input({ type: "key", name: "Enter", cmd: true, code: "Enter" })
    await find("合入主会话")
    const branches = (await request("GET", "/api/session")).data.filter(s => s.fork?.sessionID === main.id && !s.time.archived)
    assert.equal(branches.length, 3)
    const fresh = branches.find(s => s.title.includes("Another question"))
    assert.ok(fresh)
    const sidebar = JSON.stringify((await rpc("tree")).tree.accessibility)
    assert.ok(!sidebar.includes(`sec-tab-${fresh.id}`))
    assert.ok(sidebar.includes(`sec-tab-${side.id}`))
    await click("归档侧聊")
    await click("归档侧聊")
    await find("想顺便问点什么？")
    assert.ok((await request("GET", `/api/session/${fresh.id}`)).data.time.archived)
    await click("历史")
    await find("继续侧聊：SLOW second branch")
    assert.doesNotMatch(JSON.stringify((await rpc("tree")).tree.accessibility), /继续侧聊：(?:Side question|Another question)/)
    await click("返回侧聊")
    console.log("PASS Desktop promotion, sidebar navigation, keyboard shortcuts, re-fork and archive")
    await click("侧边追问 · /sidechat")
    await delay(300)
    await click("prompt")
    await input({ type: "type", text: "/sidechat From slash" })
    await delay(300)
    await input({ type: "key", name: "Enter", code: "Enter" })
    await find("合入主会话")
    await find("From slash")
    assert.ok(!(await getMessages(main.id)).some(m => m.text?.includes("From slash")))
    await click("合入主会话")
    await click("侧聊摘要")
    await find("确认合入", true)
    assert.match((await find("输入要合入的内容")).value, /Test reply/)
    await click("取消")
    await find("合入主会话")
    assert.equal((await getMessages(main.id)).filter(m => m.type === "user").length, 2)
    console.log("PASS /sidechat with arguments, transient summary preview and cancel")
    const fromSlash = (await request("GET", "/api/session")).data.find(s => s.title.includes("From slash"))
    const formPath = `/api/session/${fromSlash.id}/form`
    await request("POST", formPath, {
      title: "Fixture form", fields: [{ key: "ok", type: "boolean", title: "Fixture question" }],
    })
    await click("在标签页中回答问题")
    const question = await find("Fixture question")
    await snap("form")
    // Desktop immediately submits a single boolean field when an option is clicked.
    const [x, y, , h] = question.bounds
    await input({ type: "click", x: x + 18, y: y + h + 19 })
    await find("prompt")
    assert.deepEqual((await request("GET", formPath)).data, [])
    await click(`sec-tab-${main.id}`)
    await find("想顺便问点什么？")
    await resume("From slash")
    await find("归档侧聊", true)
    await click("输入追问…")
    await delay(180)
    await input({ type: "type", text: "After form" })
    await click("发送")
    await find("After form")
    await find("归档侧聊", true)
    assert.ok((await getMessages(fromSlash.id)).some(m => m.text === "After form"))
    console.log("PASS native form tab, return to main and continue the same sidechat")
  })
  if (faults) await recovery(sandbox, main, client)
}, installed && !legacy ? plugin : undefined)
