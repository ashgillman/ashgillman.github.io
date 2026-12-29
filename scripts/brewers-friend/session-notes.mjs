const templateIntro = /^> Offers a \*\*GitHub\*\* flavored markdown editor that I'm told is almost as good as this \[.*\]\(https:\/\/www\.brewersfriend\.com\/homebrew\/recipe\/view\/\d+(?:\/[^)\s]+)?\) `[^`]*`\s*$/

function sections(note) {
  const result = [{ heading: '', lines: [] }]
  let fence = ''
  for (const line of note.split('\n')) {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    const heading = !fence && /^#{1,6}\s+/.test(line)
    if (heading) result.push({ heading: line, lines: [] })
    else result.at(-1).lines.push(line)
    if (marker && !fence) fence = marker[1]
    else if (fence && line.trim() === fence) fence = ''
  }
  return result
}

function nameKey(text) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/ - \(late [^)]*addition\)$/, '')
}

function repeatsRecipe(body, names) {
  // Long inventory names in the generated recap can wrap before "/ 100 Grams".
  const lines = body.replace(/\n[ \t]+(?=\/)/g, ' ').split('\n')
  if (lines.length !== names.length || lines.some(line => !line.startsWith('- '))) return false

  const remaining = names.map(nameKey)
  return lines.every(line => {
    const name = nameKey(line.slice(2))
    const index = remaining.findIndex(item => item === name || item.endsWith(' - ' + name))
    if (index < 0) return false
    remaining.splice(index, 1)
    return true
  })
}

export function customSessionNotes(note, recipe) {
  const withoutIntro = note.split('\n').filter(line => !templateIntro.test(line)).join('\n')
  const recipeNames = new Map(recipe.map(([label, , rows]) => [label, rows.map(([name]) => name)]))
  return sections(withoutIntro).flatMap(({ heading, lines }) => {
    const label = heading.match(/^## (Fermentables|Hops|Yeast)\s*$/)?.[1]
    const body = lines.join('\n').trim()
    if (label) {
      const placeholder = ['```bash', '#!/bin/bash', `# TODO Add ${label}!`, '```'].join('\n')
      if (body === placeholder || repeatsRecipe(body, recipeNames.get(label) ?? [])) return []
    }
    return [[heading, body].filter(Boolean).join('\n\n')]
  }).filter(Boolean).join('\n\n')
}
