// afk-bot/vote.js
// Vote helper: opens each vote page that is ready in your normal, already running browser,
// one at a time, with your username on the clipboard. You do the captcha and click Vote.
// Setup: set VOTE_USERNAME in .env
// Run:   node vote.js           vote on everything that is ready
//        node vote.js status    show what is ready and when the rest is
// To get reminders while the AFK bot runs, use main.js instead.

const { execFile } = require('child_process')
const { parseEnv } = require('util')
const readline = require('readline')
const fs = require('fs')
const path = require('path')

// Changing a site? Update extension/manifest.json too, that is where the autofill runs.
const SITES = [
  { name: 'curseforge', url: 'https://www.curseforge.com/servers/minecraft/game/complex-gaming/vote' },
  { name: 'minecraftservers.org', url: 'https://minecraftservers.org/vote/467177' },
  { name: 'topminecraftservers', url: 'https://topminecraftservers.org/vote/2515' },
  { name: 'minecraft-server-list', url: 'https://minecraft-server-list.com/server/411920/#vote' },
  { name: 'minecraft-mp', url: 'https://minecraft-mp.com/server/179012/vote/' },
  { name: 'minecraftpocket-servers', url: 'https://minecraftpocket-servers.com/server/120962/vote/' },
  { name: 'cobblemon.tools', url: 'https://cobblemon.tools/servers/complex-cobblemon/vote' },
  { name: 'minerank', url: 'https://www.minerank.com/complex-gaming-1-21/vote' }
]

// ================= SETTINGS (from .env) =================
const ENV_FILE = path.join(__dirname, '.env')
const fileEnv = fs.existsSync(ENV_FILE) ? parseEnv(fs.readFileSync(ENV_FILE, 'utf8')) : {}
const env = (key, fallback) => process.env[key] || fileEnv[key] || fallback

const USERNAME = env('VOTE_USERNAME', '')
const BROWSER = env('VOTE_BROWSER', 'Google Chrome')
const COOLDOWN_MS = Number(env('VOTE_COOLDOWN_HOURS', 24)) * 3600 * 1000
const REMIND_EVERY_MS = Number(env('VOTE_REMIND_EVERY_MINUTES', 120)) * 60 * 1000

const DATA_DIR = path.join(__dirname, 'data')
const VOTES_FILE = path.join(DATA_DIR, 'votes.csv')      // time,site
// =========================================================

const HELP = '!vote    start voting on every site that is ready\n' +
  '!votes   show which sites are ready\n' +
  'while voting: Enter = I voted, !skip = next site without voting, !stop = stop for now'

// ---------- Vote history ----------
function lastVotes () {
  const last = {}
  if (!fs.existsSync(VOTES_FILE)) return last
  for (const line of fs.readFileSync(VOTES_FILE, 'utf8').trim().split('\n').slice(1)) {
    const [time, site] = line.split(',')
    last[site] = Date.parse(time)
  }
  return last
}

function saveVote (site) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  if (!fs.existsSync(VOTES_FILE)) fs.writeFileSync(VOTES_FILE, 'time,site\n')
  fs.appendFileSync(VOTES_FILE, `${new Date().toISOString()},${site.name}\n`)
}

// Every site with the time it is ready again (0 = never voted)
function schedule () {
  const last = lastVotes()
  return SITES.map((site) => ({ site, readyAt: last[site.name] ? last[site.name] + COOLDOWN_MS : 0 }))
}

const readySites = () => schedule().filter((s) => s.readyAt <= Date.now()).map((s) => s.site)

function printStatus () {
  for (const { site, readyAt } of schedule()) {
    const left = Math.ceil((readyAt - Date.now()) / 60000)
    const text = left <= 0 ? 'ready' : `in ${Math.floor(left / 60)}h ${left % 60}m`
    console.log(`  ${site.name.padEnd(25)} ${text}`)
  }
}

// ---------- macOS helpers ----------
function copyUsername () {
  const child = execFile('pbcopy', (err) => {
    if (err) console.log(`Could not copy your username, type it yourself: ${USERNAME}`)
  })
  child.stdin.on('error', () => {})
  child.stdin.end(USERNAME)
}

function openTab (url) {
  execFile('open', ['-a', BROWSER, url], (err) => {
    if (err) console.log(`Could not open ${BROWSER}, open this yourself: ${url}`)
  })
}

function notify (text) {
  execFile('osascript', ['-e', `display notification "${text}" with title "Minecraft votes" sound name "Glass"`], () => {})
  console.log(`\n\x1b[33m[votes] ${text}\x1b[0m\n`)
}

// ---------- Voting round ----------
let queue = []       // sites left in this round, queue[0] is the open one
let voted = 0
let total = 0
let onFinished = () => {}

function showCurrent () {
  const site = queue[0]
  copyUsername()
  openTab(site.url)
  console.log(`\n\x1b[36m[${total - queue.length + 1}/${total}] ${site.name}\x1b[0m  check your username (Cmd+V if it is empty), do the captcha, click Vote`)
  console.log('Enter = I voted, !skip = next, !stop = stop for now')
}

function next () {
  queue.shift()
  if (queue.length) showCurrent()
  else finish()
}

function finish () {
  queue = []
  console.log(`\nVoted on ${voted} of ${total} sites.`)
  onFinished()
}

function startRound () {
  if (queue.length) return showCurrent()
  queue = readySites()
  voted = 0
  total = queue.length
  if (total) return showCurrent()
  console.log('Nothing is ready yet:')
  printStatus()
  onFinished()
}

// Returns true if the line was for the voter, false if someone else should handle it
function handleLine (line) {
  const text = line.trim()
  if (text === '!vote') startRound()
  else if (text === '!votes') printStatus()
  else if (!queue.length) return false
  else if (text === '') {
    saveVote(queue[0])
    voted++
    next()
  } else if (text === '!skip') next()
  else if (text === '!stop') finish()
  else return false
  return true
}

// Reminds once every site is ready, so you do them in one go instead of 8 separate pings
function startReminders () {
  let lastReminder = 0
  const check = () => {
    if (queue.length || readySites().length < SITES.length) return
    if (Date.now() - lastReminder < REMIND_EVERY_MS) return
    lastReminder = Date.now()
    notify(`${SITES.length} sites are ready. Type !vote in the terminal.`)
  }
  check()
  setInterval(check, 60 * 1000)
}

module.exports = { USERNAME, HELP, handleLine, startReminders }

// ---------- Standalone ----------
if (require.main === module) {
  if (process.argv[2] === 'status') {
    printStatus()
  } else if (!USERNAME) {
    console.error('VOTE_USERNAME is empty in .env')
    process.exit(1)
  } else {
    const rl = readline.createInterface({ input: process.stdin })
    onFinished = () => rl.close()
    rl.on('line', (line) => {
      if (!handleLine(line)) console.log(HELP)
    })
    startRound()
  }
}
