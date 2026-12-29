import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalize } from './import.mjs'
import { plotFermentation } from './fermentation.mjs'
import { customSessionNotes } from './session-notes.mjs'

test('session values, ingredient order and source comments survive conversion', () => {
  const session = normalize({
    session: {
      url: 'https://www.brewersfriend.com/homebrew/brewsession/42',
      title: 'Test batch',
      code: '30b',
      date: '15/02/2020',
      style: 'Pale Ale',
      logs: '1',
    },
    main: {
      stats: { minogBatch: '1.060', minfgBatch: '1.020', minabv: '5%', minibu: '20', minsrm: '10' },
      summary: 'Actual OG: 1.047\nABV: 4.73%\nActual FG: 1.011',
      rows: [['Sample', '+2', '', '1.011', '21 °C', '', '17/02/2020 12:05 PM', '', 'My comment']],
    },
    recipe: {
      tables: {
        'Other Ingredients': {
          headers: ['Amount', 'Name', 'Cost', 'Type', 'Use', 'Time'],
          rows: [['1 g', 'Gypsum', '', 'Water Agt', 'Mash', '60 min']],
        },
        'Mash Guidelines': {
          headers: ['Amount', 'Description', 'Type', 'Start Temp', 'Target Temp', 'Time'],
          rows: [['', '', 'Infusion', '--', '65 °C', '60 min']],
        },
      },
      yeast: [],
      notes: 'Recipe note',
    },
    notes: '# Brew Session Notes\n\nSession note',
    fermentation: {
      complete: true,
      rollup: [],
      readings: [{ date: 'Mon 17/02/2020 12:05 PM', Gravity: '1.011', Temp: '21 °C', Comment: 'My comment' }],
    },
  })
  assert.equal(session.date, '2020-02-15')
  assert.deepEqual(session.stats.filter(row => ['ABV', 'OG', 'FG'].includes(row[0])), [
    ['ABV', '4.73%'], ['OG', '1.047'], ['FG', '1.011'],
  ])
  assert.deepEqual(session.recipe.map(row => row[0]), ['Other additions', 'Mash'])
  assert.deepEqual(session.recipe[1][2], [['Infusion', '', '65 °C · 60 min']])
  assert.equal(session.sessionNotes, 'Session note')
  assert.equal(session.readings[0].event, 'Sample')
  assert.equal(session.readings[0].comment, 'My comment')
})

test('chart combines identical measurements and omits missing gravity values', () => {
  const start = { date: '2020-02-15T14:16:00', gravity: '1.037', temperature: '19.5 °C' }
  const end = { date: '2020-02-29T10:54:00', gravity: '1.007', temperature: '25.8 °C' }
  const placeholder = { date: '2020-02-25T10:54:00', gravity: '0.000', temperature: '' }
  const chart = plotFermentation([start, placeholder, end, end])
  assert.match(chart, /viewBox="0 0 640 342"/)
  assert.match(chart, /class="grid"/)
  assert.equal([...chart.matchAll(/<circle/g)].length, 4)
  assert.equal(plotFermentation([placeholder]), '')
})

test('default session notes add no prose or repeated ingredients', () => {
  const intro = "> Offers a **GitHub** flavored markdown editor that I'm told is almost as good as this [Pale Ale](https://www.brewersfriend.com/homebrew/recipe/view/123) `American Pale Ale`"
  const note = [
    intro, '## Fermentables', '- Pale Malt',
    '## Hops', '- Cascade (6.9 AA)\n    / 455 Grams\n- Centennial\n- Centennial',
    '## Yeast', '```bash\n#!/bin/bash\n# TODO Add Yeast!\n```',
  ].join('\n\n')
  const recipe = [
    ['Fermentables', [], [['Barrett Burston - Pale Malt - (late boil kettle addition)']]],
    ['Hops', [], [['Centennial'], ['Cascade (6.9 AA) / 455 Grams'], ['Centennial']]],
  ]
  assert.equal(customSessionNotes(note, recipe), '')
})

test('custom prose and changed ingredient lists survive recap filtering', () => {
  const note = 'Mash ran cool.\n\n## Fermentables\n\n- Pale Malt\n\n'
    + '## Yeast\n\n- Half got the homebrand yeast.\n\n# Results\nSecond in the competition.'
  const recipe = [
    ['Fermentables', [], [['Pale Malt']]],
    ['Yeast', [], [['Safale K-97']]],
  ]
  assert.equal(customSessionNotes(note, recipe),
    'Mash ran cool.\n\n## Yeast\n\n- Half got the homebrand yeast.\n\n# Results\n\nSecond in the competition.')
})
