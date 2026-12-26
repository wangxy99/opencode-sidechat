// Real, isolated OpenCode server. Only the model backend is a local fixture.
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { once } from "node:events"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, globSync, readFileSync, copyFileSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import assert from "node:assert/strict"

async function listen(server) {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return server.address().port
}

export async function isolated(run, plugin) {
  const cli = process.argv[2]
  if (!cli) throw new Error("Provide the full path to the OpenCode V2 CLI")
  const requests = []
  const model = createServer(async (req, res) => {
    let input = ""
    for await (const chunk of req) input += chunk
    const request = JSON.parse(input)
    requests.push(request)
    const last = request.messages?.at(-1)?.content
    const text = "Test reply: " + JSON.stringify(last).slice(0, 100)
    const base = { id: "chatcmpl-test", model: "demo", created: 1 }
    const usage = { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 }
    if (!request.stream) {
      res.setHeader("Content-Type", "application/json")
      res.end(JSON.stringify({ ...base, object: "chat.completion", usage,
        choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] }))
      return
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    function emit(delta, finish_reason = null) {
      const chunk = { ...base, object: "chat.completion.chunk",
        choices: [{ index: 0, delta, finish_reason }], ...(finish_reason && { usage }) }
      res.write(`data: ${JSON.stringify(chunk)}\n\n`)
    }
    if (last === "Write fixture file" && request.messages.at(-1).role === "user") {
      emit({ role: "assistant", tool_calls: [{ index: 0, id: "call_fixture", type: "function",
        function: { name: "write", arguments: JSON.stringify({ path: "fixture.txt", content: "approved" }) } }] })
      emit({}, "tool_calls")
      res.end("data: [DONE]\n\n")
      return
    }
    emit({ role: "assistant", content: text.slice(0, 5) })
    if (JSON.stringify(last).includes("SLOW")) await delay(1800)
    emit({ content: text.slice(5) })
    emit({}, "stop")
    res.end("data: [DONE]\n\n")
  })
  const mockPort = await listen(model)
  const probe = createServer()
  const port = await listen(probe)
  probe.close()
  const tmp = join(tmpdir(), "opencode")
  mkdirSync(tmp, { recursive: true })
  const dir = mkdtempSync(join(tmp, "sidechat-"))
  const cwd = join(dir, "project")
  mkdirSync(cwd)
  const config = {
    model: "fixture/demo",
    providers: { fixture: { name: "Fixture", env: ["FIXTURE_KEY"],
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: `http://127.0.0.1:${mockPort}/v1` }, models: {
        demo: { name: "Demo" }, alternate: { name: "Alternate" },
      } } }
  }
  writeFileSync(join(cwd, "opencode.json"), JSON.stringify(config))
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|systemroot|comspec|windir|pathext|temp|tmp|programfiles.*|systemdrive|os|lang)$/i.test(key))),
    HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir, TMPDIR: dir,
    APPDATA: join(dir, "roaming"), LOCALAPPDATA: join(dir, "local"),
    XDG_CONFIG_HOME: join(dir, "config"), XDG_CACHE_HOME: join(dir, "cache"),
    XDG_STATE_HOME: join(dir, "state"), XDG_DATA_HOME: join(dir, "data"),
    OPENCODE_DISABLE_MODELS_FETCH: "1", FIXTURE_KEY: "test" }
  function installPlugin(folder) {
    const target = join(dir, ".config", "opencode", "plugins", "opencode-sidechat")
    mkdirSync(target, { recursive: true })
    for (const file of readdirSync(folder)) copyFileSync(join(folder, file), join(target, file))
  }
  if (plugin) installPlugin(plugin)
  let proc
  let url = `http://127.0.0.1:${port}`
  const headers = { "Content-Type": "application/json" }
  async function request(method, path, body) {
    const res = await fetch(url + path, { method, headers,
      body: JSON.stringify(body), signal: AbortSignal.timeout(12000) })
    const text = await res.text()
    if (!res.ok) {
      const code = res.status === 404 && JSON.parse(text)._tag
      throw Object.assign(new Error(`${method} ${new URL(path, url).pathname} HTTP ${res.status}`), { code })
    }
    return text && JSON.parse(text)
  }
  async function stop() {
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
    const exit = once(proc, "exit")
    proc.kill()
    await exit
  }
  async function start() {
    proc = spawn(cli, ["serve", "--service", "--hostname", "127.0.0.1", "--port", String(port)], { env, cwd, windowsHide: true })
    // Service diagnostics may contain credentials or absolute profile paths.
    proc.stderr.resume()
    proc.stdout.resume()
    let info
    for (let i = 0; i < 120 && !info; i++) {
      try {
        const file = globSync("**/service.json", { cwd: dir })[0]
        if (!file) throw new Error("No sandbox registration")
        const registration = JSON.parse(readFileSync(join(dir, file), "utf8"))
        assert.equal(registration.pid, proc.pid)
        if (registration.url) url = registration.url
        headers.Authorization = "Basic " + Buffer.from("opencode:" + registration.password).toString("base64")
        info = await request("GET", "/api/info")
      }
      catch {
        if (proc.exitCode !== null) throw new Error(`Sandbox CLI exited with code ${proc.exitCode}`)
        if (i === 119) throw new Error("Sandbox CLI did not provide a valid service registration in time")
        await delay(100)
      }
    }
    assert.equal(info.pid, proc.pid)
    assert.ok(info.paths.tmp.startsWith(dir))
    assert.equal(new URL(url).hostname, "127.0.0.1")
    return info
  }
  const desktopEnv = { ...env, RUNE_DIRS_ROOT: join(dir, "rune") }
  async function restart() {
    await stop()
    const info = await start()
    desktopEnv.OPENCODE_SERVER_PASSWORD = Buffer.from(headers.Authorization.slice(6), "base64").toString().slice("opencode:".length)
    return info
  }
  try {
    const info = await restart()
    assert.equal((await request("GET", "/api/session")).data.length, 0)
    console.log("OpenCode", info.version)
    await run({ request, cwd, requests, get url() { return url }, desktopEnv, restart, installPlugin })
  } finally {
    await stop()
    model.closeAllConnections()
    model.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
