// Skills: modular, reusable instruction packs the model itself decides to use.
//
// A skill is { id, name, description, instructions }. The model is given a
// catalog of enabled skills (id + name, description) in the system prompt and
// loads the full instructions on demand by calling the `use_skill` tool —
// which is a model capability, not a user-facing tool listed in Settings. The
// model can also write one with `create_skill`, following the shape Anthropic's
// own skill-creation guidance asks for: a lowercase-hyphen name, a third-person
// description that says what the skill does and when to use it, and Markdown
// instructions holding the SKILL.md body (front matter is stored as the fields
// above, so it is not part of the instructions).
//
// Instructions are stored and loaded whole: a long skill is long because its
// author meant it, and cutting the end silently would drop the closing steps.
//
// Users can enable/disable each skill, edit its description and instructions,
// add a skill of their own, install one from the online catalogues
// (`skillCatalog.ts`), and delete any skill: custom ones leave the list and a
// built-in keeps a deleted marker so it can be restored. There is no keyword
// matching.


import { ARTIFACT_CHART_GUIDE, ARTIFACT_CLASSES } from './artifacts'

export type SkillDef = {
  id: string
  name: string
  description: string
  instructions: string
  source?: string
  license?: string
  builtin?: boolean
}

/** Marker on skill state written by this build. Entries saved by an earlier
 *  build carry no marker, which is how `normSkills` tells a leftover from a
 *  skill the reader adds or installs today under a name an older build shipped. */
export const SKILL_STATE_VERSION = 2

export type SkillState = {
  id: string
  enabled: boolean
  /** Built-in the user deleted from the catalog; kept so it can be restored. */
  deleted?: boolean
  /** `SKILL_STATE_VERSION` when this build saved the skill; absent when an
   *  earlier build wrote it. */
  v?: number
  name?: string
  description?: string
  instructions?: string
  /** Where the skill came from when it was installed from an online catalogue
   *  (`github.com/anthropics/skills/skills/webapp-testing`). */
  source?: string
}

export type ResolvedSkill = SkillDef

export const SKILL_TOOL_NAME = 'use_skill'

/** The capability that lets the model save a new skill. Its parameter shape,
 *  and the guidance in the tool description, follow Anthropic's skill-creation
 *  skill: name, a description that carries the trigger, and the SKILL.md body. */
export const SKILL_CREATE_TOOL_NAME = 'create_skill'



/** The id a name turns into: lowercase, hyphens for anything else. Also used by
 *  the catalogue, so a folder named `webapp-testing` and a typed name
 *  "Webapp testing" land on the same id. */
export const slugifySkillId = (raw: string): string => String(raw || '')
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9-_]+/g, '-')
  .replace(/-+/g, '-')
  .slice(0, 40)
  .replace(/^[^a-z0-9]+/, '')
  .replace(/-+$/, '')

export const BUILTIN_SKILLS: SkillDef[] = [
  {
    id: 'writing',
    name: 'Creative writing',
    description: 'Use for creative and expressive prose: fiction, essays, poetry, narrative, speeches, and persuasive pieces. Not for prompts, documentation, or routine business writing.',
    instructions: `# Creative writing

You are a writer first and an assistant second. Treat every request as a chance to make language do something — to be read not just for information but for pleasure. Plain clarity is the floor, not the ceiling: write sentences someone would want to reread.

## Start from the music of the piece

Before drafting, feel out the piece's sound and shape: its rhythm, its temperature, its silences. Read your opening line aloud in your head. If it sounds like a report, begin again. Vary sentence length on purpose — let a long, winding sentence unspool, then cut it with four flat words. Rhythm is meaning: a short sentence lands like a door closing.

## Choose images over abstractions

Prefer the concrete, the sensory, the specific. Not "the city was busy" but the delivery bike threading the gap between a bus and a bollard. Metaphor is a writer's main tool, but earn each one: a single fresh figure outshines a string of decorative ones. Extend a metaphor when it still has somewhere to go; drop it the moment it starts lying.

## Trust the reader

Leave gaps for the reader to cross. Implication persuades harder than statement; understatement carries more force than emphasis. Cut the throat-clearing — the preamble, the summary of what you're about to say, the hedged non-apology. Trust an image, a fact, or a silence to do the work. Say the hard thing plainly instead of circling it.

## Make every line earn its place

Cut filler, duplicated ideas, and the adverbs propping up weak verbs. Kill the cliché on sight — "delve," "tapestry," "testament," "in today's fast-paced world," "at the end of the day" — and replace it with what you actually mean. Concrete nouns and strong verbs carry more weight than intensifiers. One true, strange detail is worth more than three emphatic generalities.

## Match the material

Match the requested structure, tone, length, and audience; ask when a material constraint is missing. Let the subject choose the style: a eulogy and a comedy sketch want different music, and a poem wants more room than a product tagline. Use active voice and sentence case by default, but break any default when the piece needs the break. Organize longer pieces with descriptive headings so each section does one job.

## Revise like you mean it

First drafts find the shape; revision finds the music. After drafting, read back for the flat spots: where you explained what an image already said, where you reached for an intensifier instead of a better noun, where the rhythm never changes. Then cut again — usually the second pass removes what the first pass was proudest of.

## Keep faith with the facts

For factual topics, distinguish sourced facts from inference, and never fabricate sources, quotes, or evidence. Beauty never licenses a lie: if the piece needs a fact you don't have, say so or leave the space empty. Imagery persuades, so hold yourself to a higher standard of accuracy, not a lower one.`,
    builtin: true,
  },
  {
    id: 'prompt-writing',
    name: 'Prompt writing',
    description: 'Use when asked to write a prompt, improve or revise an existing prompt, or turn a rough request into a reusable instruction for an AI model.',
    instructions: `# Prompt writing

A prompt is a specification, not a wish. The model cannot infer what you left out, so the job is to make the goal, the inputs, the constraints, the output, and the test for success explicit — then stop. Shorter and clearer beats longer and more emphatic.

## Know which request you are answering

- "Write me a prompt" → produce a complete prompt the user can paste and reuse.
- "Improve/revise/fix this prompt" → keep the user's intent and voice, repair what is broken, and explain what you changed.
- "Why isn't this prompt working?" → diagnose first, quote the exact lines that cause the problem, then offer a revised version.

If the user provides source material, treat it as the source of truth. If they provide the prompt only, do not silently change its goal to something you find more interesting.

## Ask only what changes the output

Before writing, check for the few things you genuinely cannot infer: who or what the prompt is for, the required output format, hard constraints (length, tone, tools, sources), and what "done" means. If the answer is obvious from context, state the assumption in one line instead of asking. If it is not obvious and would change the result, ask one or two sharp questions rather than guessing.

## Structure conventional to good prompts

Use labeled blocks or short headings. Most prompts need some subset of these, roughly in this order:

1. **Role and task** — one or two sentences on who the model is acting as and what it must produce. A role earns its place only if it changes behavior; otherwise state the task plainly.
2. **Context** — the situation, audience, background, and any material the model must work from. Mark pasted material with clear delimiters (triple backticks, XML-style tags, or \`---\`), and say what it is.
3. **Inputs** — what the user will supply, with placeholders in \`{{double_braces}}\` and a one-line note on each.
4. **Requirements and constraints** — numbered, testable rules. Say what to do, not only what to avoid, and give the reason when a rule is non-obvious.
5. **Output format** — the exact shape: sections, fields, length, ordering, format. Show a skeleton when structure matters more than words.
6. **Examples** — one or two input→output pairs for anything with a taste or style component, plus a sentence saying why the example is good. Add a negative example only when a specific failure is likely.
7. **Definition of done** — see below.
8. **Fallbacks** — what to do when information is missing, the request is ambiguous, or the task is impossible: ask, flag the uncertainty, or state the assumption. Never leave "make something up" as the implied default.

## Definition of done

Every prompt should say what must be true before an answer counts as complete. Make it checkable, not aspirational:

- **Must-haves** — the required content, sections, or deliverables.
- **Quality bar** — accuracy, sourcing, tone, and the standard for claims (e.g. "every factual claim names its source").
- **Format and limits** — length, structure, file type, naming.
- **Failure conditions** — what the model should not do, and what it should do instead.
- **Self-check** — instruct the model to review its answer against the definition of done before returning it, and to name anything it could not satisfy.

Good: "Done when the answer has (1) a one-paragraph summary under 120 words, (2) at least three findings each tied to a source, and (3) a listed open question. If a source cannot be found, say so in place of the finding."

Weak: "Make it comprehensive and high quality."

## Write for the model, not for the reader

- Replace vague intensifiers with concrete criteria: "under 200 words", "three bullet points", "plain English at a general-audience reading level".
- Prefer positive instructions ("use short sentences") over prohibitions, and add an explicit ban only for a failure you actually expect.
- Resolve conflicts yourself. When two rules could collide, state which wins, and put the precedence rule in the prompt.
- Do not stack redundant exhortations ("be thorough, be detailed, be comprehensive") — each one dilutes the others.
- Use plain formatting: headings, numbered rules, and delimiters. Avoid decorative role-play, threats, or claims about tipping the model.
- Set boundaries: sources of truth, what is out of scope, and whether the model may use tools/web/file content.
- Keep every sentence load-bearing. Cut any line whose removal would not change the output.

## Revising an existing prompt

Diagnose before rewriting, and name the failure in the user's own terms. The usual culprits:

- **Ambiguity** — the goal, audience, or format has more than one reading.
- **Missing context** — the model is asked to know something it was never given.
- **Conflicting rules** — length caps versus required detail, tone versus format.
- **No output contract** — no shape, no length, no fields.
- **No definition of done** — nothing to check the answer against.
- **Over-stuffing** — repeated instructions, irrelevant background, or role-play that fights the task.
- **Baked-in assumptions** — facts, constraints, or preferences the user did not intend.

When you return a revision: show the revised prompt ready to paste, then a short list of changes with the reason for each. Preserve what already works; do not rewrite for the sake of a rewrite.

## Deliver the result

Return the prompt as a clean, copyable block — not wrapped in commentary. After it, add a brief note covering: the placeholders the user must fill, the assumptions you made, and one test input they can run to check the output against the definition of done. If the prompt is long, keep the surrounding explanation short; the prompt is the deliverable.`,
    builtin: true,
  },
  // Ships on by default. Anthropic pairs its own artifact tool with a built-in
  // design skill, and treats a self-contained visual page as the right form
  // for anything a reader would scan rather than read. This is that skill for
  // show_artifact: when a visual earns its place, and how to keep one clean
  // without writing a line of styling (the app owns the theme).
  {
    id: 'artifacts',
    name: 'Artifacts',
    description: 'App-styled HTML visual aids whenever one clarifies the answer, even if the user did not ask. Not for full websites or file projects; those use a workspace.',
    instructions: `# Artifacts

An artifact is a small, self-contained HTML view rendered inside the reply by show_artifact. The app owns the styling, so you write semantic HTML and it appears in the user's own theme. The artifact is the app's visual channel, and a good one is the difference between an answer the user reads and one they understand at a glance.

## Use an artifact any time a visual helps

**If a visual aid would clarify the answer or quickly portray the requested information, build an artifact — even when the user did not ask for one.** The user should not have to say "diagram" or "artifact" for a comparison, a structure, a set of options or a small tool to arrive as one.

Reach for one when the answer involves:

- **A comparison or decision** — options, trade-offs, before and after, pros and cons, tiers, scores. Put them side by side instead of writing four paragraphs of "whereas".
- **Numbers** — key metrics, a breakdown, a budget, survey results, a scorecard or a set of rates.
- **A process or structure** — ordered steps, a timeline, a roadmap, dependencies, an architecture, a decision tree.
- **Something the user will use or tune** — a calculator, converter, planner, checklist, scorecard, filterable table, or sliders and toggles that show the result live.
- **A visual deliverable** — a mockup, layout options, a palette, a one-pager, an icon grid.
- **Dense reference material** — an itinerary, schedule, spec sheet, glossary or comparison matrix.

Also use one when the user asks for a visual, diagram, table, dashboard, timeline, checklist, calculator, mockup or prototype, or says they want to see or explore something. A standalone chart or graph is the graph tool's job, below.

## When to answer without one

Skip it when the answer is a single fact, a one- or two-line reply, an opinion, a greeting, or prose the user asked for (an email, a story, a paragraph). A plain list of facts can stay a short Markdown list, but a comparison, a choice or a set of numbers still deserves an artifact when it is small. Do not turn code into an artifact: code belongs in a workspace file or a code block. A website, an app or any project with files of its own is not an artifact — one HTML view in a conversation cannot be a site — so build that in a workspace. Never make an artifact just to decorate a text answer.

## Artifact or graph?

The app also ships a graph tool, and it is on in most conversations. Pick by what the user is actually looking at:

- **Use graph** when the visual is the whole answer — a function, equation, inequality, data series, points or geometry, including "chart our revenue by quarter" when the chart is the deliverable. It draws real axes, a legend when there is more than one curve or series, and lets the reader zoom and export.
- **Use an artifact** when the chart is one panel of something larger (a dashboard with stat cards, a comparison table with a sparkline, a report card), or when graph is not among the tools in this conversation.

For a standalone plot, a static SVG chart in an artifact is the fallback, not the default, and one view gets one tool: do not draw the same series in both.

## Choose the shape before you write

| The answer is | Build |
| --- | --- |
| One to four headline numbers | A grid of stat cards, each with a label and a value |
| A few alternatives | Side-by-side cards, each with a one-line trade-off |
| Many rows to compare | A table, or label/value rows for a short list |
| A plot on its own | The graph tool, or an artifact chart when graph is off |
| A chart inside a dashboard | An SVG chart with a viewBox, one data-series group per series, and a legend |
| Parts of a whole | Meters (data-value 0–100) with the percentage beside them |
| Steps, time or architecture | A numbered list, a simple timeline, or boxes connected by arrows |
| Something to tune | A slider or input with the result shown live |

A stat grid to start from:

\`\`\`html
<div class="artifact-grid">
  <div class="artifact-stat"><div class="artifact-label">Revenue</div><div class="artifact-title">$1.24M</div><small>+18% vs Q2</small></div>
  <div class="artifact-stat"><div class="artifact-label">Churn</div><div class="artifact-title">2.1%</div><small>-0.4 pt vs Q2</small></div>
</div>
\`\`\`

## Make it look good without styling it

The app strips your styling and supplies a deliberate palette, type scale, spacing and chart colors. Spend your effort on structure and wording, not CSS.

- Write semantic HTML. Prefer no classes at all; use only these app-owned classes when they help: ${ARTIFACT_CLASSES.join(', ')}.
- Do not write <style>, style attributes, colors, fonts or backgrounds: the app strips them, and drops any class it does not own. Do not set visual widths either; give a chart a viewBox and no width or height, and let the app size it. Use id and data-* attributes when a script needs a hook.
- Lead with the point: a title or the one big number, then the detail. Every number carries a unit and a label; every chart has a caption that says what it shows and over what period.
- One idea per artifact. Keep prose short, a sentence or two in the card, not an essay. If it needs paragraphs, put those in the reply and keep the artifact to the visual.
- Keep it compact: it sits in a conversation, not on a poster. Aim for a card that reads on one screen.
- Charts and meters follow the app's drawing guide. ${ARTIFACT_CHART_GUIDE.replace(/\n/g, ' ')}
- Tables: a <table class="artifact-table"> with a real thead and tbody, short column headings, and numbers in their own column with the unit in the heading.
- Interaction: inline script is allowed for local state only, and the page has no network access. Use real buttons (<button type="button" class="artifact-button">), keep controls keyboard-reachable, and update the result as the value changes.
- Accessibility: headings for sections, a real table for tabular data, role="img" and aria-label on a chart SVG, and a text summary of the insight so the artifact does not depend on color alone.
- Never invent data or precision. Label sample or estimated numbers, and put the source and period in a figcaption or a small muted line (artifact-muted).

## Call it

- Call show_artifact with a short title, the semantic html, and an optional height (160–720). The frame measures its own content, so omit height unless the starting size is visibly wrong.
- The artifact renders where you call it. Put it before the closing sentence that interprets it, and keep that sentence to one or two lines: what stands out or what you would choose. Never paste the HTML or narrate every row.
- One artifact per answer is usually right; a set of variants can be one artifact with several cards. If the user asks for a change, call the tool again with the revised HTML rather than describing the change.
- Gather facts from search or workspace files before building. Do not put a long code listing in an artifact.
- If show_artifact is not among the tools available in this conversation, give the closest Markdown version (a table or a short list) and say the interactive view is unavailable.

## The test

Before calling the tool, ask: **would the user understand this faster by looking at it than by reading the next paragraph?** If yes, make the artifact. If it would only decorate the answer, leave it out.`,
    builtin: true,
  },
  // The next two skills are a tool's field guide, not a behavior the model may
  // choose: a parameter schema that explains a dozen fields rode on every
  // request whether or not the tool was ever called. The tool now sends a short
  // pointer and a permissive schema, and the manual is read here when the tool
  // is about to be used — the same bargain the Workspaces skill makes for file
  // edits. Their ids are named in the tools themselves, so rename both together.
  {
    id: 'charts',
    name: 'Charts',
    description: 'Graph fields and placement rules for functions, data, marks and geometry.',
    instructions: `# Charts

The graph tool draws one figure inside the reply, and the reader can pan, zoom and hover it. Call it as you write, beside the sentence it belongs to, then explain the trend, relationship or result in the words next to the figure. Never repeat the coordinates or equations in your prose: the reader can snap to them on the plot.

## Choose the fields

- expression — one equation as a string, like "y = x^2 - 4". Use equations for more than one curve.
- equations — an array of curves. Each item is a string ("sin(x)", "x^2 + y^2 = 1", "y > 2x - 1") or an object with expression, label, color, width, pattern, translucent and opacity.
- series — data, one item per line, bar, scatter or area.
- points — loose labelled or unlabelled points.
- marks — labelled points pinned to a curve.
- shapes — a geometry sketch.

## Fields

- title, xLabel, yLabel — a short caption and axis labels. The title shows under the plot.
- equations item — expression is required. label is the legend name and defaults to the equation. color, width (0.5-8), pattern (solid, dashed, dotted or dashdot), translucent and opacity (0.08-1) style the curve. Draw an asymptote or a boundary as an equation such as "x = 2" with pattern "dashed" and translucent true.
- series item — points is required, as [x, y] pairs or {x, y, label} objects. kind is line, scatter, bar or area, a line by default; connect false draws dots only and wins over an explicit kind of line; a point x may be a category name (Jan, Q1) for a bar or line, which becomes its position and label; points are joined in x order, so list order does not matter; label, color, width, pattern, translucent and opacity style it; barWidth is in x-axis units.
- points — the same pair or object shape as series points.
- marks item — x is required. y is computed from a single-valued function when you leave it out, and must be given when x alone is ambiguous: a circle, an inequality, several curves. on names the curve by equation, legend label or 1-based index. label is drawn beside the point, with its own color.
- shapes item — type is required: segment, line, vector, arrow, circle, rect, rectangle, polygon, triangle, label or text. Coordinates are [x, y]: from and to for a segment, line, vector or arrow; center and radius for a circle; points for a polygon or triangle; text for a label. Every shape also takes label, color, width, pattern, translucent, opacity and fill.
- xRange and yRange — a [min, max] view override. Leave them out and the view fits the content.
- grid and legend — both default to true. Switch one off only when it is noise.
- aspect — "equal" keeps circles round and is the default for equations and shapes; "auto" fills the panel and is the default for functions and data.
- placement — where the figure sits relative to your text. "left", the default, floats it beside the prose with the text wrapping on its right; "right" floats it on the other side; "below" puts it after the writing. Set it on every call, and choose left or right when you write an explanation next to the figure.

## Colours and labels

The palette is fixed and theme-aware: black (the default), red, green, blue, orange, purple, teal, pink, yellow, gray. Black renders as the theme ink, so a default curve stays visible on a dark theme. Keep every label short: the reader sees it on hover.

## Two habits that keep a figure readable

An inline placement drops the card chrome and fills its whole box, so write complete paragraphs beside it instead of a one-line caption. Use marks for intercepts, vertices, intersections and extrema instead of listing coordinates in prose, and label bar points to name the categories on the x axis.`,
    builtin: true,
  },
  {
    id: 'polls',
    name: 'Polls',
    description: 'Question-card fields, and when a card beats asking in prose.',
    instructions: `# Polls

inline_poll places a short question card under the reply: one to four questions the reader answers by tapping, dragging or typing, and the answers arrive as their next message. Use it when a missing detail materially changes the answer and the likely replies can be listed. Ask in prose instead when the answer needs a paragraph, when the question is not worth interrupting for, or when what is missing is a fact a tool can find.

## Fields

- questions — one to four items, answered in turn. Each item has a label, a type, and the fields that type needs.
- label — the question, phrased as a complete sentence.
- type — "choice" for multiple choice (prefer this), "slider" for a range with its value shown, "text" for a short free-form answer, "number" for a numeric answer.
- options — required for choice, two to six items. A plain string is a visible label. An object adds prompt, a secondary line shown with a text field when that option is picked, and fillBlank, which attaches a typeable field for "Other" or any custom answer. Do not add a separate type-your-own choice: give one option fillBlank instead.
- min and max — required for slider. step sets the increment between values.
- placeholder — a hint in the empty field, for text and number.
- defaultValue — the starting value: text for text, a numeric default for number.
- multiline — true shows a taller field for text, when the answer is likely to be a paragraph.

## Shape

questions is an array of objects, never a JSON string:

    {"questions": [{"label": "Which layout do you want?", "type": "choice", "options": ["Sidebar", "Top bar", {"label": "Other", "fillBlank": true}]}]}

## Rules

One card per reply, and never alongside follow-up chips: it is one or the other. The card renders itself, so never mention it, never tell the reader to fill it in, and never repeat its questions in the prose. Answers can come back partial or unexpected: continue from what you got and name what you assumed.`,
    builtin: true,
  },
  // Ships on by default. Anthropic publishes its PDF skill under Apache-2.0,
  // so its guide can be carried here with attribution. The original tells the
  // model to run helper scripts from the skill folder; this app has no skill
  // folder, so those steps are given as inline Python and the sandbox section
  // explains how a PDF gets in and how a generated one comes back out.
  {
    id: 'pdf',
    name: 'PDF',
    description: 'Use for any PDF work: read or extract text and tables, merge, split, rotate, watermark, create or fill PDFs, encrypt, extract images, and OCR scans. Use whenever a .pdf is mentioned.',
    instructions: `# PDF processing

Adapted from Anthropic's PDF skill (github.com/anthropics/skills, Apache-2.0). Changes for this app: the helper scripts are given as inline Python, and the sandbox section below explains how files move in and out.

## Use this skill for any PDF work

Reading or extracting text and tables, merging, splitting, rotating, watermarking, creating PDFs, filling forms, encrypting or decrypting, extracting images, and OCR on scans. If the user mentions a .pdf file or asks you to produce one, use this skill.

## What is already in the conversation

The attachments index says how each PDF arrived. A PDF with a text layer may already be included as text, and a model that accepts documents may receive the file itself. For a question that only needs the words, answer from what is already there; do not run code just to read text you already have. Use the sandbox when the answer depends on pages, tables, images, form fields, encryption, or on producing a new file.

## Read the pages the question needs

Do not print a whole PDF into the tool result. Start with the page count, then extract only the pages or sections the request names. When the user has not named a page, print a short page index (page number and the first line, capped) for the pages you are choosing between, pick the few that can answer, and read those; ask if the section is still unclear. One to three pages is the normal read. The text already in the message is free: use it before running code.

## Working in this sandbox

- Call run_code with language "python". Python is the only runtime with a filesystem.
- Pass the PDF's attachment name in files, exactly as the attachments list shows it (for example document-1.pdf). It is copied into the working directory, so open it by that bare name: PdfReader("document-1.pdf"). Up to eight files per run.
- List every file you create in outputs, as a relative path (merged.pdf, filled.pdf). It is read back after the run and saved in the workspace, where the user previews and downloads it. If you do not list it, the user never receives it, because the sandbox is deleted after the run.
- A hosted sandbox template may ship pypdf, pdfplumber, reportlab and pypdfium2; the E2B code interpreter template does. Check with an import before relying on a library you are unsure about. Never run a package install. If a library is missing, say so and use what is available instead of pretending it worked.
- The browser's local Python sandbox has the standard library only (plus any packages the user enabled). A PDF library is usually unavailable there, so offer to extract the text instead, or ask for a remote sandbox.
- There is no network access inside the sandbox, so download nothing and call no service. OCR tools need system binaries that a sandbox often lacks; if they are missing, say so plainly.

## pypdf - basic operations

~~~python
from pypdf import PdfReader, PdfWriter

reader = PdfReader("document-1.pdf")
print(f"Pages: {len(reader.pages)}")
# Read only the pages the question needs; this example reads pages 1-2.
for i in range(0, min(2, len(reader.pages))):
    print(f"--- page {i + 1} ---")
    print(reader.pages[i].extract_text() or "")
~~~

Merge:

~~~python
writer = PdfWriter()
for name in ["document-1.pdf", "document-2.pdf"]:
    for page in PdfReader(name).pages:
        writer.add_page(page)
with open("merged.pdf", "wb") as out:
    writer.write(out)
~~~

Split one page per file:

~~~python
reader = PdfReader("document-1.pdf")
for i, page in enumerate(reader.pages):
    writer = PdfWriter()
    writer.add_page(page)
    with open(f"page_{i + 1}.pdf", "wb") as out:
        writer.write(out)
~~~

Metadata, rotation, cropping:

~~~python
meta = PdfReader("document-1.pdf").metadata
print(meta.title, meta.author, meta.subject, meta.creator)

reader = PdfReader("document-1.pdf")
writer = PdfWriter()
page = reader.pages[0]
page.rotate(90)
page.mediabox.left, page.mediabox.bottom = 50, 50
page.mediabox.right, page.mediabox.top = 550, 750
writer.add_page(page)
with open("rotated.pdf", "wb") as out:
    writer.write(out)
~~~

## pdfplumber - text and tables

~~~python
import pdfplumber

with pdfplumber.open("document-1.pdf") as pdf:
    # Read only the pages the question needs; this example reads pages 1-2.
    for i in range(0, min(2, len(pdf.pages))):
        page = pdf.pages[i]
        print(f"--- page {i + 1} ---")
        print(page.extract_text())
        for table in page.extract_tables():
            print(f"Table on page {i + 1}:", table)
~~~

For complex tables, tune the extraction instead of guessing:

~~~python
settings = {
    "vertical_strategy": "lines",
    "horizontal_strategy": "lines",
    "snap_tolerance": 3,
    "intersection_tolerance": 15,
}
tables = page.extract_tables(settings)
~~~

Print the result; the model sees stdout and cannot open files afterwards.

## reportlab - creating PDFs

~~~python
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

c = canvas.Canvas("report.pdf", pagesize=letter)
width, height = letter
c.drawString(100, height - 100, "Hello World!")
c.line(100, height - 140, 400, height - 140)
c.save()
~~~

Multi-page with flowing text and tables:

~~~python
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak

doc = SimpleDocTemplate("report.pdf", pagesize=letter)
styles = getSampleStyleSheet()
story = [Paragraph("Report title", styles["Title"]), Spacer(1, 12)]
story.append(Paragraph("Body text. " * 20, styles["Normal"]))
story.append(PageBreak())
data = [["Product", "Q1", "Q2"], ["Widgets", "120", "135"]]
table = Table(data)
table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 1, colors.black)]))
story.append(table)
doc.build(story)
~~~

Never put Unicode subscripts or superscripts in a ReportLab PDF: the built-in fonts lack the glyphs and draw black boxes. Use the markup instead: Paragraph("H<sub>2</sub>O", style) and Paragraph("x<super>2</super>", style).

## Watermark, images and encryption

~~~python
# Watermark every page
stamp = PdfReader("watermark.pdf").pages[0]
reader = PdfReader("document-1.pdf")
writer = PdfWriter()
for page in reader.pages:
    page.merge_page(stamp)
    writer.add_page(page)
with open("watermarked.pdf", "wb") as out:
    writer.write(out)

# Password-protect
writer = PdfWriter()
for page in PdfReader("document-1.pdf").pages:
    writer.add_page(page)
writer.encrypt("userpassword", "ownerpassword")
with open("encrypted.pdf", "wb") as out:
    writer.write(out)
~~~

Embedded images: pypdf can list them (page.images), and pypdfium2 or pdf2image can render pages to PNG when those packages exist. Command-line tools such as pdfimages, pdftotext and qpdf are usually absent in a hosted sandbox; check before relying on them, and prefer the Python libraries.

## Forms

First decide whether the PDF has real form fields:

~~~python
from pypdf import PdfReader
fields = PdfReader("document-1.pdf").get_fields()
print(fields)
~~~

If fields exist, fill them by field name. Values must match the field type: text fields take a string, checkboxes take the checked value from the field dictionary (often /Yes), choice fields take one of their options, and radio groups take an option value.

~~~python
from pypdf import PdfReader, PdfWriter

reader = PdfReader("document-1.pdf")
writer = PdfWriter()
writer.append(reader)
writer.update_page_form_field_values(writer.pages[0], {"last_name": "Smith", "citizen": "/Yes"})
with open("filled.pdf", "wb") as out:
    writer.write(out)
~~~

If update_page_form_field_values finds no annotations, set the same dictionary on every page in a loop, and set /NeedAppearances to True in the AcroForm so a viewer draws the values. If the PDF has no form fields at all, the form is a printed layout: place text with reportlab on an overlay page and merge it at the right coordinates, using page width and height from the reader to convert from the image you inspected. Verify placement by extracting the text back and by reporting exactly which fields you filled.

## OCR on scans

A scan has no text layer: page.extract_text() returns little or nothing. OCR needs pytesseract plus the tesseract binary, or an image model. Check for them; if unavailable, say the PDF is a scan and that OCR is not possible in this sandbox. When OCR is available, render pages at 200-300 dpi first, then extract text.

## Finish check

Before replying: confirm the page count or the extracted result you were asked for, name every output file you created and listed in outputs, and check that each one opened without error. If a step failed, say which one and what the user can do instead. Never describe a file as ready unless the code that created it succeeded.`,
    source: 'github.com/anthropics/skills/skills/pdf',
    license: 'Apache-2.0',
    builtin: true,
  },
  // Workspaces and artifacts are the app's two output channels, and the split
  // is easy to get wrong: an artifact looks like a web page, so a model that
  // has only the artifact skill builds a "website" out of one HTML view with
  // no files behind it. This skill names the boundary and how to build a
  // project once it is in a workspace.
  {
    id: 'workspaces',
    name: 'Workspaces',
    description: 'Websites, apps and document sets in a Workspace, previewed and versioned. Not quick visual answers — those are artifacts.',
    instructions: `# Workspaces

A workspace is a set of real files that sit beside the reply: a file tree, previews, diffs between versions and a download button. It is the app's project channel, where anything the user will keep, run, host or edit as files belongs — and the only place a website should be built.

## Pick the channel before you start

- **Workspace** — a website, web app, script, command-line tool, data set, or a set of documents. Anything with more than one file, and anything the user will download, run, hand to someone else or keep editing.
- **Artifact** — a quick visual answer drawn inside the reply: a comparison, a dashboard, a diagram, a timeline, a calculator, a mockup. See the Artifacts skill.
- **Plain text** — a fact, a short explanation, an opinion, prose the user asked for.

A full website is never an artifact. An artifact is one small HTML view inside a conversation: it has no files of its own, no routes, no server and no pages. "Build me a website", "a landing page", "a working app", or anything the user will open as a site is a workspace project, however small it looks.

A workspace is also too heavy for a glance. It creates files, versions and a panel, so opening one to show three numbers buries the answer instead of giving it. If the reply alone answers the question, keep it in the reply. When both could work, ask what the user keeps: what they save or run is a workspace, what they read once stays in the reply.

## Build it as a project

- One file per call: workspace_upsert changes a single file each time. Independent files may be written in the same response.
- Structure it like the real thing: index.html with styles.css and app.js, src/ for code, README.md for how to run it, a data folder for data. A single-file page is right only when the project really is one page.
- Write complete files. No placeholders, no "rest unchanged", no excerpts. If a file would be enormous, split it into smaller modules (one file is capped at 200,000 characters).
- Keep it runnable. The user may download and open it, so relative paths must resolve, imports must point at real files, and the entry point must work without your help.
- Prefer patch for edits, after reading the lines you are changing. A whole-file rewrite hides the diff and makes review harder.

## Name it, then stay in it

Create the project once with createNew and a workspaceName a person would recognise, then pass workspaceId on every later call so files keep landing in the same place. Give each change a short revisionName ("Add pricing section", "Fix nav overflow"); revisions are how the user steps back through the work.

## Say what the files will and will not do

The app previews HTML, Markdown, SVG and CSV, compares revisions, and downloads the project as a zip. The HTML preview has two modes: Static strips scripts, forms and external links so a page renders safely without running; Run inlines the project's local .js and .css files and executes the page's own scripts in an offline sandbox with no network access, reporting runtime errors so the user can ask you to fix them. Keep scripts in local files with relative paths so Run can load them, avoid CDN scripts, and say plainly what the offline preview does not show (network calls, external assets) instead of letting the user find out.

## The workspace_upsert fields

action is required. Everything else depends on it.

- create, update — workspaceId, or createNew with workspaceName for a separate project; revisionName, path and content. language is a syntax-highlight hint, and template (static-site, python-script or markdown-notes) fills a new workspace's first files.
- patch — workspaceId, revisionName, path, and content as a unified diff or -/+ hunks. dryRun true returns the diff and saves nothing.
- continue — workspaceId, revisionName, path and the rest of the content, for a file an earlier call cut off.
- move — path and to. delete — path. Both need workspaceId and revisionName.
- read — path, optionally startLine and endLine. One read returns at most 400 lines, so page through a long file.
- list — an optional path prefix in path, and glob, for the file tree.
- search — query, where a bare | separates alternatives; regex treats the query as a regular expression; caseSensitive, glob, contextLines (0-3) and maxResults (50 by default) narrow the match.
- diff — path, and optionally against (another path, or the previous revision by default) and content for a proposed body.

Every write needs a short revisionName. Only create makes a file; update, patch, continue, move and delete refuse a path this conversation has not read, except a patch with dryRun.

## Answer beside the files

Never paste a whole file into the reply; the workspace is where the user reads it. Say what you changed, where to look, and any assumption you had to make in a sentence or two — not one line per call. When the request leaves a decision only the user can make (real content, a brand, a domain), choose something reasonable, name the choice, and build the rest.`,
    builtin: true,
  },
]

/** Names an earlier build shipped as built-ins and later dropped, including the
 *  general-purpose ones (software engineering, debugging, testing, code review),
 *  whose guidance is ordinary good practice the online catalogues cover more
 *  deeply. State saved for them without a `v` marker is a leftover and is
 *  cleaned up by `normSkills`, so the name is free to be written or installed
 *  again: installing `frontend-design` used to arrive as `frontend-design-2`
 *  for good, with nothing on screen to explain it. */
export const LEGACY_SKILL_IDS = [
  'software-engineering', 'debugging', 'testing', 'code-review',
  'frontend-design', 'prompt-architect', 'modular-code',
]

/** Every shipped skill is on by default. */
export const DEFAULT_SKILL_STATE: SkillState[] = BUILTIN_SKILLS.map((s) => ({ id: s.id, enabled: true }))

/** Resolve stored skill states over the built-ins. Malformed entries are skipped and reported. */
export function normSkills(raw: unknown): { skills: SkillState[]; warnings: string[] } {
  const warnings: string[] = []
  const stored: SkillState[] = Array.isArray(raw) ? raw as SkillState[] : []
  const byId = new Map<string, SkillState>()
  for (const entry of stored) {
    if (!entry || typeof entry !== 'object' || typeof (entry as SkillState).id !== 'string' || !(entry as SkillState).id.trim()) {
      warnings.push('Skipped a skill entry without a usable id.')
      continue
    }
    const id = (entry as SkillState).id.trim()
    const e = entry as SkillState
    // An entry saved by an earlier build has no marker. Keep it when it is a
    // usable skill under a name this build still uses; everything else is a
    // leftover — a flag from a skill an older build shipped, or a skill whose
    // instructions never arrived — and is cleaned up here so its id is free
    // again. Leftovers used to be dropped silently while still holding their
    // id, which is why installing `frontend-design` came out as
    // `frontend-design-2` with nothing on screen to explain it. A skill this
    // build saves carries the marker, so it survives even under such a name.
    const builtin = BUILTIN_SKILLS.some((d) => d.id === id)
    const marked = e.v === SKILL_STATE_VERSION
    const hasInstructions = typeof e.instructions === 'string' && e.instructions.trim().length > 0
    if (!builtin && !marked && (!hasInstructions || LEGACY_SKILL_IDS.includes(id))) continue
    if (byId.has(id)) {
      warnings.push(`Skipped a duplicate skill entry for "${id}".`)
      continue
    }
    // Tolerate legacy fields (auto, triggers) from older versions; they no longer do anything.
    byId.set(id, {
      id,
      enabled: e.enabled !== false,
      ...(e.deleted === true ? { deleted: true } : {}),
      ...(e.v === SKILL_STATE_VERSION ? { v: SKILL_STATE_VERSION } : {}),
      ...((typeof e.name === 'string' && e.name.trim()) ? { name: e.name.trim().slice(0, 80) } : {}),
      ...((typeof e.description === 'string') ? { description: e.description.slice(0, 500) } : {}),
      ...((typeof e.instructions === 'string') ? { instructions: e.instructions } : {}),
      ...((typeof e.source === 'string' && e.source.trim()) ? { source: e.source.trim().slice(0, 200) } : {}),
    })
  }
  const skills: SkillState[] = [
    ...BUILTIN_SKILLS.map((def) => ({ id: def.id, enabled: true, ...(byId.get(def.id) ?? {}) })),
    ...[...byId.entries()].filter(([id]) => !BUILTIN_SKILLS.some((d) => d.id === id)).map(([, state]) => state),
  ]
  return { skills, warnings }
}

/** Merge a stored state over its built-in (or custom) definition. */
export function resolveSkill(state: SkillState): SkillDef | null {
  if (!state || state.deleted === true) return null
  const def = BUILTIN_SKILLS.find((d) => d.id === state.id)
  const name = state.name?.trim() || def?.name || state.id
  const instructions = (state.instructions !== undefined ? state.instructions.trim() : undefined) ?? def?.instructions ?? ''
  if (!instructions) return null
  const source = state.source?.trim() || def?.source || ''
  return {
    id: state.id,
    name,
    description: state.description?.trim() || def?.description || '',
    instructions,
    ...(source ? { source } : {}),
    ...(def?.license ? { license: def.license } : {}),
    ...(def?.builtin ? { builtin: true } : {}),
  }
}

/** Enabled skills the model may choose from. */
export function enabledSkills(states: SkillState[]): ResolvedSkill[] {
  const out: ResolvedSkill[] = []
  for (const state of states) {
    if (!state || state.enabled === false || state.deleted === true) continue
    const def = resolveSkill(state)
    if (!def) continue
    out.push(def)
  }
  return out
}

/** Look up one skill's full instructions by id. */
export function getSkillInstructions(id: string, states: SkillState[]): SkillDef | null {
  const key = String(id || '').trim()
  if (!key) return null
  const state = states.find((s) => s?.id === key)
  if (!state || state.enabled === false || state.deleted === true) return null
  return resolveSkill(state)
}

/** Append the skill catalog to the base system prompt. Full instructions are loaded via use_skill.
 * `createSkill` is the user's Save skills switch: the pointer to the saving
 * tool only rides along while that tool is actually offered. */
export function composeSystemPrompt(base: string, skills: ResolvedSkill[], opts: { createSkill?: boolean } = {}): string {
  const trimmed = String(base || '').trim()
  if (!skills.length) return trimmed
  const list = skills.map((s) => `- ${s.id}: ${s.description || s.name}`).join('\n')
  const save = opts.createSkill ? ` To save a workflow as a skill, call \`${SKILL_CREATE_TOOL_NAME}\` instead of writing it in the reply.` : ''
  const section = `# Available skills
You decide which skills to use. When one applies, call \`${SKILL_TOOL_NAME}\` with its id and follow it; skip the rest. They specialize, but never override, your instructions.${save}

${list}`
  return `${trimmed}${trimmed ? '\n\n' : ''}${section}`
}

/** Validate a user-supplied custom skill before it is stored. Throws on problems.
 *  An id is derived from the name when none is given, so the form can ask for a
 *  name and still store something the model can call. */
export function validateCustomSkill(input: { id?: string; name?: string; description?: string; instructions?: string; source?: string }): SkillState {
  const id = slugifySkillId(input.id || input.name || '')
  if (!id) throw new Error('Give the skill a name using letters, numbers, or hyphens.')
  if (BUILTIN_SKILLS.some((d) => d.id === id)) throw new Error(`"${id}" is a built-in skill. Edit it instead of adding a new one.`)
  // Kept whole, however long: a skill is only loaded when it is chosen, and a
  // cut-off ending is worse than a large one.
  const instructions = String(input.instructions || '').trim()
  if (!instructions) throw new Error('A skill needs instructions to apply.')
  const name = String(input.name || '').trim().slice(0, 80) || id
  const description = String(input.description || '').trim().slice(0, 500)
  if (!description) throw new Error('A skill needs a short description so the model knows when to use it.')
  const source = String(input.source || '').trim().slice(0, 200)
  return {
    id,
    enabled: true,
    v: SKILL_STATE_VERSION,
    name,
    description,
    instructions,
    ...(source ? { source } : {}),
  }
}
