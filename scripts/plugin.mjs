// Manage only this plugin's source folder. No control over the app, service,
// user settings, approvals or chat data is necessary.
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { homedir } from "node:os"
import { fileURLToPath } from "node:url"

const id = "opencode-sidechat"
const legacyFiles = ["plugin.toml", "init.ts", "core.ts", "thread.ts", "panel.ts"]
const files = [...legacyFiles, "i18n.ts"]
const source = fileURLToPath(new URL("../gui/", import.meta.url))
const config = process.env.OPENCODE_CONFIG_DIR || join(homedir(), ".config", "opencode")
const plugins = join(config, "plugins")
const target = join(plugins, id)
const stat = path => lstatSync(path, { throwIfNoEntry: false })

function version(path) {
  if (!stat(path)?.isDirectory()) throw new Error(`拒绝使用链接或非目录：${path}`)
  const entries = readdirSync(path, { withFileTypes: true })
  if (!entries.some(f => f.name === "plugin.toml") || entries.some(f => !f.isFile() || !files.includes(f.name))) {
    throw new Error(`文件清单不符，请手动检查：${path}`)
  }
  const manifest = readFileSync(join(path, "plugin.toml"), "utf8")
  const release = manifest.match(/^version\s*=\s*"([\d.]+)"\s*$/m)?.[1]
  if (!release || !/^id\s*=\s*"opencode-sidechat"\s*$/m.test(manifest)) {
    throw new Error(`无法确认插件身份：${path}`)
  }
  const expected = path !== source && /^0\.1\.[012]$/.test(release) ? legacyFiles : files
  if (entries.length !== expected.length || entries.some(f => !expected.includes(f.name))) {
    throw new Error(`文件清单不符，请手动检查：${path}`)
  }
  return release
}

function matchesSource(path) {
  return files.every(file => readFileSync(join(path, file)).equals(readFileSync(join(source, file))))
}

function manage(action) {
  if (!["status", "install", "update", "uninstall"].includes(action)) throw new Error("未知操作")
  if (!isAbsolute(config)) throw new Error("OPENCODE_CONFIG_DIR 必须是绝对路径。")
  if (stat(plugins) && !stat(plugins).isDirectory()) throw new Error("plugins 目录为链接或非目录，请手动检查。")
  const release = version(source)
  console.log(`源码 v${release} · ${target}`)
  const present = !!stat(target)
  if (present) {
    const current = version(target)
    const same = current === release && matchesSource(target)
    console.log(`已安装 v${current}，文件${same ? "与源码一致" : "与源码不同"}。`)
    if (action === "status" || (same && action !== "uninstall")) return
    if (action === "install") throw new Error("已存在不同版本。确认需要备份并覆盖后，请运行 npm.cmd run plugin:update。")
  } else {
    if (action === "status" || action === "uninstall") return console.log("该目录未安装。")
    if (action === "update") throw new Error("尚未安装，请先运行 npm.cmd run plugin:install。")
  }

  mkdirSync(plugins, { recursive: true })
  const backups = join(config, ".sidechat-backups")
  if (present) {
    if (stat(backups) && !stat(backups).isDirectory()) throw new Error("备份位置不可用。")
    mkdirSync(backups, { recursive: true })
  }
  // Keep staging and backups outside the directory scanned for GUI plugins.
  const stage = mkdtempSync(join(config, ".sidechat-stage-"))
  let previous
  try {
    if (action !== "uninstall") {
      for (const file of files) copyFileSync(join(source, file), join(stage, file))
      if (version(stage) !== release || !matchesSource(stage)) throw new Error("复制校验失败。")
    }
    if (present) {
      previous = join(mkdtempSync(join(backups, `${Date.now()}-`)), id)
      renameSync(target, previous)
      console.log("原插件备份：" + previous)
    }
    if (action === "uninstall") return console.log("已移出插件目录。会话历史和权限未更改。")
    try {
      renameSync(stage, target)
    } catch (error) {
      if (previous && !stat(target)) renameSync(previous, target)
      throw error
    }
    console.log("文件安装完成。请在桌面端核对来源并授权 server-write。")
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

try {
  manage(process.argv[2])
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
