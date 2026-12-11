import test from 'node:test'
import assert from 'node:assert/strict'

const {
  SKILL_SOURCES, parseFrontmatter, parseSkillDoc, parseSkillIndex,
  listingsFromIndex, applyDoc, uniqueSkillId, searchListings, skillFromListing, loadSkillCatalog,
  clearSkillCatalogCache, installListing,
} = await import('./skillCatalog.ts')

const source = SKILL_SOURCES[0]

const index = (body) => JSON.parse(body)
const marketplace = JSON.stringify({
  name: 'anthropic-agent-skills',
  plugins: [
    { name: 'example-skills', description: 'Examples', skills: ['./skills/webapp-testing', './skills/frontend-design'] },
    { name: 'document-skills', skills: ['./skills/pdf'] },
  ],
})

const doc = (name, description, body = 'Do the thing.') => `---\nname: ${name}\ndescription: ${description}\nlicense: MIT\n---\n\n${body}\n`

test('front matter is read as a flat map and the body is kept whole', () => {
  const { fields, body } = parseFrontmatter(doc('Webapp testing', 'Use when testing a page.'))
  assert.equal(fields.name, 'Webapp testing')
  assert.equal(fields.description, 'Use when testing a page.')
  assert.equal(fields.license, 'MIT')
  assert.equal(body, 'Do the thing.')

  // Quoted values, folded blocks and indented continuations.
  const folded = parseFrontmatter('---\nname: "PDF works"\ndescription: >\n  Fill forms and read\n  every page\ntags:\n  - docs\n---\nBody text.')
  assert.equal(folded.fields.name, 'PDF works')
  assert.equal(folded.fields.description, 'Fill forms and read every page')
  assert.equal(folded.fields.tags, '- docs')
  assert.equal(folded.body, 'Body text.')

  // No front matter at all: the whole file is the body.
  assert.deepEqual(parseFrontmatter('# Title\n\nText'), { fields: {}, body: '# Title\n\nText' })
})

test('a skill document yields its name, description and instructions', () => {
  const parsed = parseSkillDoc(doc('Canvas design', 'Use for posters.', '# Canvas\n\nWork in layers.'))
  assert.deepEqual(parsed, { name: 'Canvas design', description: 'Use for posters.', instructions: '# Canvas\n\nWork in layers.' })
  // A file with no front matter still installs under its folder name.
  assert.equal(parseSkillDoc('# Only a body').instructions, '# Only a body')
})

test('a free id is picked, skipping taken and built-in names', () => {
  assert.equal(uniqueSkillId('webapp-testing', []), 'webapp-testing')
  assert.equal(uniqueSkillId('webapp-testing', ['webapp-testing']), 'webapp-testing-2')
  assert.equal(uniqueSkillId('webapp-testing', ['webapp-testing', 'webapp-testing-2']), 'webapp-testing-3')
  // A name an older build shipped and dropped is free again, so an install
  // keeps it instead of arriving as `frontend-design-2`.
  assert.equal(uniqueSkillId('frontend-design', []), 'frontend-design')
  assert.equal(uniqueSkillId('Debugging', []), 'debugging')
  // A skill this build does ship is still skipped: an install cannot replace it.
  assert.equal(uniqueSkillId('writing', []), 'writing-2')
  assert.equal(uniqueSkillId('!!!', []), 'skill')
})

test('installing builds an editable custom skill with its provenance', () => {
  const [listing] = listingsFromIndex(index(marketplace), source)
  const filled = applyDoc(listing, doc('Webapp testing', 'Use when testing a page.'))
  const state = skillFromListing(filled, ['webapp-testing'])
  assert.equal(state.id, 'webapp-testing-2')
  assert.equal(state.name, 'Webapp testing')
  assert.equal(state.description, 'Use when testing a page.')
  assert.equal(state.instructions, 'Do the thing.')
  assert.equal(state.enabled, true)
  assert.equal(state.source, 'github.com/anthropics/skills/skills/webapp-testing')

  // A skill whose document was never read cannot be installed silently.
  assert.throws(() => skillFromListing(listing, []), /could not be read/)
  // A missing description still yields something the model can match on.
  const bare = skillFromListing({ ...filled, description: '' }, [])
  assert.match(bare.description, /Use for Webapp testing work/)
})

const superpowers = SKILL_SOURCES.find((s) => s.id === 'superpowers')
const openai = SKILL_SOURCES.find((s) => s.id === 'openai')

test('every catalogue source is an HTTPS index with a raw base', () => {
  assert.ok(SKILL_SOURCES.length >= 3)
  assert.ok(superpowers && openai)
  for (const s of SKILL_SOURCES) {
    assert.match(s.index, /^https:\/\//)
    assert.match(s.files, /^https:\/\/.+\/$/)
    assert.ok(s.label.trim() && s.origin.trim() && s.home.startsWith('https://'), `${s.id} is incomplete`)
  }
})

/* A two-stage fetch: the index, then one SKILL.md per folder. */
const fakeFetch = (docs, fail = new Set()) => {
  const calls = []
  const fn = async (url) => {
    calls.push(url)
    if (url.endsWith('marketplace.json')) return { ok: true, status: 200, text: async () => marketplace }
    if (fail.has(url)) return { ok: false, status: 404, text: async () => '' }
    const name = /skills\/([^/]+)\/SKILL\.md$/.exec(url)?.[1] ?? 'skill'
    return { ok: true, status: 200, text: async () => (docs[name] ?? doc(name, `Use ${name}.`)) }
  }
  return { fetchFn: fn, calls }
}

test('one unreadable skill is a warning, an unreachable index is an error', async () => {
  clearSkillCatalogCache()
  const { fetchFn } = fakeFetch({}, new Set(['https://raw.githubusercontent.com/anthropics/skills/main/skills/pdf/SKILL.md']))
  const partial = await loadSkillCatalog(source, { fetchFn })
  assert.equal(partial.error, undefined)
  assert.equal(partial.listings.length, 3)
  assert.match(partial.warnings[0], /1 skill could not be read/)
  const pdf = partial.listings.find((l) => l.id === 'pdf')
  assert.equal(pdf.instructions, '')

  clearSkillCatalogCache()
  const down = await loadSkillCatalog(source, { fetchFn: async () => { throw new Error('Failed to fetch') } })
  assert.match(down.error, /could not be read: the network did not answer/)
  assert.deepEqual(down.listings, [])
  clearSkillCatalogCache()
})

test('installing a listing whose body was not read fetches it then', async () => {
  const { fetchFn, calls } = fakeFetch({ pdf: doc('PDF', 'Use for PDF files.', 'Read every page.') })
  const listing = { ...listingsFromIndex(index(marketplace), source)[2] }
  assert.equal(listing.id, 'pdf')
  const state = await installListing(listing, [], fetchFn)
  assert.equal(calls.length, 1)
  // The app now ships its own PDF skill, so a catalogue install lands beside it
  // instead of replacing it.
  assert.equal(state.id, 'pdf-2')
  assert.equal(state.instructions, 'Read every page.')
  assert.equal(state.name, 'PDF')
})
