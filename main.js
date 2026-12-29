// afk-bot/main.js
// Runs everything together: the AFK bot (afk.js) plus vote reminders (vote.js).
// Run: node main.js
// Each part also works on its own: node afk.js / node vote.js
//
// Terminal: works like afk.js, plus !vote and !votes. Type !help for everything.

const { spawn } = require('child_process')
const readline = require('readline')
const path = require('path')
const voter = require('./vote.js')

const afk = spawn(process.execPath, [path.join(__dirname, 'afk.js')], {
  cwd: __dirname,
  stdio: ['pipe', 'inherit', 'inherit']
})
afk.stdin.on('error', () => {})          // bot already exited, handled below
afk.on('exit', (code) => process.exit(code ?? 0))

// Never leave the bot running in the background when this stops
process.on('exit', () => afk.kill())
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0))

if (voter.USERNAME) voter.startReminders()
else console.log('VOTE_USERNAME is empty in .env, so voting is off. The AFK bot runs as normal.')

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (voter.USERNAME) {
    if (line.trim() === '!help') console.log(voter.HELP)      // afk.js prints its own help too
    else if (voter.handleLine(line)) return
  }
  afk.stdin.write(line + '\n')
})
