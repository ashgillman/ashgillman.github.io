import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { plotFermentation } from './fermentation.mjs'
import { dataFile } from './import.mjs'
import { customSessionNotes } from './session-notes.mjs'

const [project, staging] = process.argv.slice(2)
const dateFormat = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
})
const escape = text => String(text ?? '').replace(/[&<>"'{}]/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '{': '&#123;', '}': '&#125;',
})[char])
const lines = text => escape(text).replaceAll('\n', '<br>\n')
const slug = text => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function dateLabel(datetime) {
  const [date, time] = datetime.split('T')
  return dateFormat.format(Date.parse(date)) + (time ? `, ${time.slice(0, 5)}` : '')
}

function table(headers, data, caption = '') {
  const head = headers.map(title => `<th scope="col">${escape(title)}</th>`).join('')
  const rows = data.map(row => `<tr>${row.map(cell => `<td>${lines(cell)}</td>`).join('')}</tr>`).join('\n')
  return `<table>${caption ? `<caption>${escape(caption)}</caption>` : ''}\n`
    + `<thead><tr>${head}</tr></thead>\n<tbody>\n${rows}\n</tbody>\n</table>`
}

function noteText(note) {
  const rendered = []
  let kind
  let group = []
  const flush = () => {
    if (!group.length) return
    rendered.push(kind === 'list'
      ? `<ul>${group.map(line => `<li>${escape(line)}</li>`).join('')}</ul>`
      : `<p>${lines(group.join('\n'))}</p>`)
    group = []
  }
  for (const line of note.split('\n')) {
    const heading = line.match(/^#{1,6}\s+(.+)$/)
    const item = line.match(/^\s*[-*]\s+(.+)$/)
    const nextKind = item ? 'list' : 'paragraph'
    if (heading || !line.trim() || nextKind !== kind) flush()
    if (heading) rendered.push(`<p><strong>${escape(heading[1])}</strong></p>`)
    else if (line.trim()) group.push(item?.[1] ?? line)
    kind = nextKind
  }
  flush()
  return rendered.join('\n')
}

function comments(session) {
  const records = new Map()
  for (const record of [...session.events, ...session.readings]) {
    if (record.comment) records.set(`${record.date}\n${record.comment}`, record)
  }
  const dated = [...records.values()].sort((a, b) => a.date.localeCompare(b.date))
  if (!dated.length) return ''
  return '<ul class="dated-comments">\n' + dated.map(({ date, comment }) =>
    `<li><time datetime="${escape(date)}">${escape(dateLabel(date))}</time> ${lines(comment)}</li>`
  ).join('\n') + '\n</ul>'
}

function notes(session) {
  const sessionNote = customSessionNotes(session.sessionNotes, session.recipe)
  const body = [noteText(session.recipeNotes), noteText(sessionNote), comments(session)].filter(Boolean)
  const events = session.events.map(row => [
    dateLabel(row.date), row.event, row.volume, row.temperature, row.gravity, row.ph,
  ])
  if (events.length) {
    body.push(`<details><summary>Brew log</summary><div class="brew-log-table">\n`
      + table(['Date', 'Event', 'Volume', 'Temperature', 'Gravity', 'pH'], events) + '\n</div></details>')
  }
  if (!body.length) return ''
  return '<section aria-labelledby="brew-notes"><h2 id="brew-notes">Notes</h2>\n' + body.join('\n') + '\n</section>'
}

function fermentation(readings) {
  const chart = plotFermentation(readings)
  const body = chart ? `<figure>\n${chart}\n</figure>` : '<p>No fermentation measurements recorded.</p>'
  const readingTable = readings.length ? `<details><summary>Readings</summary><div class="brew-log-table">\n`
    + table(['Date', 'Event', 'Temperature', 'Specific gravity'], readings.map(row => [
      dateLabel(row.date), row.event, row.temperature, row.gravity,
    ])) + '\n</div></details>' : ''
  return `<section aria-labelledby="brew-fermentation"><h2 id="brew-fermentation">Fermentation</h2>\n`
    + `${body}\n${readingTable}\n</section>`
}

function post(session, permalink) {
  const name = session.title.replaceAll("'", '’')
  const title = session.code ? `${name} [#${session.code}]` : name
  const recipe = session.recipe.map(([caption, headers, rows]) => table(headers, rows, caption)).join('\n\n')
  const fm = {
    layout: 'brew-session',
    title,
    date: session.date,
    tags: ['beer'],
    permalink,
    brew_stats: session.stats,
    brewer_friend_url: `https://www.brewersfriend.com/homebrew/brewsession/${session.id}`,
    excerpt: '',
  }
  const frontMatter = Object.entries(fm).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n')
  return `---\n${frontMatter}\n---\n<section class="brew-recipe" aria-label="Recipe">\n${recipe}\n</section>\n\n`
    + `${notes(session)}\n\n${fermentation(session.readings)}\n`
}

const archive = await readFile(join(project, dataFile), 'utf8').then(JSON.parse, error => {
  if (error.code !== 'ENOENT') throw error
  return { schema: 1, sessions: [] }
})
if (archive.schema !== 1 || !Array.isArray(archive.sessions)) throw new Error('Unsupported brewing archive schema')

const urls = new Set()
const posts = archive.sessions.map(session => {
  const label = [slug(session.title), slug(session.code)].filter(Boolean).join('-') || `batch-${session.id}`
  const url = `/brews/${label}/`
  if (urls.has(url)) throw new Error(`Duplicate brew post URL: ${url}`)
  urls.add(url)
  const filename = `${session.date}-brewers-friend-${session.id}.html`
  return [filename, post(session, url)]
})
const output = join(staging, '_posts')
await mkdir(output, { recursive: true })
for (const [filename, content] of posts) await writeFile(join(output, filename), content, { flag: 'wx' })
console.log(`Generated ${posts.length} brew-session posts.`)
