const field = document.getElementById('username')
const status = document.getElementById('status')

chrome.storage.local.get('username').then(({ username }) => { field.value = username || '' })

document.getElementById('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const username = field.value.trim()
  await chrome.storage.local.set({ username })
  status.textContent = username ? 'Saved. Reload any open vote page.' : 'Cleared, autofill is off.'
})
