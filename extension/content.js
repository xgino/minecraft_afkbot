// Fills in the username field on a vote page. Never touches the captcha or the Vote button.
// The pages it runs on are listed in manifest.json, keep that in sync with SITES in ../vote.js

const WANTED = /user.?name|player|nick|minecraft.{0,6}name|mc.?name|(^|[^a-z])ign([^a-z]|$)/i
const UNWANTED = /search|e-?mail|password|discord/i
const CHECK_EVERY_MS = 500
const KEEP_CHECKING_MS = 10000      // some pages wipe the field while they finish loading

function describe (input) {
  const labels = [...(input.labels || [])].map((label) => label.textContent)
  return [input.name, input.id, input.placeholder, input.getAttribute('aria-label'), ...labels].join(' | ')
}

function findField () {
  const fields = [...document.querySelectorAll('input')].filter((input) => {
    if (input.type !== 'text' || input.disabled || input.readOnly) return false
    if (!input.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
    if (input.form && input.form.querySelector('input[type=password]')) return false      // login form
    const text = describe(input)
    return WANTED.test(text) && !UNWANTED.test(text)
  })
  const inVoteForm = (input) => input.form && /vote/i.test(`${input.form.id} ${input.form.className} ${input.form.getAttribute('action')}`)
  return fields.find(inVoteForm) || fields[0]
}

function fill (input, username) {
  // Go through the native setter, otherwise React pages don't notice the change
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, username)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

chrome.storage.local.get('username').then(({ username }) => {
  if (!username) return
  let firstFill = 0

  const timer = setInterval(() => {
    if (firstFill && Date.now() - firstFill > KEEP_CHECKING_MS) return clearInterval(timer)
    const input = findField()
    if (!input || input.value) return
    fill(input, username)
    firstFill = firstFill || Date.now()
  }, CHECK_EVERY_MS)

  // As soon as you type yourself, leave the field alone
  document.addEventListener('input', (event) => {
    if (event.isTrusted && event.target === findField()) clearInterval(timer)
  }, true)
})
