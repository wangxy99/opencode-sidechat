import { test } from "node:test"
import assert from "node:assert/strict"
import { brief, excerpt, mergeKey, modelRef, readOnly, routeKey, sessions, switchModel, toLines } from "../gui/core.ts"
import { historyEntries } from "../gui/thread.ts"
import { languages, messages, resolveLanguage, translator } from "../gui/i18n.ts"

const main = { id: "ses_main", serverId: "local", directory: "/example/project" }
const side = { id: "ses_side", first: "msg_first", merged: [], original: null }
const info = { id: side.id, fork: { sessionID: main.id }, location: { directory: main.directory } }
const user = (id, text) => ({ type: "user", id, text })
const reply = (id, text) => ({
  type: "assistant", id, time: { completed: 123 },
  content: [{ type: "reasoning", text: "hidden" }, { type: "tool", name: "read" }, { type: "text", text }],
})
const first = user(side.first, "first")
const second = user("msg_again", "again")
const a = reply("msg_a", "A")
const b = reply("msg_b", "B")
const lines = toLines([first, a, { type: "idle" }, second, b])

test("desktop language follows locale tags and IDs with an English fallback", () => {
  for (const [id, tag, expected] of [
    ["en", "en-US", "en"], ["zh", "zh-CN", "zh"], ["zhs", "zh-Hans", "zh"],
    ["zht", "zh-Hant", "zht"], ["zht", "", "zht"], ["zh", "zh_TW", "zht"],
    ["zh", "zh-HK", "zht"], ["zh", "zh-MO", "zht"], ["ja", "ja-JP", "en"],
  ]) assert.equal(resolveLanguage({ id, tag }), expected)
  for (const [key, row] of Object.entries(messages)) {
    assert.equal(row.length, languages.length, key)
    assert.ok(row.every(item => item.trim()), key)
    assert.doesNotMatch(row[0], /\p{Script=Han}/u, key)
  }
})

test("locale changes affect labels, new summaries and excerpts without rewriting content", async () => {
  let language = "en"
  const t = translator(() => language)
  const requests = []
  const api = sessions(main, async (method, path, body) => {
    if (method === "GET") return { data: info }
    requests.push(body.prompt)
    return { data: { text: "answer" } }
  }, encodeURIComponent, t)
  assert.equal(excerpt(lines, b.id, "pair", t), "Q: again\n\nA: B")
  await api.summarize(side, "原文")
  assert.match(requests[0], /in English.*\n\n原文$/)
  language = "zht"
  assert.equal(t("merge"), "合併至主對話")
  assert.equal(excerpt(lines, b.id, "pair", t), "問：again\n\n答：B")
  await api.summarize(side, "原文")
  assert.match(requests[1], /繁體中文.*\n\n原文$/)
  language = "zh"
  assert.equal(t("merge"), "合入主会话")
  assert.equal(excerpt(lines, b.id, "answer", t), "B")
})

test("retries and receipts keep the confirmed marker across language changes and legacy upgrades", async () => {
  for (const marker of [undefined, "[From Sidechat]", "【來自側邊追問】"]) {
    const transfer = { key: "msg_a", text: "original", marker }
    const branch = { ...side, merged: [], transfer }
    const expected = (marker || "【来自侧边追问】") + "\noriginal"
    let accepted
    const api = sessions(main, async (method, path, body) => {
      if (path.endsWith("/inbox")) return { data: [accepted] }
      if (method === "GET") return { data: info }
      assert.equal(body.text, expected)
      assert.equal(body.delivery, "queue")
      accepted = { id: body.id, type: "user", sessionID: main.id, payload: { text: body.text } }
      return { data: accepted }
    }, encodeURIComponent, translator(() => marker ? "zh" : "en"))
    await api.merge(branch, transfer.key, transfer.text)
    assert.equal(await api.receipt(branch), "matched")
  }
})

test("bindings distinguish servers and sessions", () => {
  assert.notEqual(routeKey(main), routeKey({ ...main, serverId: "remote" }))
  assert.notEqual(routeKey(main), routeKey({ ...main, id: "ses_other" }))
})

test("history lists only the current main's branches and drafts, retaining the legacy entry", () => {
  const root = routeKey(main)
  const old = { side, draft: "", stamp: "old" }
  const newDraft = { draft: "new", stamp: "draft", updated: 9 }
  const other = { side: { ...side, id: "ses_other" }, draft: "", stamp: "two", updated: 8 }
  const records = {
    [root]: old,
    [root + "\nbranch"]: other,
    [root + "\ndraft"]: newDraft,
    [root + "\nblank"]: { draft: "  ", stamp: "" },
    [root + "suffix\nbranch"]: other,
    ["remote\n" + main.id + "\nbranch"]: other,
  }
  assert.deepEqual(historyEntries(records, root).map(([, item]) => item), [newDraft, other, old])
  assert.equal(records[root], old)
  assert.equal(brief("   你好\n  😀测试", 4), "你好 …")
})

test("source preview is anchored to the fork boundary, without a newer question or assistant text", async () => {
  const records = [second, { type: "idle", id: "idle" }, a, first]
  const fork = async (messageID, type) => sessions(main, async method => {
    if (method === "GET") return { data: records }
    return { data: { ...info, fork: { sessionID: main.id, boundary: { type, messageID } } } }
  }, encodeURIComponent).fork()
  const expected = { id: first.id, text: first.text, busy: false }
  assert.deepEqual((await fork(second.id, "before")).origin, expected)
  assert.deepEqual((await fork("idle", "through")).origin, expected)
  assert.equal((await fork("unknown", "through")).origin, undefined)
})

test("a new fork boundary is resolved once without taking a later question or repeating the fork", async () => {
  for (const offline of [false, true]) {
    let writes = 0
    const api = sessions(main, async method => {
      if (method === "POST") {
        writes++
        return { data: { ...info, fork: { sessionID: main.id, boundary: { type: "through", messageID: a.id } } } }
      }
      if (!writes) return { data: [first] }
      if (offline) throw new Error("offline")
      return { data: [second, { ...a, time: {} }, first] }
    }, encodeURIComponent)
    assert.deepEqual((await api.fork()).origin, offline ? undefined : { id: first.id, text: first.text, busy: true })
    assert.equal(writes, 1)
  }
})

test("long tool runs retrieve only the last question when absent from recent records", async () => {
  const api = sessions(main, async (method, path) => {
    if (method === "POST") {
      return { data: { ...info, fork: { sessionID: main.id, boundary: { type: "through", messageID: b.id } } } }
    }
    if (path.includes("type=user")) return { data: [first] }
    return { data: [{ ...b, time: {} }, a] }
  }, encodeURIComponent)
  assert.deepEqual((await api.fork()).origin, { id: first.id, text: first.text, busy: true })
})

test("read-only rules narrow wildcard grants and retain denials and prompt restrictions", () => {
  const rules = readOnly([
    { action: "*", resource: "*", effect: "allow" },
    { action: "re?d", resource: "*.env", effect: "deny" },
    { action: "edit", resource: "*", effect: "allow" },
  ], [{ action: "g*", resource: "private/**", effect: "ask" }])
  assert.deepEqual(rules[0], { action: "*", resource: "*", effect: "deny" })
  assert.deepEqual(rules.filter(r => r.effect === "allow").map(r => r.action), ["read", "grep", "glob"])
  assert.deepEqual(rules.slice(-3), [
    { action: "read", resource: "*.env", effect: "deny" },
    { action: "grep", resource: "private/**", effect: "deny" },
    { action: "glob", resource: "private/**", effect: "deny" },
  ])
  assert.deepEqual(readOnly([], null), [rules[0]])
})

test("all four merge scopes use visible text and the matching question only", () => {
  assert.equal(excerpt(lines, a.id, "answer"), "A")
  assert.equal(excerpt(lines, b.id, "pair"), "问：again\n\n答：B")
  const full = "问：first\n\n答：A\n\n问：again\n\n答：B"
  assert.equal(excerpt(lines, a.id, "all"), full)
  assert.equal(excerpt(lines, a.id, "summary"), full)
  assert.equal(mergeKey(lines, a.id, "answer"), mergeKey(lines, a.id, "pair"))
  assert.equal(mergeKey(lines, a.id, "all"), mergeKey(lines, b.id, "all"))
  assert.notEqual(mergeKey(lines.slice(0, 2), a.id, "all"), mergeKey(lines, a.id, "all"))
})

test("incomplete and aborted assistant messages cannot be submitted", () => {
  for (const partial of [{ ...b, time: {} }, { ...b, error: { message: "stopped" } }]) {
    const history = toLines([first, a, second, partial])
    assert.throws(() => excerpt(history, b.id, "answer"), /已完成/)
    assert.doesNotMatch(excerpt(history, a.id, "all"), /答：B/)
  }
})

test("no writes for stale, archived, mismatched or self-referencing sidechats", async () => {
  for (const data of [{ ...info, id: main.id }, { ...info, fork: undefined }, { ...info, time: { archived: 42 } }]) {
    const writes = []
    const api = sessions(main, async (method, path) => {
      if (method !== "GET") writes.push(path)
      return { data }
    }, encodeURIComponent)
    await assert.rejects(api.merge(side, a.id, "unsafe"), /来源/)
    await assert.rejects(api.interrupt(side), /来源/)
    await assert.rejects(api.promote(side, "title"), /来源/)
    await assert.rejects(api.archive({ ...side, id: main.id }), /标识/)
    assert.deepEqual(writes, [])
  }
})

test("cursor traversal stops at the first question, unknown boundary exposes no parent history", async () => {
  const api = sessions(main, async (_, path) => {
    if (path.endsWith(side.id)) return { data: info }
    if (path.endsWith("/inbox")) return { data: [{ type: "synthetic" }] }
    if (path.endsWith("/permission") || path.endsWith("/form")) return { data: [] }
    if (path.endsWith("/active")) return { data: { [main.id]: { type: "running" } } }
    if (path.endsWith("?cursor=x%2By")) return { data: [a, first, reply("old", "parent")] }
    return { data: [b, second], cursor: { next: "x+y" } }
  }, encodeURIComponent)
  assert.deepEqual(await api.history(side), { lines, busy: false, error: "", approval: undefined, question: false, runningAgent: undefined })
  assert.deepEqual((await api.history({ ...side, first: "msg_lost" })).lines, [])
})

test("a failed merge acknowledgement can be retried with the same id", async () => {
  const tries = []
  const branch = structuredClone(side)
  const api = sessions(main, async (method, path, body) => {
    if (method === "GET") return { data: info }
    assert.equal(path, "/api/session/ses_main/prompt")
    tries.push(body)
    if (tries.length === 1) throw new Error("timeout")
    return { data: { id: body.id, sessionID: main.id, type: "user", payload: { text: body.text } } }
  }, encodeURIComponent)
  await assert.rejects(api.merge(branch, a.id, "edited"), /timeout/)
  assert.deepEqual(branch.merged, [])
  await api.merge(branch, a.id, "edited")
  assert.deepEqual(tries[0], tries[1])
  assert.equal(tries[1].delivery, "queue")
  await assert.rejects(api.merge(branch, a.id, "edited"), /已经合入/)
  assert.equal(tries.length, 2)
})

test("promotion refuses to release the branch until permission restoration is verified", async () => {
  const api = sessions(main, async (method, _, body) => {
    if (method === "PATCH") assert.deepEqual(body, { title: "New", permissions: [] })
    else return { data: { ...info, permissions: readOnly([], null) } }
  }, encodeURIComponent)
  await assert.rejects(api.promote(side, " New "), /权限恢复/)
})

test("native promotion keeps current permissions; unrecognized legacy overrides are never removed", async () => {
  const data = { ...info, title: "old", permissions: [{ action: "edit", resource: "*", effect: "deny" }] }
  const api = sessions(main, async (method, path, body) => {
    if (path.startsWith("/api/agent?")) return { data: [] }
    if (method === "PATCH") {
      assert.deepEqual(body, { title: "New" })
      data.title = body.title
    }
    return { data }
  }, encodeURIComponent)
  await assert.rejects(api.promote(side, "New"), /权限/)
  assert.equal(data.title, "old")
  await api.promote({ ...side, native: true }, "New")
  assert.equal(data.title, "New")
})

test("retries retain the confirmed settings and legacy retries keep their old model and restrictions", async () => {
  for (const legacy of [true, false]) {
    const model = { providerID: "fixture", id: "old", variant: "high" }
    const choice = { agent: "build", model }
    const pending = { id: first.id, text: first.text, choice: legacy ? undefined : choice }
    const branch = { ...side, native: !legacy, pending }
    const data = { ...info, agent: "build", model, permissions: legacy ? readOnly([], null) : [] }
    const writes = []
    const api = sessions(main, async (method, path, body) => {
      if (path.startsWith("/api/model?")) return { data: [{ ...model, variants: [{ id: "high" }] }] }
      if (path.startsWith("/api/agent?")) return { data: ["build", "plan"].map(id => ({ id, mode: "primary" })) }
      if (path.endsWith("/active")) return { data: {} }
      if (method === "GET") return { data }
      writes.push([path, body])
      return { data: { id: first.id, sessionID: side.id, type: "user", payload: { text: first.text } } }
    }, encodeURIComponent)
    await api.prompt(branch, first.id, first.text, undefined, { agent: "plan", model: { ...model, id: "different" } })
    assert.equal(branch.native, !legacy)
    assert.deepEqual(writes, [[`/api/session/${side.id}/prompt`, { id: first.id, text: first.text, delivery: "steer" }]])
  }
})

test("a missing Plan agent must never silently run Build", async () => {
  const writes = []
  const api = sessions(main, async (method, path, body) => {
    if (method === "GET") return { data: path.startsWith("/api/agent?") ? [] : info }
    writes.push([method, path, body.permissions])
  }, encodeURIComponent)
  await assert.rejects(api.prompt(side, "msg_retry", "question", () => assert.fail("marked as pending")), /模式/)
  assert.deepEqual(writes, [])
})

test("switching models retains compatible effort and drops unsupported variants and provider metadata", () => {
  const current = { providerID: "a", id: "code", variant: "high" }
  const next = { providerID: "b", id: "code", name: "Code", headers: {}, variants: ["low", "high"] }
  assert.deepEqual(switchModel(next, current), { ...current, providerID: "b" })
  const basic = { providerID: "b", id: "code" }
  assert.deepEqual(switchModel({ ...next, variants: [] }, current), basic)
  assert.deepEqual(modelRef(next, "default"), basic)
})

test("refuse changed permissions, stale models and unconfirmed mode changes without sending", async () => {
  for (const problem of ["rules", "model", "agent"]) {
    const writes = []
    const api = sessions(main, async (method, path) => {
      if (method !== "GET") return writes.push(path)
      if (path.startsWith("/api/agent?")) return { data: [{ id: "plan", mode: "primary" }] }
      if (path.startsWith("/api/model?")) return { data: [{ providerID: "b", id: "code", enabled: false }] }
      if (path.endsWith("/active")) return { data: {} }
      return { data: { ...info, agent: "build", permissions: problem === "rules" ? readOnly([], null) : [] } }
    }, encodeURIComponent)
    await assert.rejects(api.prompt({ ...side, native: true }, "msg_retry", "question",
      () => assert.fail("marked as pending"), { agent: "plan", model: problem === "model" ? { providerID: "b", id: "code" } : undefined }),
      /权限|未能确认|不可用/)
    assert.deepEqual(writes, problem === "agent" ? ["/api/session/ses_side/agent"] : [])
  }
})

test("only an unchanged permission request in this fork may be approved", async () => {
  const approval = { id: "per_one", sessionID: side.id, action: "edit", resources: ["one"] }
  const writes = []
  const api = sessions(main, async (method, path, body) => {
    if (method !== "GET") return writes.push([path, body])
    return { data: path.endsWith("/permission") ? [approval] : info }
  }, encodeURIComponent)
  for (const change of [{ sessionID: main.id }, { id: "per_other" }, { resources: ["two"] }]) {
    await assert.rejects(api.decide(side, { ...approval, ...change }, "once"), /失效/)
  }
  await api.decide(side, approval, "reject")
  assert.deepEqual(writes, [["/api/session/ses_side/permission/per_one/reply", { decision: "reject" }]])
})

test("delivery check reads the correct queue before history and compares the exact confirmed edit", async () => {
  for (const merge of [true, false]) {
    const branch = merge ? { ...side, transfer: { key: a.id, text: "edited" } } :
      { ...side, pending: { id: first.id, text: first.text } }
    const sessionID = merge ? main.id : side.id
    const id = merge ? `msg_sidechat_${side.id}_${a.id}` : first.id
    const text = merge ? "【来自侧边追问】\nedited" : first.text
    const inbox = [{ id, type: "user", sessionID, payload: { text } }]
    let historyReads = 0
    const history = user(id, text)
    const api = sessions(main, async (method, path) => {
      assert.equal(method, "GET")
      if (path === `/api/session/${sessionID}/inbox`) return { data: inbox }
      assert.equal(path, `/api/session/${sessionID}/message/${id}`)
      historyReads++
      return { data: history }
    }, encodeURIComponent)
    assert.equal(await api.receipt(branch), "matched")
    inbox[0].payload.text = "different"
    assert.equal(await api.receipt(branch), "conflict")
    assert.equal(historyReads, 0)
    inbox.length = 0
    assert.equal(await api.receipt(branch), "matched")
    history.text = "other"
    assert.equal(await api.receipt(branch), "conflict")
    assert.equal(historyReads, 2)
  }
})

test("offline or deleted sessions never count as proof a prompt was not delivered", async () => {
  const branch = { ...side, pending: { id: first.id, text: first.text } }
  for (const code of ["SessionNotFoundError", "Timeout", "MessageNotFoundError"]) {
    const api = sessions(main, async (_, path) => {
      if (path.endsWith("/inbox")) return { data: [] }
      throw Object.assign(new Error(code), { code })
    }, encodeURIComponent)
    if (code === "MessageNotFoundError") assert.equal(await api.receipt(branch), "missing")
    else await assert.rejects(api.receipt(branch), new RegExp(code))
  }
})

test("an acknowledgement of older content cannot report the latest edit as delivered", async () => {
  const branch = { ...side, merged: [], transfer: { key: a.id, text: "confirmed" } }
  const api = sessions(main, async (method, _, body) => {
    if (method === "GET") return { data: info }
    return { data: { id: body.id, sessionID: main.id, type: "user", payload: { text: "older" } } }
  }, encodeURIComponent)
  await assert.rejects(api.merge(branch, a.id, "changed"), /先核对/)
  await assert.rejects(api.merge(branch, a.id, "confirmed"), /另一版/)
  assert.deepEqual(branch.merged, [])
})

test("promotion checks the title and skips a second write after an interrupted success", async () => {
  const data = { ...info, permissions: [], title: "old" }
  let writes = 0
  const api = sessions(main, async method => {
    if (method === "PATCH") writes++
    return { data }
  }, encodeURIComponent)
  await assert.rejects(api.promote(side, "New"), /标题/)
  data.title = "New"
  await api.promote(side, "New")
  assert.equal(writes, 1)
})
