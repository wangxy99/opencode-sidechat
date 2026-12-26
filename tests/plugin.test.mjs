import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"

const root = fileURLToPath(new URL("../", import.meta.url))
const name = "opencode-sidechat"

function setup(t) {
  const output = join(root, ".test-output")
  mkdirSync(output, { recursive: true })
  const config = mkdtempSync(join(output, "临时配置 plugin-"))
  t.after(() => rmSync(config, { recursive: true, force: true }))
  const target = join(config, "plugins", name)
  const run = (action, success = true) => {
    const result = spawnSync(process.execPath, ["scripts/plugin.mjs", action], {
      cwd: root, env: { ...process.env, OPENCODE_CONFIG_DIR: config }, encoding: "utf8",
    })
    assert.equal(result.status, success ? 0 : 1, result.stderr || result.stdout)
    return result.stdout + result.stderr
  }
  return { target, config, run }
}

test("local installer is idempotent; update and uninstall preserve recoverable copies", t => {
  const { config, target, run } = setup(t)
  const settings = join(config, "opencode.jsonc")
  const backup = join(config, ".sidechat-backups")
  writeFileSync(settings, "// existing settings")
  assert.match(run("status"), /未安装/)
  run("update", false)
  assert.ok(!existsSync(target))
  run("install")
  run("install")
  assert.match(run("status"), /与源码一致/)
  assert.ok(!existsSync(backup))
  const modified = join(target, "init.ts")
  writeFileSync(modified, "// modified")
  run("install", false)
  assert.equal(readFileSync(modified, "utf8"), "// modified")
  run("update")
  const [previous] = readdirSync(backup)
  assert.equal(readFileSync(join(backup, previous, name, "init.ts"), "utf8"), "// modified")
  for (const file of readdirSync(target)) {
    assert.deepEqual(readFileSync(join(target, file)), readFileSync(join(root, "gui", file)))
  }
  run("uninstall")
  run("uninstall")
  assert.ok(!existsSync(target))
  assert.equal(readdirSync(backup).length, 2)
  assert.equal(readFileSync(settings, "utf8"), "// existing settings")
})

test("local installer refuses foreign plugins and directories containing extra files", t => {
  const { target, run } = setup(t)
  run("install")
  const manifest = join(target, "plugin.toml")
  writeFileSync(manifest, 'id = "other-plugin"\nversion = "1.0.0"\n')
  for (const action of ["install", "update", "uninstall"]) assert.match(run(action, false), /身份/)
  writeFileSync(join(target, "notes.txt"), "keep")
  for (const action of ["install", "update", "uninstall"]) assert.match(run(action, false), /文件清单/)
  assert.equal(readFileSync(join(target, "notes.txt"), "utf8"), "keep")
})

test("updates five-file v0.1 installations without accepting incomplete new releases", t => {
  const { target, run } = setup(t)
  run("install")
  const manifest = join(target, "plugin.toml")
  const catalog = join(target, "i18n.ts")
  renameSync(catalog, join(target, "..", "old-catalog.ts"))
  assert.match(run("update", false), /文件清单/)
  writeFileSync(manifest, 'id = "opencode-sidechat"\nversion = "0.1.2"\n')
  run("update")
  assert.ok(existsSync(catalog))
  assert.match(run("status"), /与源码一致/)
})
