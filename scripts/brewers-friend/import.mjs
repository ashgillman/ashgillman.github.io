import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
export const dataFile = '_data/brew_sessions.json'

const value = text => String(text ?? '').trim().replace(/\r\n?/g, '\n').trim()

function dateAndTime(text) {
  const match = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?\b/i)
  if (!match) throw new Error(`Unrecognised Brewer’s Friend date: ${text}`)
  const [, day, month, year, hour, minute, second, period] = match
  const pad = part => String(part).padStart(2, '0')
  const date = `${year}-${pad(month)}-${pad(day)}`
  if (Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid date: ${text}`)
  }
  if (!hour) return date
  const hours = period ? Number(hour) % 12 + (period.toUpperCase() === 'PM' ? 12 : 0) : Number(hour)
  return `${date}T${pad(hours)}:${minute}:${second ?? '00'}`
}

function recipeRows(table, requiredHeaders) {
  if (!table) return []
  const columns = requiredHeaders.map(name => table.headers.indexOf(name))
  if (columns.includes(-1)) throw new Error(`Unknown recipe columns: ${table.headers.join(', ')}`)
  return table.rows
    .filter(row => row.length === table.headers.length)
    .map(row => columns.map(index => value(row[index])))
}

function recipeGroups(recipe) {
  const tables = recipe.tables
  const fermentables = recipeRows(tables.Fermentables, ['Fermentable', 'Amount', 'Bill %'])
  const hops = recipeRows(tables.Hops, ['Variety', 'Amount', 'Use', 'Time'])
    .map(([name, amount, use, time]) => [name, amount, [use, time].filter(Boolean).join(' · ')])
  const additions = recipeRows(tables['Other Ingredients'], ['Name', 'Amount', 'Use', 'Time'])
    .map(([name, amount, use, time]) => [name, amount, [use, time].filter(Boolean).join(' · ')])
  const mash = recipeRows(tables['Mash Guidelines'], ['Type', 'Description', 'Amount', 'Start Temp', 'Target Temp', 'Time'])
    .map(([type, description, amount, start, target, time]) => {
      const temperatures = [start, target].filter(text => text && text !== '--')
      const temperature = [...new Set(temperatures)].join(' → ')
      return [[type, description].filter(Boolean).join(' · '), amount, [temperature, time === '--' ? '' : time].filter(Boolean).join(' · ')]
    })
  const yeast = recipe.yeast.map(({ name, details }) => [value(name), value(details.Amount), value(details.Starter)])
  return [
    ['Fermentables', ['Ingredient', 'Amount', 'Share'], fermentables],
    ['Hops', ['Variety', 'Amount', 'Use'], hops],
    ['Other additions', ['Ingredient', 'Amount', 'Use'], additions],
    ['Mash', ['Step', 'Water', 'Temperature and time'], mash],
    ['Yeast', ['Culture', 'Amount', 'Starter'], yeast],
  ].filter(([, , rows]) => rows.length)
}

function present(text) {
  const clean = value(text)
  return /^(?:n\/a|--?|0(?:\.0+)?(?:\s*%)?)$/i.test(clean) ? '' : clean
}

function field(label, recorded, planned) {
  if (present(recorded)) return [label, present(recorded)]
  const estimate = label === 'IBU' || label === 'SRM' ? value(planned) : present(planned)
  return [label, estimate, estimate ? 'Recipe value' : '']
}

function actual(summary, label) {
  const line = summary.split('\n').find(text => text.startsWith(`${label}:`))
  return value(line?.slice(label.length + 1))
}

function logEntry(row) {
  const [event, , volume, gravity, temperature, ph, timestamp, , comment] = row
  return {
    date: dateAndTime(value(timestamp).split('\n')[0]),
    event: value(event),
    volume: value(volume),
    gravity: present(gravity),
    temperature: value(temperature),
    ph: value(ph),
    comment: value(comment),
  }
}

function reading(row, events) {
  const date = dateAndTime(value(row.date))
  const gravity = present(row.Gravity)
  const temperature = /^[-+]?\d/.test(value(row.Temp)) ? value(row.Temp) : ''
  const comment = value(row.Comment)
  const sourceEvent = events.find(entry => entry.date === date && entry.comment === comment)
  return { date, event: sourceEvent?.event ?? '', gravity, temperature, comment }
}

export function normalize(entry) {
  const { session, main, recipe, notes, fermentation } = entry
  const id = session.url.match(/^https:\/\/www\.brewersfriend\.com\/homebrew\/brewsession\/(\d+)$/)?.[1]
  if (!id || !value(session.title)) throw new Error('Missing or invalid session identifier or title')
  if (main.rows.length !== Number(session.logs)) throw new Error(`Session ${id} had an incomplete brew log`)
  if (fermentation.complete !== true) throw new Error(`Session ${id} had an incomplete fermentation log`)

  const events = main.rows.map(logEntry)
  const readings = fermentation.readings.map(row => reading(row, events))
  const readingsWithGravity = readings.filter(row => row.gravity).sort((a, b) => a.date.localeCompare(b.date))
  const original = actual(main.summary, 'Actual OG')
    || actual(fermentation.rollup.join('\n'), 'OG')
  const final = actual(main.summary, 'Actual FG')
    || (readingsWithGravity.length > 1 ? readingsWithGravity.at(-1).gravity : '')
  return {
    id,
    title: value(session.title),
    code: value(session.code),
    date: dateAndTime(session.date),
    stats: [
      ['Style', value(session.style)],
      field('ABV', actual(main.summary, 'ABV') || actual(main.summary, 'Current ABV'), main.stats.minabv),
      field('IBU', '', main.stats.minibu),
      field('OG', original, main.stats.minogBatch),
      field('FG', final, main.stats.minfgBatch),
      field('SRM', '', main.stats.minsrm),
    ],
    recipe: recipeGroups(recipe),
    recipeNotes: value(recipe.notes),
    sessionNotes: value(notes).replace(/^# Brew Session Notes\s*(?:\n|$)/i, ''),
    events,
    readings,
  }
}

export async function importSessions(input, repository = root) {
  const archive = JSON.parse(await readFile(input, 'utf8'))
  if (archive.schema !== 1 || !Array.isArray(archive.sessions) || !archive.sessions.length) {
    throw new Error('Expected a non-empty Brewer’s Friend archive with schema 1')
  }

  const incoming = new Map()
  for (const entry of archive.sessions) {
    const session = normalize(entry)
    if (incoming.has(session.id)) throw new Error(`Duplicate session ${session.id}`)
    incoming.set(session.id, session)
  }

  const target = join(repository, dataFile)
  const stored = await readFile(target, 'utf8').then(JSON.parse, error => {
    if (error.code !== 'ENOENT') throw error
    return { schema: 1, sessions: [] }
  })
  if (stored.schema !== 1 || !Array.isArray(stored.sessions)) throw new Error('Unrecognised stored session data')
  const combined = new Map(stored.sessions.map(session => [session.id, session]))
  for (const [id, session] of incoming) combined.set(id, session)
  const sessions = [...combined.values()].sort((a, b) => a.date.localeCompare(b.date) || Number(a.id) - Number(b.id))
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, JSON.stringify({ schema: 1, sessions }, null, 2) + '\n', { flag: 'wx' })
  await rename(temporary, target)
  console.log(`Imported ${incoming.size} sessions (${sessions.length} stored)`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input] = process.argv.slice(2)
  if (!input) {
    console.error('Usage: node scripts/brewers-friend/import.mjs <archive.json>')
    process.exitCode = 1
  } else {
    await importSessions(input)
  }
}
