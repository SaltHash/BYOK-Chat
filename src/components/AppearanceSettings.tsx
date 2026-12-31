import { useMemo, useState, type ReactNode } from 'react'
import { Check, ChevronRight, Monitor, Moon, Star, Sun, X } from 'lucide-react'
import {
  useSConfig, THEME_COLOR_KEYS, THEME_COLOR_LABELS, THEME_COLORS, THEME_FAMILIES,
  FAMILY_LABELS, defaultCustomTheme, customThemeColors, normCustomTheme, familyThemeKey,
  themeFontsOf, splitHelperRef, modelNameOf, type ThemeFamily, type ThemeFonts, type DarkTheme, type LightTheme,
} from '../store'
import { FAMILY_FONTS, FONT_CHOICES, fontStack, contrastRatio } from '../theme'
import { useResolvedMode } from '../hooks'
import { DENSITIES, DENSITY_IDS, SPACING_LIMITS, STYLE_PRESETS, STYLE_PRESET_IDS, hasSpacingOverrides, resolveSpacing } from '../style'
import { Btn, Input, RangeSlider, SearchSelect, Seg, Toggle, cx } from './ui'
import { Anchor, Panel, Section, SettingRow } from './settingsPrimitives'
import { ColorPicker } from './ColorPicker'
import { ThemePreview } from './ThemePreview'

function SpacingSlider({ label, value, min, max, set }: { label: string; value: number; min: number; max: number; set: (n: number) => void }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="truncate">{label}</span>
        <span className="text-xs tabular-nums text-mu">{value}px</span>
      </div>
      <RangeSlider label={label} min={min} max={max} step={1} value={value} set={set} className="w-full" />
    </div>
  )
}

/** Appearance settings: family + mode first, then the theme studio where
 *  colours, fonts and contrast are created together. Kept in its own module so
 *  the heavy settings editor stays out of the initial chunk. */
export function AppearanceSettings() {
  const s = useSConfig()
  const row = (anchor: string, label: string, control: ReactNode) => (
    <Anchor id={anchor}><SettingRow label={label}>{control}</SettingRow></Anchor>
  )
  const resolvedMode = useResolvedMode(s.themeMode)
  const activeKey = resolvedMode === 'light' ? s.themeLight : s.themeDark
  const activeFamily = activeKey === 'custom' ? 'custom' : (activeKey.replace(/-(light|day)$/, '') as ThemeFamily)
  const customActive = activeKey === 'custom'
  const custom = resolvedMode === 'light' ? s.customLightTheme : s.customDarkTheme
  const live = resolvedMode === 'light' ? s.customLightColors : s.customDarkColors
  const activeFonts = themeFontsOf(s, resolvedMode)
  const pickerTheme = { accent: custom.accent, text: custom.text, background: custom.background }
  const savedThemes = s.savedThemes ?? []
  const savedPalettes = useMemo(() => new Map(savedThemes.map((t) => [t.id, customThemeColors(t.theme)])), [savedThemes])
  const [names, setNames] = useState({ light: '', dark: '' })
  const themeName = names[resolvedMode]
  const setThemeName = (value: string) => setNames(prev => ({ ...prev, [resolvedMode]: value }))
  const themeNameTrim = themeName.trim()
  const replacesSaved = !!themeNameTrim && savedThemes.some((t) => t.mode === resolvedMode && t.name.toLowerCase() === themeNameTrim.toLowerCase())
  const saveTheme = () => {
    if (!themeNameTrim) return
    s.saveTheme(themeNameTrim)
    setThemeName('')
  }
  const advancedKeys = THEME_COLOR_KEYS.filter((key) => key !== 'ac' && key !== 'tx' && key !== 'bg')
  const roleFor = (key: typeof advancedKeys[number]): 'accent' | 'text' | 'background' | 'onAccent' =>
    key === 'acx' ? 'onAccent' : key === 'mu' ? 'text' : key === 'er' || key.startsWith('c') ? 'accent' : 'background'
  const setCustomTheme = (next: typeof custom) => {
    const norm = normCustomTheme(next, defaultCustomTheme(custom.base))
    s.patch(resolvedMode === 'light' ? { customLightTheme: norm, customLightColors: customThemeColors(norm) } : { customDarkTheme: norm, customDarkColors: customThemeColors(norm) })
  }
  const setOverride = (key: typeof advancedKeys[number], value: string | null) => {
    const overrides = { ...custom.overrides }
    if (value) overrides[key] = value
    else delete overrides[key]
    setCustomTheme({ ...custom, overrides })
  }
  const setFont = (role: keyof ThemeFonts, name: string) => setCustomTheme({ ...custom, fonts: { ...custom.fonts, [role]: name } })
  const pickFamily = (family: ThemeFamily) => s.patch({
    themeDark: familyThemeKey(family, 'dark') as DarkTheme,
    themeLight: familyThemeKey(family, 'light') as LightTheme,
    prefs: { ...s.prefs, fontOverrides: {} },
  })
  const startCustom = () => {
    const prefs = { ...s.prefs, fontOverrides: {} }
    s.patch(resolvedMode === 'light' ? { themeLight: 'custom', prefs } : { themeDark: 'custom', prefs })
  }
  const setContrast = (contrast: number) => setCustomTheme({ ...custom, contrast })
  const surfaces = [live.bg, live.side, live.surf, live.hov]
  const weakest = (ink: string) => Math.min(...surfaces.map(surface => contrastRatio(ink, surface)))
  const contrastChecks = [
    { label: 'Body text', value: weakest(live.tx), min: 4.5 },
    { label: 'Muted text', value: weakest(live.mu), min: 4.5 },
    { label: 'Accent', value: weakest(live.ac), min: 3 },
    { label: 'On accent', value: contrastRatio(live.acx, live.ac), min: 4.5 },
  ]
  const spacing = resolveSpacing(s.prefs.density, s.prefs.uiSpacing)
  const customSpacing = hasSpacingOverrides(s.prefs.uiSpacing)
  const setSpacing = (patch: Partial<NonNullable<typeof s.prefs.uiSpacing>>) =>
    s.patch({ prefs: { ...s.prefs, uiSpacing: { ...(s.prefs.uiSpacing ?? {}), ...patch } } })

  return (
    <Panel id="look">
      <Section title="Theme">
        <Anchor id="appearance-mode">
          <SettingRow label={<span>Mode <span className="text-xs text-mu">· follows the system by default</span></span>}>
            <Seg
              label="Appearance mode"
              v={s.themeMode}
              set={(themeMode) => s.patch({ themeMode })}
              opts={[['system', 'System', Monitor], ['light', 'Light', Sun], ['dark', 'Dark', Moon]]}
            />
          </SettingRow>
        </Anchor>

        <Anchor id="theme-picker">
          <div className="py-4">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div>
                <div className="font-display text-lg font-semibold">Theme family</div>
                <p className="text-xs leading-relaxed text-mu">Custom keeps a separate palette for light and dark modes.</p>
              </div>
              <span className="rounded-full border border-bor px-2.5 py-1 text-[11px] text-mu">
                {s.themeMode === 'system' ? `System · ${resolvedMode === 'light' ? 'Light' : 'Dark'}` : resolvedMode === 'light' ? 'Light' : 'Dark'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {([...THEME_FAMILIES, 'custom'] as const).map(family => {
                const colors = family === 'custom' ? live : THEME_COLORS[familyThemeKey(family, resolvedMode)]
                const fonts = family === 'custom' ? custom.fonts : FAMILY_FONTS[family]
                const selected = activeFamily === family
                return <button key={family} type="button" aria-pressed={selected}
                  onClick={() => family === 'custom' ? startCustom() : pickFamily(family)}
                  className={cx('min-w-0 rounded-xl border p-2 text-left transition-colors', selected ? 'border-ac ring-1 ring-ac' : 'border-bor hover:border-mu')}>
                  <ThemePreview colors={colors} font={fonts.display} />
                  <span className="mt-2 flex items-center justify-between gap-1 px-1 text-sm font-medium">
                    <span className="truncate" style={{ fontFamily: fontStack(fonts.display, 'display') }}>{family === 'custom' ? 'Custom' : FAMILY_LABELS[family]}</span>
                    {selected && <Check size={14} className="shrink-0 text-ac" aria-hidden="true" />}
                  </span>
                </button>
              })}
            </div>
          </div>
        </Anchor>

        {!customActive && <Anchor id="custom-colors">
          <button type="button" onClick={startCustom} className="flex w-full items-center justify-between gap-2 py-3 text-left text-sm hover:text-ac">
            Edit custom {resolvedMode} theme <ChevronRight size={16} />
          </button>
        </Anchor>}
        {customActive && (
          <Anchor id="custom-colors">
            <div className="mb-4">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-bor/70 py-4">
                <div>
                  <div className="font-display text-lg font-semibold">Theme studio</div>
                  <p className="text-xs leading-relaxed text-mu">Changes apply immediately. Save a named copy to keep a version.</p>
                </div>
                <div className="flex gap-2">
                  <Btn v="ghost" className="px-2 py-1" onClick={() => setCustomTheme(defaultCustomTheme(custom.base))}>Reset to base</Btn>
                </div>
              </div>

              <div className="grid gap-6 py-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <div className="min-w-0 space-y-4">
                  <div>
                    <div className="mb-3 flex items-center gap-2">
                      <span className="text-sm font-medium">Colours</span>
                      <label className="ml-auto flex min-w-0 items-center gap-2 text-xs text-mu">Base
                        <select aria-label="Base palette" className="min-w-0 rounded-lg border border-bor bg-bg px-2 py-1 text-tx" value={custom.base}
                          onChange={e => {
                            const base = defaultCustomTheme(e.target.value as typeof custom.base)
                            setCustomTheme({ ...base, contrast: custom.contrast, overrides: custom.overrides, fonts: custom.fonts })
                          }}>
                          {THEME_FAMILIES.map(f => <option key={f} value={familyThemeKey(f, resolvedMode)}>{FAMILY_LABELS[f]}</option>)}
                        </select>
                      </label>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {([['accent', 'Accent'], ['text', 'Text'], ['background', 'Background']] as const).map(([key, label]) => (
                        <div key={key} className="space-y-1.5">
                          <span className="block text-xs font-medium text-mu">{label}</span>
                          <ColorPicker
                            value={custom[key]}
                            onChange={(color) => setCustomTheme({ ...custom, [key]: color })}
                            label={`${label} color`}
                            role={key}
                            theme={pickerTheme}
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-bor/55 pt-4">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">Surface contrast</span>
                      <output className="ml-auto text-sm tabular-nums">{custom.contrast}%</output>
                    </div>
                    <RangeSlider label="Custom theme contrast" min={0} max={100} value={custom.contrast}
                      valueText={`${custom.contrast}%`} set={setContrast} className="w-full" />
                    <div className="flex justify-between text-xs text-mu">
                      {(['Soft', 'Balanced', 'Crisp'] as const).map((label, i) => (
                        <button key={label} type="button" aria-pressed={custom.contrast === i * 50}
                          className="rounded-md px-1.5 py-1 hover:bg-hov aria-pressed:text-ac"
                          onClick={() => setContrast(i * 50)}>{label}</button>
                      ))}
                    </div>
                    <p className="mt-2 text-xs text-mu">Adjusts the separation between surfaces. Text and accent scores use the lowest ratio across the canvas, sidebar, panels and hover states.</p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      {contrastChecks.map((check) => {
                        const pass = check.value >= check.min
                        return (
                          <div key={check.label} className={cx('rounded-md border px-2 py-1.5 text-[11px]', pass ? 'border-bor' : 'border-er/60')}>
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate">{check.label}</span>
                              <span className={cx('font-mono tabular-nums', pass ? 'text-tx' : 'text-er')}>{check.value.toFixed(1)}:1</span>
                            </div>
                            <div className="mt-0.5 text-[10px] text-mu">{pass ? `Meets ${check.min}:1` : `Needs ${check.min}:1`}</div>
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  <div id="setting-theme-fonts" data-anchor="theme-fonts" className="border-t border-bor/55 pt-4">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">Type</span>
                      <span className="ml-auto text-[11px] text-mu">Saved with this theme</span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {([['display', 'Display'], ['body', 'Body'], ['mono', 'Mono']] as const).map(([role, label]) => (
                        <div key={role} className="space-y-1.5">
                          <span className="block text-xs font-medium text-mu">{label}</span>
                          <SearchSelect
                            inline
                            ariaLabel={`${label} font`}
                            placeholder="Search fonts"
                            value={custom.fonts[role]}
                            set={(name) => setFont(role, name)}
                            opts={FONT_CHOICES[role].map((name) => [name, name] as [string, string])}
                          />
                          <span className={cx('block truncate text-[11px] text-mu', role === 'display' ? 'text-base text-tx' : role === 'mono' ? 'font-mono' : 'text-sm')} style={{ fontFamily: fontStack(custom.fonts[role], role) }}>
                            {role === 'display' ? 'Aa — Evening' : role === 'body' ? 'Aa — Body copy' : '12:04 · 1,204'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <details className="group border-t border-bor/55">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-3 text-sm [&::-webkit-details-marker]:hidden">
                      <span>Advanced colours</span>
                      <span className="ml-auto flex items-center gap-2 text-[11px] text-mu">{Object.keys(custom.overrides).length ? `${Object.keys(custom.overrides).length} overridden` : 'All derived'}<ChevronRight size={16} className="transition-transform group-open:rotate-90" /></span>
                    </summary>
                    <div className="grid gap-x-4 gap-y-2 pb-3 sm:grid-cols-2">
                      {advancedKeys.map((key) => {
                        const overridden = Object.prototype.hasOwnProperty.call(custom.overrides, key)
                        return (
                          <div key={key} className="space-y-1.5 border-t border-bor/45 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium">{THEME_COLOR_LABELS[key]}</span>
                              <button type="button" disabled={!overridden} onClick={() => setOverride(key, null)} className={cx('rounded px-1.5 py-0.5 text-[11px]', overridden ? 'bg-ac/15 text-ac hover:bg-ac/25' : 'text-mu/60')}>{overridden ? 'Reset' : 'Auto'}</button>
                            </div>
                            <ColorPicker value={live[key]} onChange={(color) => setOverride(key, color)} label={`${THEME_COLOR_LABELS[key]} color`} role={roleFor(key)} theme={pickerTheme} />
                          </div>
                        )
                      })}
                    </div>
                    <div className="flex justify-end pb-3">
                      <Btn v="ghost" className="px-2 py-1" disabled={!Object.keys(custom.overrides).length} onClick={() => setCustomTheme({ ...custom, overrides: {} })}>Reset advanced colours</Btn>
                    </div>
                  </details>
                </div>

                <div className="min-w-0 space-y-4 self-start lg:sticky lg:top-4">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-mu"><span>Live preview</span><span>{custom.contrast}% contrast</span></div>
                    <ThemePreview colors={live} font={custom.fonts.display} className="h-24" />
                    <div className="mt-2 rounded-md p-3" style={{ background: live.bg, color: live.tx }}>
                      <div className="text-sm" style={{ fontFamily: fontStack(custom.fonts.display, 'display') }}>Ask anything</div>
                      <div className="ml-auto mt-2 w-fit max-w-[90%] rounded-xl px-3 py-2 text-xs" style={{ background: `color-mix(in srgb, ${live.ac} 11%, ${live.bg})`, color: live.tx, fontFamily: fontStack(custom.fonts.body, 'body') }}>Can you help me plan a quiet weekend?</div>
                      <p className="mt-2 text-[11px] leading-relaxed" style={{ color: live.tx, fontFamily: fontStack(custom.fonts.body, 'body') }}>Let’s start with a slow morning and a walk by the water.</p>
                      <div className="mt-2 flex items-center gap-1.5">
                        <span className="rounded-md px-2 py-1 text-[10px] font-medium" style={{ background: live.ac, color: live.acx }}>Send</span>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-bor/55 pt-4">
                    <div className="text-sm font-medium">Save this theme</div>
                    <p className="mt-0.5 text-[11px] leading-4 text-mu">The name, colours, fonts and contrast are stored as one preset.</p>
                    <div className="mt-2 flex gap-2">
                      <div className="min-w-0 flex-1"><Input
                        value={themeName}
                        set={setThemeName}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveTheme() } }}
                        placeholder="Theme name"
                        aria-label="Saved theme name"
                        maxLength={40}
                        size="xs"
                        className="border border-bor"
                      /></div>
                      <Btn type="button" v="soft" disabled={!themeNameTrim} onClick={saveTheme}>{replacesSaved ? 'Update' : 'Save'}</Btn>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </Anchor>
        )}

        {savedThemes.length > 0 && (
          <Anchor id="saved-themes">
            <div className="space-y-2 py-4">
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-sm font-medium">Saved themes</div>
                <div className="text-[11px] text-mu">Colours, fonts and contrast travel together.</div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                {savedThemes.map((t) => {
                  const palette = savedPalettes.get(t.id)
                  const selected = customActive && resolvedMode === t.mode && custom.contrast === t.theme.contrast
                    && THEME_COLOR_KEYS.every(key => palette?.[key] === live[key])
                    && activeFonts.display === t.theme.fonts.display && activeFonts.body === t.theme.fonts.body && activeFonts.mono === t.theme.fonts.mono
                  return (
                    <div key={t.id} className="relative">
                      <button
                        type="button"
                        onClick={() => { s.applySavedTheme(t.id); setNames(prev => ({ ...prev, [t.mode]: t.name })) }}
                        aria-pressed={selected}
                        title={`Apply ${t.name}`}
                        className="w-full rounded-lg border border-bor bg-bg p-1.5 pr-8 aria-pressed:border-ac aria-pressed:ring-1 aria-pressed:ring-ac text-left text-sm transition-colors hover:border-mu/50 hover:bg-hov/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40"
                      >
                        {palette && <ThemePreview colors={palette} font={t.theme.fonts.display} />}
                        <span className="mt-1.5 flex flex-wrap items-center justify-between gap-1 px-0.5 text-xs">
                          <span className="min-w-0 truncate font-medium">{t.name}</span>
                          <span className="shrink-0 text-[10px] text-mu">{t.mode === 'light' ? 'Light' : 'Dark'} · {t.theme.contrast}%</span>
                        </span>
                        <span className="mt-0.5 block truncate px-0.5 text-[10px] text-mu" style={{ fontFamily: fontStack(t.theme.fonts.display, 'display') }}>{t.theme.fonts.display} · {t.theme.fonts.body}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => s.deleteSavedTheme(t.id)}
                        aria-label={`Delete saved theme ${t.name}`}
                        title="Delete saved theme"
                        className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-md bg-bg/70 text-mu transition-colors hover:bg-hov hover:text-er"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          </Anchor>
        )}

        {!customActive && <Anchor id="theme-fonts">
          <div className="py-4">
            <div className="mb-1 font-display text-lg font-semibold">Typography</div>
            <p className="mb-3 text-xs leading-relaxed text-mu">Change the type for the active theme. Picking another theme applies its own fonts.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              {([['display', 'Display'], ['body', 'Body'], ['mono', 'Mono']] as const).map(([role, label]) => {
                const chose = s.prefs.fontOverrides?.[role]
                return (
                  <div key={role} className="space-y-1.5">
                    <span className="block text-xs font-medium text-mu">{label}{chose ? ' · yours' : ` · ${activeFonts[role]}`}</span>
                    <SearchSelect
                      inline
                      ariaLabel={`${label} font`}
                      placeholder="Search fonts"
                      value={chose ?? activeFonts[role]}
                      set={(name) => s.patch({ prefs: { ...s.prefs, fontOverrides: { ...(s.prefs.fontOverrides ?? {}), [role]: name } } })}
                      opts={FONT_CHOICES[role].map((name) => [name, name] as [string, string])}
                    />
                    <span className={cx('block truncate text-[11px] text-mu', role === 'display' ? 'text-base text-tx' : role === 'mono' ? 'font-mono' : 'text-sm')} style={{ fontFamily: fontStack(chose ?? activeFonts[role], role) }}>
                      {role === 'display' ? 'Aa — Evening' : role === 'body' ? 'Aa — Body copy' : '12:04 · 1,204'}
                    </span>
                  </div>
                )
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-mu">Theme type: {activeFonts.display} · {activeFonts.body} · {activeFonts.mono}</span>
              {Object.keys(s.prefs.fontOverrides ?? {}).length > 0 && (
                <Btn v="ghost" className="px-2 py-1" onClick={() => s.patch({ prefs: { ...s.prefs, fontOverrides: {} } })}>Back to theme type</Btn>
              )}
            </div>
          </div>
        </Anchor>}

        {row('seasonal', 'Seasonal touches', <Toggle on={s.prefs.seasonal !== false} set={(seasonal) => s.patch({ prefs: { ...s.prefs, seasonal } })} label="Seasonal touches" />)}
        {row('completion-cues', 'Completion cues', <Toggle on={!!s.prefs.cues} set={(cues) => s.patch({ prefs: { ...s.prefs, cues } })} label="Completion cues" />)}
      </Section>

      <Section title="Style">
        <Anchor id="style-preset">
          <div className="grid gap-3 py-4 sm:grid-cols-3">
            {STYLE_PRESET_IDS.map((id) => {
              const active = (s.prefs.stylePreset ?? 'modern') === id
              return (
                <button key={id} type="button" aria-pressed={active} onClick={() => s.patch({ prefs: { ...s.prefs, stylePreset: id } })} className={cx('space-y-2 rounded-lg border p-2 text-left text-sm transition-colors', active ? 'border-ac bg-surf ring-1 ring-ac' : 'border-bor bg-surf hover:bg-hov/60')}>
                  <span data-style={id} aria-hidden="true" className="flex h-14 items-center gap-1.5 rounded-md bg-bg p-2">
                    <i className="size-6 shrink-0 rounded-md bg-hov" />
                    <i className="h-6 flex-1 rounded-lg bg-surf shadow-md" />
                    <i className="h-6 w-3 shrink-0 rounded-2xl bg-ac/40" />
                  </span>
                  <span className="flex items-center justify-between gap-1 font-medium">{STYLE_PRESETS[id].label}{active && <Check size={13} className="shrink-0 text-ac" aria-hidden="true" />}</span>
                  <span className="block text-xs font-normal leading-4 text-mu">{STYLE_PRESETS[id].description}</span>
                </button>
              )
            })}
          </div>
        </Anchor>
        {row('density', 'Density', <Seg v={s.prefs.density ?? 'comfortable'} set={(density) => s.patch({ prefs: { ...s.prefs, density, uiSpacing: customSpacing ? s.prefs.uiSpacing : {} } })} opts={DENSITY_IDS.map((id) => [id, DENSITIES[id].label] as [typeof id, string])} />)}
        <Anchor id="density-advanced">
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-3 text-sm [&::-webkit-details-marker]:hidden">
              <span>Advanced spacing</span>
              <ChevronRight size={16} className="text-mu transition-transform group-open:rotate-90" />
            </summary>
            <div className="space-y-5 pb-4 pt-1">
              <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
                <div className="col-span-full text-xs font-medium text-mu">Top bar</div>
                <SpacingSlider label="Horizontal padding" value={spacing.headerPad} min={SPACING_LIMITS.headerPad.min} max={SPACING_LIMITS.headerPad.max} set={(headerPad) => setSpacing({ headerPad })} />
                <SpacingSlider label="Vertical padding" value={spacing.headerPadY} min={SPACING_LIMITS.headerPadY.min} max={SPACING_LIMITS.headerPadY.max} set={(headerPadY) => setSpacing({ headerPadY })} />
                <div className="col-span-full text-xs font-medium text-mu">Conversation</div>
                <SpacingSlider label="Container margins" value={spacing.chatPad} min={SPACING_LIMITS.chatPad.min} max={SPACING_LIMITS.chatPad.max} set={(chatPad) => setSpacing({ chatPad })} />
                <SpacingSlider label="Message spacing" value={spacing.messageGap} min={SPACING_LIMITS.messageGap.min} max={SPACING_LIMITS.messageGap.max} set={(messageGap) => setSpacing({ messageGap })} />
                <div className="col-span-full text-xs font-medium text-mu">Sidebar</div>
                <SpacingSlider label="Outer padding" value={spacing.sidePad} min={SPACING_LIMITS.sidePad.min} max={SPACING_LIMITS.sidePad.max} set={(sidePad) => setSpacing({ sidePad })} />
                <SpacingSlider label="Section gap" value={spacing.sideGap} min={SPACING_LIMITS.sideGap.min} max={SPACING_LIMITS.sideGap.max} set={(sideGap) => setSpacing({ sideGap })} />
                <SpacingSlider label="Item padding" value={spacing.sideItemPad} min={SPACING_LIMITS.sideItemPad.min} max={SPACING_LIMITS.sideItemPad.max} set={(sideItemPad) => setSpacing({ sideItemPad })} />
                <SpacingSlider label="Item spacing" value={spacing.sideItemGap} min={SPACING_LIMITS.sideItemGap.min} max={SPACING_LIMITS.sideItemGap.max} set={(sideItemGap) => setSpacing({ sideItemGap })} />
                <div className="col-span-full text-xs font-medium text-mu">Composer and panels</div>
                <SpacingSlider label="Composer padding" value={spacing.composerPad} min={SPACING_LIMITS.composerPad.min} max={SPACING_LIMITS.composerPad.max} set={(composerPad) => setSpacing({ composerPad })} />
                <SpacingSlider label="Side panel padding" value={spacing.panelPad} min={SPACING_LIMITS.panelPad.min} max={SPACING_LIMITS.panelPad.max} set={(panelPad) => setSpacing({ panelPad })} />
                <div className="col-span-full text-xs font-medium text-mu">Code blocks</div>
                <SpacingSlider label="Body padding X" value={spacing.codePadX} min={SPACING_LIMITS.codePadX.min} max={SPACING_LIMITS.codePadX.max} set={(codePadX) => setSpacing({ codePadX })} />
                <SpacingSlider label="Body padding Y" value={spacing.codePadY} min={SPACING_LIMITS.codePadY.min} max={SPACING_LIMITS.codePadY.max} set={(codePadY) => setSpacing({ codePadY })} />
                <SpacingSlider label="Header padding X" value={spacing.codeHeadPadX} min={SPACING_LIMITS.codeHeadPadX.min} max={SPACING_LIMITS.codeHeadPadX.max} set={(codeHeadPadX) => setSpacing({ codeHeadPadX })} />
                <SpacingSlider label="Header padding Y" value={spacing.codeHeadPadY} min={SPACING_LIMITS.codeHeadPadY.min} max={SPACING_LIMITS.codeHeadPadY.max} set={(codeHeadPadY) => setSpacing({ codeHeadPadY })} />
              </div>
              <div className="flex justify-end">
                <Btn v="ghost" className="px-2 py-1" disabled={!customSpacing} onClick={() => s.patch({ prefs: { ...s.prefs, uiSpacing: {} } })}>Reset spacing</Btn>
              </div>
            </div>
          </details>
        </Anchor>
      </Section>

      <Section title="Messages">
        {row('message-times', 'Message times', <Toggle on={!!s.prefs.showTimestamps} set={(showTimestamps) => s.patch({ prefs: { ...s.prefs, showTimestamps } })} label="Message times" />)}
        {row('message-actions', 'Always show message actions', <Toggle on={!!s.prefs.alwaysShowActions} set={(alwaysShowActions) => s.patch({ prefs: { ...s.prefs, alwaysShowActions } })} label="Always show message actions" />)}
        {row('user-markdown', 'Markdown in your messages', <Toggle on={s.prefs.userMarkdown !== false} set={(userMarkdown) => s.patch({ prefs: { ...s.prefs, userMarkdown } })} label="Markdown in your messages" />)}
        {row('reply-picker', 'Response picker', <Toggle on={s.prefs.showReplyPicker !== false} set={(showReplyPicker) => s.patch({ prefs: { ...s.prefs, showReplyPicker } })} label="Response picker" />)}
        {row('reply-copy', 'Copy button', <Toggle on={s.prefs.showCopyAction !== false} set={(showCopyAction) => s.patch({ prefs: { ...s.prefs, showCopyAction } })} label="Copy button" />)}
        {row('reply-pin', 'Pin button', <Toggle on={s.prefs.showPinAction === true} set={(showPinAction) => s.patch({ prefs: { ...s.prefs, showPinAction } })} label="Pin button" />)}
        {row('reply-bookmark', 'Bookmark button', <Toggle on={s.prefs.showBookmarkAction === true} set={(showBookmarkAction) => s.patch({ prefs: { ...s.prefs, showBookmarkAction } })} label="Bookmark button" />)}
        {row('reply-retry', 'Retry button', <Toggle on={s.prefs.showRetryAction !== false} set={(showRetryAction) => s.patch({ prefs: { ...s.prefs, showRetryAction } })} label="Retry button" />)}
        {row('reply-branch', 'New path button', <Toggle on={s.prefs.showBranchAction === true} set={(showBranchAction) => s.patch({ prefs: { ...s.prefs, showBranchAction } })} label="New path button" />)}
        {row('reply-delete', 'Delete button', <Toggle on={s.prefs.showDeleteAction !== false} set={(showDeleteAction) => s.patch({ prefs: { ...s.prefs, showDeleteAction } })} label="Delete button" />)}
      </Section>

      <Section title="Model picker">
        {row('model-picker-labels', 'Primary label', <Seg v={s.prefs.modelPrimary ?? 'name'} set={(modelPrimary) => {
          const secondary = s.prefs.modelSecondary ?? 'none'
          s.patch({ prefs: { ...s.prefs, modelPrimary, modelSecondary: secondary === modelPrimary ? (modelPrimary === 'name' ? 'id' : 'name') : secondary } })
        }} opts={[["name", "Model name"], ["id", "Model ID"]]} />)}
        {row('model-picker-labels-secondary', 'Secondary label', <Seg v={s.prefs.modelSecondary ?? 'none'} set={(modelSecondary) => s.patch({ prefs: { ...s.prefs, modelSecondary } })} opts={(s.prefs.modelPrimary ?? 'name') === 'name' ? [["provider", "Provider"], ["id", "Model ID"], ["none", "None"]] : [["provider", "Provider"], ["name", "Model name"], ["none", "None"]]} />)}
        <Anchor id="model-picker-pricing">
          <SettingRow label="Show inline pricing" hint="Show input and output prices per million tokens when available.">
            <Toggle on={s.prefs.showPickerPricing} set={(showPickerPricing) => s.patch({ prefs: { ...s.prefs, showPickerPricing } })} label="Show inline pricing" />
          </SettingRow>
        </Anchor>
        {row('model-favorites', 'Show Favorites section', <Toggle on={s.prefs.favoritesSection !== false} set={(favoritesSection) => s.patch({ prefs: { ...s.prefs, favoritesSection } })} label="Show Favorites section" />)}
        <Anchor id="model-favorites-provider">
          <SettingRow label="Hide favorites from provider lists"><Toggle on={s.prefs.hideFavoritesInProviders !== false} set={(hideFavoritesInProviders) => s.patch({ prefs: { ...s.prefs, hideFavoritesInProviders } })} label="Hide favorites from provider lists" /></SettingRow>
        </Anchor>
        <SettingRow label="Show provider beside favorite names"><Toggle on={s.prefs.hideFavoriteProvider !== true} set={(show) => s.patch({ prefs: { ...s.prefs, hideFavoriteProvider: !show } })} label="Show provider beside favorite names" /></SettingRow>
        {(s.favs?.length ?? 0) > 0 && (
          <div className="space-y-2 py-3">
            {(s.favs ?? []).map((ref) => {
              const [id, model] = splitHelperRef(ref)
              const e = s.eps.find((x) => x.id === id)
              return (
                <div key={ref} className="flex items-center gap-2 rounded-lg bg-surf px-2.5 py-2 text-sm">
                  <Star size={13} className="shrink-0 fill-current text-ac" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{e ? `${e.name} · ${modelNameOf(e, model)}` : 'Removed endpoint'}</span>
                  <button type="button" onClick={() => s.patch({ favs: (s.favs ?? []).filter((x) => x !== ref) })} title="Remove from favorites" aria-label="Remove from favorites" className="grid size-6 shrink-0 place-items-center rounded-md text-mu hover:bg-hov hover:text-tx"><X size={14} /></button>
                </div>
              )
            })}
            <button type="button" onClick={() => s.patch({ favs: [] })} className="text-xs text-mu hover:text-er">Clear all favorites</button>
          </div>
        )}
      </Section>

      <Section title="Layout">
        {row('chat-width', 'Message width', <Seg v={s.prefs.chatWidth} set={(chatWidth) => s.patch({ prefs: { ...s.prefs, chatWidth } })} opts={[["narrow", "Narrow"], ["standard", "Standard"], ["wide", "Wide"]]} />)}
        {row('glass-composer', 'Glass composer', <Toggle on={s.prefs.glassComposer !== false} set={(glassComposer) => s.patch({ prefs: { ...s.prefs, glassComposer } })} label="Glass composer" />)}
        {s.prefs.glassComposer !== false && <>
          {row('glass-blur', `Composer blur · ${s.prefs.glassBlur ?? 14}px`, <RangeSlider label="Glass composer blur" min={0} max={40} step={1} value={s.prefs.glassBlur ?? 14} set={(v) => s.patch({ prefs: { ...s.prefs, glassBlur: Math.round(v) } })} className="w-52 max-w-full" />)}
          {row('glass-opacity', `Composer opacity · ${s.prefs.glassOpacity ?? 80}%`, <RangeSlider label="Glass composer opacity" min={20} max={100} step={5} value={s.prefs.glassOpacity ?? 80} set={(v) => s.patch({ prefs: { ...s.prefs, glassOpacity: Math.round(v) } })} className="w-52 max-w-full" />)}
        </>}
        {row('reduce-transparency', 'Reduce transparency', <Toggle on={s.prefs.reduceTransparency === true} set={(reduceTransparency) => s.patch({ prefs: { ...s.prefs, reduceTransparency } })} label="Reduce transparency" />)}
        {row('high-contrast', 'High contrast', <Toggle on={s.prefs.highContrast === true} set={(highContrast) => s.patch({ prefs: { ...s.prefs, highContrast } })} label="High contrast" />)}
        {row('settings-tabs', 'Settings tabs', <Seg label="Settings tabs" v={s.prefs.settingsTabs ?? 'vertical'} set={(settingsTabs) => s.patch({ prefs: { ...s.prefs, settingsTabs } })} opts={[["vertical", "Vertical"], ["horizontal", "Horizontal"]]} />)}
        {row('settings-opacity', `Overlay dimming · ${s.prefs.settingsOpacity}%`, <RangeSlider label="Settings background opacity" min={0} max={100} step={5} value={s.prefs.settingsOpacity} set={(settingsOpacity) => s.patch({ prefs: { ...s.prefs, settingsOpacity } })} className="w-52 max-w-full" />)}
      </Section>

      <Section title="Text and code" hint="Choose fonts in Theme. These options change size and code layout.">
        {row('text-size', `Text size · ${s.prefs.textScale ?? 100}%`, <RangeSlider label="Text size" min={85} max={135} step={5} value={s.prefs.textScale ?? 100} set={(textScale) => s.patch({ prefs: { ...s.prefs, textScale } })} className="w-52 max-w-full" />)}
        {row('code-wrap', 'Wrap long code lines', <Toggle on={!!s.prefs.codeWrap} set={(codeWrap) => s.patch({ prefs: { ...s.prefs, codeWrap } })} label="Wrap long code lines" />)}
        {row('code-line-numbers', 'Code line numbers', <Toggle on={s.prefs.codeLines === true} set={(codeLines) => s.patch({ prefs: { ...s.prefs, codeLines } })} label="Code line numbers" />)}
        {row('code-max-height', `Code block height · ${s.prefs.codeMaxHeight ? `${s.prefs.codeMaxHeight}px` : 'No cap'}`, <RangeSlider label="Code block maximum height" min={0} max={1200} step={40} value={s.prefs.codeMaxHeight ?? 0} set={(codeMaxHeight) => s.patch({ prefs: { ...s.prefs, codeMaxHeight } })} className="w-52 max-w-full" />)}
      </Section>
    </Panel>
  )
}
