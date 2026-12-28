// afk-bot/afk.js
// Lightweight headless Minecraft AFK client (Mineflayer). No game window, no Java.
// Install once (in this folder):  npm install mineflayer
// Setup:                          cp .env.example .env   then fill in .env
// Run:                            node afk.js
//
// Terminal: anything you type is sent to the server (/bal, /is home, chat...)
// Local commands: !here (save AFK spot), !pos, !warp, !help, !quit

const mineflayer = require('mineflayer')
const readline = require('readline')
const fs = require('fs')
const path = require('path')

// ================= LOAD .env =================
// Tiny loader so there's no extra dependency. Format: KEY=value, # for comments.
const ENV_FILE = path.join(__dirname, '.env')
if (!fs.existsSync(ENV_FILE)) {
  console.error('No .env found. Copy .env.example to .env and fill it in.')
  process.exit(1)
}
for (const raw of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
  const line = raw.trim()
  if (!line || line.startsWith('#')) continue
  const eq = line.indexOf('=')
  if (eq === -1) continue
  const key = line.slice(0, eq).trim()
  let value = line.slice(eq + 1).trim()
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1)
  }
  if (!(key in process.env)) process.env[key] = value
}

function env (key, fallback) {
  const v = process.env[key]
  return v === undefined || v === '' ? fallback : v
}

function envCommands (key) {
  const raw = env(key, '[]')
  try {
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) throw new Error('not a list')
    return list.map((item) => ({ cmd: String(item.cmd), delay: Number(item.delay ?? 4) * 1000 }))
  } catch (err) {
    console.error(`${key} in .env is not valid JSON. Example: [{"cmd":"/is home","delay":3}]`)
    process.exit(1)
  }
}

// ================= SETTINGS (from .env) =================
const HOST = env('MC_HOST', 'localhost')
const PORT = Number(env('MC_PORT', 25565))
const EMAIL = env('MC_EMAIL', '')
const AUTH = env('MC_AUTH', 'microsoft')                 // 'microsoft' or 'offline'
const VERSION = env('MC_VERSION', 'auto') === 'auto' ? false : env('MC_VERSION')

const JOIN_COMMANDS = envCommands('JOIN_COMMANDS')       // run once after connecting
const WARP_COMMANDS = envCommands('WARP_COMMANDS')       // run to get back to the AFK spot

const CHECK_EVERY_MS = Number(env('CHECK_EVERY_SECONDS', 30)) * 1000
const MAX_DISTANCE = Number(env('MAX_DISTANCE', 6))
const ANTI_AFK = env('ANTI_AFK', 'false').toLowerCase() === 'true'
const RECONNECT_DELAYS_MS = env('RECONNECT_DELAYS_SECONDS', '10,30,60,120,300')
  .split(',').map((s) => Number(s.trim()) * 1000)

// Local files (not in .env, same for everyone)
const DATA_DIR = path.join(__dirname, 'data')
const SPOT_FILE = path.join(DATA_DIR, 'afk_spot.csv')
const LOG_FILE = path.join(DATA_DIR, 'events.csv')
const AUTH_CACHE = path.join(DATA_DIR, 'auth_cache')
// =========================================================

if (!EMAIL) {
  console.error('MC_EMAIL is empty in .env')
  process.exit(1)
}

fs.mkdirSync(DATA_DIR, { recursive: true })

let bot = null
let spot = loadSpot()
let busy = false
let quitting = false
let reconnectAttempt = 0
let reconnectTimer = null
let timers = []

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------- CSV helpers ----------
function csvCell (value) {
  const s = String(value ?? '')
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

function log (event, detail = '') {
  const p = bot && bot.entity ? bot.entity.position : null
  const dim = bot && bot.game ? bot.game.dimension : ''
  const row = [
    new Date().toISOString(), event,
    p ? p.x.toFixed(1) : '', p ? p.y.toFixed(1) : '', p ? p.z.toFixed(1) : '',
    dim, detail
  ]
  if (!fs.existsSync(LOG_FILE)) fs.writeFileSync(LOG_FILE, 'time,event,x,y,z,dimension,detail\n')
  fs.appendFileSync(LOG_FILE, row.map(csvCell).join(',') + '\n')
  console.log(`\x1b[90m[${event}] ${detail}\x1b[0m`)
}

function loadSpot () {
  if (!fs.existsSync(SPOT_FILE)) return null
  const lines = fs.readFileSync(SPOT_FILE, 'utf8').trim().split('\n')
  if (lines.length < 2) return null
  const [x, y, z, dimension] = lines[1].split(',')
  return { x: Number(x), y: Number(y), z: Number(z), dimension }
}

function saveSpot (s) {
  fs.writeFileSync(SPOT_FILE, `x,y,z,dimension\n${s.x},${s.y},${s.z},${s.dimension}\n`)
}

// ---------- Movement / commands ----------
async function runCommands (list) {
  for (const { cmd, delay } of list) {
    if (!bot || !bot.entity) return
    log('command', `${cmd} (then wait ${delay / 1000}s)`)
    bot.chat(cmd)
    await sleep(delay)
  }
}

function distanceToSpot () {
  if (!spot || !bot || !bot.entity) return null
  if (bot.game.dimension !== spot.dimension) return Infinity
  const p = bot.entity.position
  return Math.hypot(p.x - spot.x, p.y - spot.y, p.z - spot.z)
}

async function goToSpot (reason) {
  if (busy) return
  busy = true
  try {
    log('goto_spot', reason)
    await runCommands(WARP_COMMANDS)
    const d = distanceToSpot()
    if (d !== null && d > MAX_DISTANCE) {
      // Probably got sent to the hub, so rejoin first
      log('still_away', 'running join commands again')
      await runCommands([...JOIN_COMMANDS, ...WARP_COMMANDS])
    }
  } finally {
    busy = false
  }
}

function clearTimers () {
  timers.forEach((t) => clearInterval(t))
  timers = []
}

function startLoops () {
  clearTimers()

  // Watchdog: back to the spot after reboots, hub kicks, etc.
  timers.push(setInterval(() => {
    if (!bot || busy) return
    const d = distanceToSpot()
    if (d !== null && d > MAX_DISTANCE) {
      goToSpot(d === Infinity ? 'in another world' : `${d.toFixed(1)} blocks away`)
    }
  }, CHECK_EVERY_MS))

  if (ANTI_AFK) {
    timers.push(setInterval(() => {
      if (!bot || !bot.entity) return
      const yaw = bot.entity.yaw + (Math.random() - 0.5) * 0.6
      const pitch = (Math.random() - 0.5) * 0.4
      bot.look(yaw, pitch, false).catch(() => {})
    }, 45000))
  }
}

// ---------- Connection ----------
function scheduleReconnect () {
  if (reconnectTimer || quitting) return
  const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)]
  reconnectAttempt++
  log('reconnect_scheduled', `in ${delay / 1000}s`)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay)
}

function connect () {
  log('connecting', `${HOST}:${PORT}`)
  const me = mineflayer.createBot({
    host: HOST,
    port: PORT,
    username: EMAIL,
    auth: AUTH,                 // microsoft: first run prints a link + code to approve
    version: VERSION,
    profilesFolder: AUTH_CACHE  // login is cached here after the first time
  })
  bot = me
  let firstSpawn = true

  me.on('spawn', async () => {
    if (!firstSpawn) return     // server switches also fire spawn, watchdog handles those
    firstSpawn = false
    reconnectAttempt = 0
    log('spawned')
    await sleep(3000)
    busy = true
    try {
      await runCommands([...JOIN_COMMANDS, ...WARP_COMMANDS])
    } finally {
      busy = false
    }
    if (!spot) console.log('\nNo AFK spot saved yet. Stand where you want to AFK and type !here\n')
    startLoops()
  })

  me.on('message', (msg) => console.log(msg.toAnsi()))
  me.on('kicked', (reason) => log('kicked', typeof reason === 'string' ? reason : JSON.stringify(reason)))
  me.on('error', (err) => log('error', err.message))
  me.on('end', (reason) => {
    if (bot !== me) return
    log('disconnected', String(reason))
    clearTimers()
    bot = null
    scheduleReconnect()
  })
}

// ---------- Terminal input ----------
const rl = readline.createInterface({ input: process.stdin })

rl.on('line', (line) => {
  const text = line.trim()
  if (!text) return

  if (text === '!help') {
    console.log('!here  save current position as AFK spot\n!pos   show position and distance to spot\n!warp  go to AFK spot now\n!quit  disconnect and exit\nanything else is sent to the server')
  } else if (text === '!quit') {
    quitting = true
    log('quit')
    if (bot) bot.quit()
    setTimeout(() => process.exit(0), 500)
  } else if (!bot || !bot.entity) {
    console.log('Not connected right now')
  } else if (text === '!here') {
    const p = bot.entity.position
    spot = { x: +p.x.toFixed(1), y: +p.y.toFixed(1), z: +p.z.toFixed(1), dimension: bot.game.dimension }
    saveSpot(spot)
    log('spot_saved', `${spot.x} ${spot.y} ${spot.z} ${spot.dimension}`)
  } else if (text === '!pos') {
    const p = bot.entity.position
    const d = distanceToSpot()
    console.log(`pos ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)} (${bot.game.dimension})` +
      (d === null ? ', no spot saved' : `, ${d === Infinity ? 'other world' : d.toFixed(1) + ' blocks'} from spot`))
  } else if (text === '!warp') {
    goToSpot('manual')
  } else {
    bot.chat(text)
  }
})

connect()