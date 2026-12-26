import assert from "node:assert/strict"
import { createServer, request as forward } from "node:http"
import { once } from "node:events"
import { setTimeout as delay } from "node:timers/promises"

// Inject failures on the loopback link between the isolated desktop and CLI.
// A "before" fault never reaches OpenCode; "after" loses a successful reply.
export async function recovery(sandbox, main, client) {
  const { request, requests } = sandbox
  const root = `/api/session/${main.id}`
  let side
  let fault
  const lost = []
  const writes = []
  const patches = []
  const proxy = createServer((req, res) => {
    const path = req.url.split("?")[0]
    const tag = `${req.method} ${path}`
    if (req.method === "POST" && path.endsWith("/prompt")) writes.push(tag)
    if (req.method === "PATCH") patches.push(tag)
    const mode = fault?.matches(tag) ? fault.mode : ""
    if (mode) fault = undefined
    if (mode === "before") {
      req.resume()
      res.writeHead(503, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ message: "Fixture offline" }))
      return
    }
    const upstream = forward({
      hostname: "127.0.0.1", port: new URL(sandbox.url).port,
      path: req.url, method: req.method, headers: req.headers,
    }, reply => {
      if (mode === "after" && reply.statusCode >= 200 && reply.statusCode < 300) {
        reply.on("end", () => {
          lost.push(tag)
          res.destroy()
        })
        reply.resume()
        return
      }
      res.writeHead(reply.statusCode, reply.headers)
      reply.pipe(res)
    })
    res.on("close", () => upstream.destroy())
    upstream.on("error", () => res.destroy())
    req.pipe(upstream)
  })
  proxy.listen(0, "127.0.0.1")
  await once(proxy, "listening")
  const link = { ...sandbox, url: `http://127.0.0.1:${proxy.address().port}` }
  const mainPrompt = `POST ${root}/prompt`
  const sidePrompt = tag => tag !== mainPrompt && /^POST \/api\/session\/[^/]+\/prompt$/.test(tag)
  const messages = async id => (await request("GET", `/api/session/${id}/message?order=desc&limit=50`)).data
  const merges = async () => (await messages(main.id)).filter(m => m.text?.includes("来自侧边追问"))
  async function panel({ find, rpc, click }) {
    await find("Desktop test")
    await delay(450)
    const tree = JSON.stringify((await rpc("tree")).tree.accessibility)
    if (!tree.includes("输入追问…") && !tree.includes("会话标题")) await click("侧边追问 · /sidechat")
  }
  try {
    await client(link, main, false, async ui => {
      const { click, find, input, snap } = ui
      await find("Sidechat · /sidechat")
      await ui.language("简体中文")
      await panel(ui)
      await click("输入追问…")
      await delay(160)
      await input({ type: "type", text: "Recovery question" })
      await find("输入追问…", true, n => n.value === "Recovery question")
      fault = { mode: "before", matches: sidePrompt }
      await click("发送")
      await find("暂未找到这条消息。请核对原文，再决定是否重试。")
      await click("核对追问结果")
      await find("重试追问", true)
      await snap("retry-question")
      assert.equal(requests.filter(r => r.messages.at(-1)?.content === "Recovery question").length, 0)
      fault = { mode: "after", matches: sidePrompt }
      await click("重试追问")
      await find("合入主会话", true)
      side = (await request("GET", "/api/session")).data.find(s => s.fork?.sessionID === main.id)
      assert.ok(side)
      assert.equal((await messages(side.id)).filter(m => m.text === "Recovery question").length, 1)
      assert.equal(requests.filter(r => r.messages.at(-1)?.content === "Recovery question").length, 1)
      assert.equal((await find("输入追问…")).value || "", "")
      assert.equal(writes.filter(sidePrompt).length, 2)
      assert.deepEqual(lost, [`POST /api/session/${side.id}/prompt`])
      console.log("PASS side prompt refused then acknowledged via history after disconnect; one model call")

      await click("合入主会话")
      await find("确认合入")
      await delay(200)
      await input({ type: "type", text: " User edit" })
      fault = { mode: "before", matches: tag => tag === mainPrompt }
      await click("确认合入")
      await find("重试合入", true)
      await snap("retry-merge")
      assert.equal((await merges()).length, 0)
      await click("返回")
      await click("输入追问…")
      await delay(160)
      await input({ type: "type", text: "Next draft" })
      await delay(500)
      assert.equal((await find("输入追问…")).value, "Next draft")
    })

    await sandbox.restart()
    await client(link, main, true, async ui => {
      const { click, find, snap, rpc } = ui
      await panel(ui)
      await ui.blank()
      await ui.resume("Recovery question")
      await click("核对合入结果")
      await find("重试合入", true)
      assert.match(JSON.stringify((await rpc("tree")).tree.accessibility), /User edit/)
      assert.equal((await merges()).length, 0, "restart must not auto-submit")
      fault = { mode: "after", matches: tag => tag === mainPrompt }
      await click("重试合入")
      await find("已合入")
      assert.equal((await find("输入追问…")).value, "Next draft")
      assert.equal(lost[1], mainPrompt)
      assert.equal(writes.filter(tag => tag === mainPrompt).length, 2)
      const result = await merges()
      assert.equal(result.length, 1)
      assert.match(result[0].text, /User edit/)
      console.log("PASS service + client restart preserves edit/draft; lost merge reply verified without replay")

      await click("升为新会话")
      await find("会话标题")
      fault = { mode: "after", matches: tag => tag === `PATCH /api/session/${side.id}` }
      await click("升为新会话")
      await find("取消", true)
      await find("连接中断，暂时无法确认升级结果。连接恢复后请继续完成会话升级。")
      await snap("lost-promotion")
      assert.equal(lost[2], `PATCH /api/session/${side.id}`)
      assert.equal((await request("GET", `/api/session/${side.id}`)).data.title, "Recovery question")
      await click("取消")
      await find("继续完成会话升级")
      await delay(450)
    })

    const count = requests.length
    const promotionWrites = () => patches.filter(tag => tag === `PATCH /api/session/${side.id}`).length
    const beforeResume = promotionWrites()
    await client(link, main, true, async ui => {
      const { click, find } = ui
      await panel(ui)
      await ui.blank()
      await ui.resume("Recovery question")
      assert.equal((await find("会话标题")).value, "Recovery question")
      await click("升为新会话")
      assert.equal((await find(`sec-tab-${side.id}`)).name, "Recovery question")
      const promoted = (await request("GET", `/api/session/${side.id}`)).data
      assert.ok(!promoted.permissions?.some(r => r.action === "*" && r.effect === "deny"))
      assert.equal((await merges()).length, 1)
      assert.equal(requests.length, count)
      assert.equal(promotionWrites(), beforeResume, "an already successful promotion must not be rewritten")
      await click(`sec-tab-${main.id}`)
      await ui.blank()
      await ui.resume("Next draft")
      assert.equal((await find("输入追问…")).value, "Next draft")
      console.log("PASS interrupted promotion resumed in place, no extra generation and draft retained")

      fault = { mode: "before", matches: sidePrompt }
      await click("发送")
      await find("暂未找到这条消息。请核对原文，再决定是否重试。")
      await click("核对追问结果")
      await click("放弃重试")
      await find("发送", true)
      assert.equal((await find("输入追问…")).value, "Next draft")
      assert.equal(requests.length, count)
      await click("发送")
      await find("合入主会话", true)
      const next = (await request("GET", "/api/session")).data.find(s => s.fork?.sessionID === main.id && s.id !== side.id)
      assert.ok(next)
      const answer = (await messages(next.id)).find(m => m.type === "assistant")
      assert.ok(answer)
      assert.equal(requests.filter(r => r.messages.at(-1)?.content === "Next draft").length, 1)
      await click("合入主会话")
      fault = { mode: "before", matches: tag => tag === mainPrompt }
      await click("确认合入")
      await find("重试合入", true)
      const attempts = writes.length
      // While the retry page is open, simulate another client using the same source.
      await request("POST", `${root}/prompt`, {
        id: `msg_sidechat_${next.id}_${answer.id}`, text: "【来自侧边追问】\nOther edit", delivery: "queue",
      })
      await click("重试合入")
      await find("已收到另一版内容。下方版本未送达，请按需复制。")
      await click("知道了")
      await find("已合入")
      assert.equal(writes.length, attempts, "conflicting edit should not be posted")
      const accepted = await merges()
      assert.equal(accepted.length, 2)
      assert.match(accepted[0].text, /Other edit/)
      console.log("PASS abandon keeps the draft; conflicting late acceptance detected before retry")
    })
  } finally {
    proxy.closeAllConnections()
    proxy.close()
  }
}
