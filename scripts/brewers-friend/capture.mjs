import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const sessionList = 'https://www.brewersfriend.com/homebrew/mybrewing'
const noFermentation = 'Enable a device or add some Brew Log entries to create charts.'

async function sessionRoster(page) {
  await page.getByRole('heading', { name: 'My Brew Sessions', exact: true }).waitFor({ timeout: 300_000 })
  const totalLabel = page.locator('#recipe_table_container').getByText(/^\d+\s+Brew Sessions$/).first()
  const total = Number((await totalLabel.innerText()).match(/\d+/)[0])
  const pageLimit = page.locator('.dropdown').filter({ has: page.locator('select[name=limit]') })
  if (!(await pageLimit.locator('.text').innerText()).includes('100')) {
    await pageLimit.locator('.text').click()
    await pageLimit.locator('[data-value="100"]').click()
  }

  const sessions = []
  while (sessions.length < total) {
    const expected = Math.min(100, total - sessions.length)
    const seen = sessions.at(-1)?.url
    await page.waitForFunction(({ count, last }) => {
      const links = [...document.querySelectorAll('#recipe_table tbody tr td:first-child a[href*="/homebrew/brewsession/"]')]
      return links.length === count && !links.some(link => link.href === last)
    }, { count: expected, last: seen })
    const rows = await page.evaluate(() => [...document.querySelectorAll('#recipe_table tbody tr')].flatMap(row => {
      const cells = row.cells
      const link = cells[0]?.querySelector('a[href*="/homebrew/brewsession/"]')
      if (!link) return []
      return [{
        url: link.href,
        title: link.innerText.trim(),
        style: cells[0].querySelectorAll('.brewmethod_on_recipe')[1]?.innerText.trim() ?? '',
        date: cells[1].innerText.trim(),
        code: cells[3].innerText.trim(),
        logs: cells[4].innerText.trim(),
      }]
    }))
    sessions.push(...rows)
    if (sessions.length < total) {
      await page.locator('#recipe_table_container li[title="Next Page"]:not(.disabled) a').click()
    }
  }
  if (new Set(sessions.map(row => row.url)).size !== total) throw new Error('Duplicate sessions in the roster')
  return sessions
}

async function openTab(page, name) {
  const tab = page.getByRole('tab', { name, exact: typeof name === 'string' })
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click()
}

async function brewLog(page, session) {
  await openTab(page, 'Brew Log')
  const log = await page.evaluate(() => {
    const text = element => element?.innerText?.trim() ?? ''
    const panel = document.querySelector('#tab_brewlog')
    const ids = ['minogBatch', 'minfgBatch', 'minabv', 'minibu', 'minsrm']
    const rows = [...panel.querySelector('table')?.tBodies[0]?.rows ?? []]
    return {
      stats: Object.fromEntries(ids.map(id => [id, text(document.getElementById(id)).split('\n').at(-1)])),
      summary: text(panel).split(/\nBrew Log\n/)[0],
      rows: rows.map(row => [...row.cells].slice(0, 9).map(text)),
    }
  })
  if (log.rows.length !== Number(session.logs)) throw new Error('Brew log length differs from the roster')
  return log
}

async function recipeView(page) {
  await openTab(page, 'Recipe View')
  return page.evaluate(() => {
    const text = element => element?.innerText?.trim() ?? ''
    const tables = {}
    let notes = ''
    let yeast = []
    for (const group of document.querySelectorAll('#tab_recipe .brewpart')) {
      const label = text(group.querySelector(':scope > .label'))
      const table = group.querySelector('table')
      if (label === 'Notes') notes = text(group.querySelector('.message'))
      if (!table) continue
      if (['Fermentables', 'Hops', 'Mash Guidelines', 'Other Ingredients'].includes(label)) {
        tables[label] = {
          headers: [...table.tHead?.rows[0]?.cells ?? []].map(text),
          rows: [...table.tBodies].flatMap(body => [...body.rows]).map(row => [...row.cells].map(text)),
        }
      }
      if (label === 'Yeast') {
        const rows = [...table.rows]
        const names = rows.filter(row => row.cells[0].tagName === 'TH')
          .map(row => text(row.cells[0]).replace(/^[-–]\s*/, ''))
        const detailTables = rows.map(row => row.querySelector('table')).filter(Boolean)
        yeast = names.map((name, index) => {
          const culture = [...detailTables[index]?.rows ?? []]
          const details = Object.fromEntries(culture.flatMap(row => {
            const pairs = []
            for (let i = 0; i + 1 < row.cells.length; i += 2) {
              pairs.push([text(row.cells[i]).replace(/:$/, ''), text(row.cells[i + 1])])
            }
            return pairs
          }))
          return { name, details }
        })
      }
    }
    return { tables, yeast, notes }
  })
}

async function readingPage(page) {
  return page.evaluate(() => [...document.querySelectorAll('#tab_fermentation div.ui.message[ng-repeat]')]
    .filter(card => card.getClientRects().length && card.querySelector('table'))
    .map(card => {
      const rows = [...card.querySelector('table').rows]
      const labels = ['Gravity', 'Temp', 'Comment']
      const cells = rows.filter(row => labels.includes(row.cells[0].innerText.trim()))
        .map(row => [row.cells[0].innerText.trim(), row.cells[1].textContent.trim()])
      return { date: card.querySelector('div>span')?.innerText.trim() ?? '', ...Object.fromEntries(cells) }
    }))
}

async function fermentationView(page) {
  await openTab(page, /^Fermentation/)
  const panel = page.locator('#tab_fermentation')
  const edit = panel.locator('button[ng-click="showChart($event);"]').filter({ hasText: /^\s*Edit\b/ })
  const blank = panel.getByText(noFermentation, { exact: true })
  await edit.or(blank).first().waitFor({ state: 'visible' })

  if (await blank.isVisible()) return { complete: true, rollup: [], readings: [] }

  const rollup = (await panel.innerText()).split('Chart')[0].split('\n')
    .filter(line => /^(OG:|Readings:|\s*[0-9.]+%\s*$)/.test(line))
  if (!rollup.some(line => line.startsWith('Readings:'))) throw new Error('Fermentation readings failed to load')
  if (!(await edit.getAttribute('class')).includes('active')) await edit.click()

  const first = panel.locator('li[title="First Page"]:not(.disabled) a')
  if (await first.isVisible()) await first.click()
  const next = panel.locator('li[title="Next Page"]:not(.disabled) a')
  let current = await readingPage(page)
  const readings = [...current]
  // The chart count is scoped to the chart. Follow the log's own pagination
  // so other readings, including device readings, also enter the archive.
  while (await next.isVisible()) {
    await next.click()
    const following = await readingPage(page)
    if (!following.length || JSON.stringify(following) === JSON.stringify(current)) {
      throw new Error('Fermentation log pagination did not advance')
    }
    readings.push(...following)
    current = following
  }
  return { complete: true, rollup, readings }
}

async function captureSession(page, session) {
  await page.goto(session.url, { waitUntil: 'domcontentloaded' })
  const main = await brewLog(page, session)
  const recipe = await recipeView(page)
  await openTab(page, 'Notes')
  const notes = await page.evaluate(() => document.querySelector('#tab_notes textarea')?.value ?? '')
  const fermentation = await fermentationView(page)
  return { session, main, recipe, notes, fermentation }
}

const [destination] = process.argv.slice(2)
if (!destination) {
  console.error('Usage: node scripts/brewers-friend/capture.mjs <archive.json>')
  process.exit(1)
}
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const browser = await chromium.launch({ headless: false })
try {
  const context = await browser.newContext()
  const rosterPage = await context.newPage()
  await rosterPage.goto(sessionList, { waitUntil: 'domcontentloaded' })
  console.log('Sign in if prompted, then open My Brewing → My Brew Sessions.')
  const remaining = await sessionRoster(rosterPage)
  const archive = []
  const workers = await Promise.all(Array.from({ length: 3 }, () => context.newPage()))
  const outcomes = await Promise.allSettled(workers.map(async page => {
    let session
    while ((session = remaining.shift())) {
      try {
        archive.push(await captureSession(page, session))
      } catch (cause) {
        throw new Error(`Could not read ${session.title} [${session.code}]`, { cause })
      }
      console.log(`Read ${archive.length} sessions`)
    }
  }))
  const failure = outcomes.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
  await writeFile(destination, JSON.stringify({ schema: 1, sessions: archive }) + '\n', { mode: 0o600, flag: 'wx' })
  console.log(`Saved ${archive.length} sessions to ${destination}`)
} finally {
  await browser.close()
}
