const DAY = 86_400_000
const DATE_LABEL = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
})

function specificGravity(text) {
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(?:SG)?$/i)
  return match && Number(match[1]) > 0 ? Number(match[1]) : null
}

function celsius(text) {
  const match = text.match(/^([-+]?\d+(?:\.\d+)?)\s*°?([CF])$/i)
  if (!match) return null
  const temperature = Number(match[1])
  return match[2].toUpperCase() === 'F' ? (temperature - 32) * 5 / 9 : temperature
}

function series(readings, getValue) {
  const points = new Map()
  for (const reading of readings) {
    const value = getValue(reading)
    // The account displays local wall-clock times with no offset. Treat them as
    // UTC for plotting so that the site's build timezone does not shift dates.
    const time = Date.parse(reading.date.length === 10 ? reading.date : reading.date + 'Z')
    if (Number.isFinite(time) && Number.isFinite(value)) points.set(`${time}:${value}`, [time, value])
  }
  return [...points.values()].sort((a, b) => a[0] - b[0])
}

function axisTicks(values, minimumSpan) {
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(max - min, minimumSpan)
  const magnitude = 10 ** Math.floor(Math.log10(span / 4))
  const step = [1, 2, 2.5, 5, 10].find(part => part * magnitude >= span / 4) * magnitude
  const lowerBound = Math.floor(((min + max - span) / 2) / step + 1e-8)
  const upperBound = Math.ceil(((min + max + span) / 2) / step - 1e-8)
  return Array.from({ length: upperBound - lowerBound + 1 }, (_, n) => (lowerBound + n) * step)
}

export function plotFermentation(readings) {
  const panels = [
    { label: 'Specific gravity', places: 3, span: 0.01, samples: series(readings, row => specificGravity(row.gravity)) },
    { label: 'Temperature (°C)', places: 1, span: 4, samples: series(readings, row => celsius(row.temperature)) },
  ].filter(panel => panel.samples.length)
  if (!panels.length) return ''

  const times = panels.flatMap(panel => panel.samples.map(([time]) => time))
  const start = Math.floor(Math.min(...times) / DAY) * DAY
  const end = (Math.floor(Math.max(...times) / DAY) + 1) * DAY
  const dayStep = Math.ceil((end - start) / DAY / 5) * DAY
  const tickDates = []
  for (let time = start; time < end; time += dayStep) tickDates.push(time)
  const lastDate = end - DAY
  if (lastDate - tickDates.at(-1) >= dayStep / 2) tickDates.push(lastDate)

  const left = 57
  const right = 616
  const height = panels.length === 2 ? 342 : 183
  const coordinate = value => value.toFixed(2)
  const x = time => left + (right - left) * (time - start) / (end - start)
  const elements = [
    `<svg class="fermentation-chart" viewBox="0 0 640 ${height}" width="640" height="${height}" role="img">`,
    `<title>Fermentation measurements by date</title>`,
  ]
  for (const [index, panel] of panels.entries()) {
    const top = 38 + index * 159
    const bottom = top + 104
    const ticks = axisTicks(panel.samples.map(([, value]) => value), panel.span)
    const [minimum, maximum] = [ticks[0], ticks.at(-1)]
    const y = value => bottom - (bottom - top) * (value - minimum) / (maximum - minimum)
    elements.push(`<text x="${left}" y="${top - 10}">${panel.label}</text>`)
    for (const time of tickDates.slice(1)) {
      elements.push(`<path class="grid" d="M${coordinate(x(time))} ${top}V${bottom}"/>`)
    }
    for (const tick of ticks) {
      const row = coordinate(y(tick))
      if (tick !== minimum) elements.push(`<path class="grid" d="M${left} ${row}H${right}"/>`)
      elements.push(`<path class="axis" d="M${left - 4} ${row}h4"/>`)
      const label = panel.places === 3 ? tick.toFixed(3) : String(Number(tick.toFixed(1)))
      elements.push(`<text x="${left - 7}" y="${coordinate(y(tick) + 4.5)}" text-anchor="end">${label}</text>`)
    }
    elements.push(`<path class="axis" d="M${left} ${top}V${bottom}H${right}"/>`)

    const points = panel.samples.map(([time, value]) => [coordinate(x(time)), coordinate(y(value))])
    if (points.length > 1) {
      elements.push(`<polyline class="trace" points="${points.map(point => point.join(',')).join(' ')}"/>`)
    }
    if (points.length <= 40) {
      for (const [pointX, pointY] of points) elements.push(`<circle class="reading" cx="${pointX}" cy="${pointY}" r="3.1"/>`)
    }

    if (index === panels.length - 1) {
      for (const time of tickDates) {
        const col = coordinate(x(time))
        elements.push(`<path class="axis" d="M${col} ${bottom}v4"/>`)
        elements.push(`<text x="${col}" y="${bottom + 23}" text-anchor="middle">${DATE_LABEL.format(time)}</text>`)
      }
    }
  }
  return elements.join('\n') + '\n</svg>'
}
