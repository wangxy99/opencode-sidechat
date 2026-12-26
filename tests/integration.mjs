import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { isolated } from "./server.mjs"
import { excerpt, sessions } from "../gui/core.ts"

async function until(get, description) {
  for (let i = 0; i < 100; i++) {
    const result = await get()
    if (result) return result
    await delay(100)
  }
  throw new Error(`Timed out: ${description}`)
}

await isolated(async ({ request, cwd, requests }) => {
  const { data: main } = await request("POST", "/api/session", {
    location: { directory: cwd }, title: "Test", agent: "build", model: { providerID: "fixture", id: "demo" },
  })
  const api = sessions({ ...main, directory: cwd, serverId: "test" }, request, encodeURIComponent)
  const root = "/api/session/" + main.id
  const active = async id => !!(await request("GET", "/api/session/active")).data[id]
  const messages = async () => (await request("GET", root + "/message?order=desc&limit=50")).data
  await assert.rejects(api.fork(), /主会话/)
  const original = [{ action: "read", resource: "*.secret", effect: "deny" },
    { action: "edit", resource: "*", effect: "ask" }]
  await request("PATCH", root, { permissions: original })
  await request("POST", root + "/prompt", { text: "SLOW main context" })
  await until(() => requests.some(r => r.stream && r.messages.at(-1)?.content === "SLOW main context"), "main model call")
  const side = await api.fork()
  assert.equal(side.origin?.text, "SLOW main context")
  assert.equal(side.origin?.busy, true)
  const sidePath = "/api/session/" + side.id
  assert.deepEqual(side.original, original)
  side.first = "msg_side_first"
  await api.prompt(side, side.first, "side question")
  const completed = async () => {
    const h = await api.history(side)
    return !h.busy && h.lines.at(-1)?.role === "assistant" && h
  }
  const first = await until(completed, "first side reply")
  assert.equal(first.lines.length, 2)
  assert.equal(first.lines[0].text, "side question")
  assert.ok(first.lines[1].done)
  assert.ok(await active(main.id), "main kept running during side question")
  const sideRequest = requests.find(r => r.messages.at(-1).content === "side question")
  assert.ok(sideRequest.messages.some(m => m.role === "user" && JSON.stringify(m.content).includes("SLOW main context")),
    "sidechat inherited the main question")
  assert.equal((await request("GET", sidePath)).data.agent, "plan")
  assert.ok(sideRequest.tools.some(t => t.function.name === "shell"))
  assert.ok(!(await messages()).some(m => m.text === "side question"))
  const edited = "edited result"
  const key = first.lines[1].id
  const savedBeforeAck = structuredClone(side)
  const waiting = { ...savedBeforeAck, transfer: { key, text: edited } }
  assert.equal(await api.receipt(waiting), "missing")
  await api.merge(side, key, edited)
  assert.equal(await api.receipt(waiting), "matched", "accepted into the busy main session's queue")
  await assert.rejects(api.merge(side, key, edited), /已经合入/)
  await api.merge(savedBeforeAck, key, edited)
  const queued = (await request("GET", root + "/inbox")).data.filter(m => m.type === "user")
  assert.equal(queued.length, 1)
  assert.equal(queued[0].delivery, "queue")
  assert.match(queued[0].payload.text, /edited result/)
  await until(async () => !(await active(main.id)) && (await messages()).filter(m => m.type === "user").length === 2, "queue drained")
  assert.equal((await messages()).filter(m => m.text?.includes(edited)).length, 1)
  assert.equal(await api.receipt(waiting), "matched", "message moved from queue to history")
  assert.equal(await api.receipt({ ...waiting, transfer: { key, text: "a later edit" } }), "conflict")
  console.log("PASS parallel fork, inherited context, native Plan, queued merge, retry")

  const alternate = { id: "alternate", providerID: "fixture", variant: "high" }
  await api.prompt(side, "msg_side_second", "follow-up", undefined, { agent: "build", model: alternate })
  const second = await until(async () => {
    const h = await completed()
    return h && h.lines.length === 4 && h
  }, "second reply")
  const build = (await request("GET", sidePath)).data
  assert.deepEqual(build.model, alternate)
  assert.equal(build.agent, "build")
  assert.deepEqual(build.permissions, original)
  const actual = requests.find(r => r.stream && r.messages.at(-1)?.content === "follow-up")
  assert.equal(actual.model, "alternate")
  assert.equal(actual.reasoning_effort, "high")
  const unchanged = (await request("GET", root)).data
  assert.equal(unchanged.model.id, "demo")
  assert.deepEqual(unchanged.permissions, original)
  assert.equal(unchanged.agent, "build")
  await assert.rejects(api.prompt(side, "msg_invalid", "no", undefined,
    { agent: "plan", model: { ...alternate, variant: "invalid" } }), /不可用/)
  console.log("PASS Build, alternate model, high effort on provider wire and unchanged main")
  const transcript = excerpt(second.lines, key, "all")
  assert.ok(transcript.includes("follow-up") && !transcript.includes("main context"))
  assert.ok(await api.summarize(side, transcript))
  assert.deepEqual((await api.history(side)).lines, second.lines)
  await api.prompt(side, "msg_side_stop", "SLOW side", undefined, { agent: "plan", model: { id: "demo", providerID: "fixture" } })
  await until(() => requests.some(r => r.messages.at(-1).content === "SLOW side"), "slow side call")
  await api.interrupt(side)
  const reverted = (await request("GET", sidePath)).data
  assert.equal(reverted.agent, "plan")
  assert.equal(reverted.model.variant, "default")
  await until(async () => !(await active(side.id)), "side stopped")
  assert.equal((await request("GET", sidePath)).data.outcome, "interrupted")
  const calls = requests.length
  await api.promote(side, "Promoted")
  const promoted = (await request("GET", sidePath)).data
  assert.equal(promoted.title, "Promoted")
  assert.deepEqual(promoted.permissions, original)
  assert.equal(promoted.id, side.id)
  assert.equal(requests.length, calls)
  assert.ok((await api.history(side)).lines.some(m => m.text === "follow-up"))
  const next = await api.fork()
  assert.match(next.origin?.text, /edited result/)
  assert.equal(next.origin?.busy, false)
  assert.notEqual(next.id, side.id)
  next.first = "msg_side_write"
  await api.prompt(next, next.first, "Write fixture file", undefined, { agent: "build", model: alternate })
  const file = join(cwd, "fixture.txt")
  const approval = await until(async () => (await api.history(next)).approval, "write permission")
  assert.equal(approval.action, "edit")
  assert.ok(approval.resources.some(p => p.endsWith("fixture.txt")))
  assert.equal(existsSync(file), false)
  await api.decide(next, approval, "once")
  await until(async () => !(await api.history(next)).busy, "approved write")
  assert.equal(readFileSync(file, "utf8").trim(), "approved")
  const formPath = `/api/session/${next.id}/form`
  const form = await request("POST", formPath, { title: "Check", fields: [{ key: "ok", type: "boolean" }] })
  assert.equal((await api.history(next)).question, true)
  await request("POST", `${formPath}/${form.data.id}/reply`, { answer: { ok: true } })
  assert.equal((await api.history(next)).question, false)
  console.log("PASS native Build write in temporary workspace after approval, pending form detection")
  await api.archive(next)
  assert.ok((await request("GET", "/api/session/" + next.id)).data.time.archived)
  console.log("PASS follow-up, transcript boundary, transient summary, interrupt, promotion, re-fork, archive")
})
