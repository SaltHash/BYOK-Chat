"""Drive the colour picker with real mouse input and capture evidence.

Run from the project root:  python3 agents_storage/verify-picker.py
"""
import re
from playwright.sync_api import sync_playwright
from PIL import Image

OUT = 'agents_storage/screenshots'
BASE = 'http://localhost:5173/#settings/appearance'


def hexes(page):
    label = page.locator('button[aria-label*="Open color picker"]').first.get_attribute('aria-label')
    return re.search(r'#[0-9a-f]{6}', label, re.I).group(0)


def sat(hexstr):
    r, g, b = (int(hexstr[i:i + 2], 16) for i in (1, 3, 5))
    hi, lo = max(r, g, b), min(r, g, b)
    return 0 if hi == 0 else (hi - lo) / hi


def open_picker(page):
    page.goto(BASE)
    page.wait_for_load_state('networkidle')
    page.get_by_role('button', name='Settings', exact=True).click()
    page.get_by_role('button', name='Appearance', exact=True).click()
    page.evaluate("""() => {
        const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim() === 'Custom')
        b && b.click()
    }""")
    page.wait_for_timeout(300)
    page.locator('button[aria-label*="Open color picker"]').first.click()
    panel = page.locator('[role="dialog"][aria-label$="picker"]')
    panel.wait_for()
    area = page.locator('[role="slider"][aria-label*="saturation and brightness"]')
    area.wait_for()
    return panel, area, area.bounding_box()


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1500, 'height': 1000}, device_scale_factor=2)
    panel, area, box = open_picker(page)

    print('start            ', hexes(page))

    # --- issue 1: drag off the left edge, then off the top edge, button held
    cx, cy = box['x'] + box['width'] * 0.75, box['y'] + box['height'] * 0.3
    page.mouse.move(cx, cy)
    page.mouse.down()
    page.wait_for_timeout(120)
    inside = hexes(page)
    page.mouse.move(box['x'] - 70, cy, steps=8)          # past the left edge
    page.wait_for_timeout(150)
    left = hexes(page)
    panel.screenshot(path=f'{OUT}/picker-1-drag-left.png')
    page.mouse.move(box['x'] + box['width'] * 0.75, box['y'] - 70, steps=8)  # past the top edge
    page.wait_for_timeout(150)
    above = hexes(page)
    panel.screenshot(path=f'{OUT}/picker-1-drag-above.png')
    page.mouse.up()
    print('drag inside      ', inside)
    print('drag off left    ', left)
    print('drag off top     ', above)

    # --- issue 2: the top of the square must show colour, not white
    page.mouse.click(box['x'] + box['width'] * 0.5, box['y'] + 3)
    page.wait_for_timeout(150)
    top_mid = hexes(page)
    page.mouse.click(box['x'] + box['width'] - 4, box['y'] + 3)
    page.wait_for_timeout(150)
    top_right = hexes(page)
    panel.screenshot(path=f'{OUT}/picker-2-top.png')
    area.screenshot(path=f'{OUT}/picker-2-square.png')
    print('top centre       ', top_mid, 'sat', round(sat(top_mid), 2))
    print('top right        ', top_right, 'sat', round(sat(top_right), 2))

    # --- issue 3: close-up of the square's edges and corners
    page.mouse.click(box['x'] + box['width'] * 0.62, box['y'] + box['height'] * 0.28)
    page.wait_for_timeout(150)
    area.screenshot(path=f'{OUT}/picker-3-square.png')
    im = Image.open(f'{OUT}/picker-3-square.png')
    w, h = im.size
    im.crop((0, 0, int(w * 0.3), int(h * 0.3))).resize((int(w * 0.3) * 4, int(h * 0.3) * 4), Image.NEAREST).save(f'{OUT}/picker-3-corner-tl.png')
    im.crop((int(w * 0.7), 0, w, int(h * 0.3))).resize((int(w * 0.3) * 4, int(h * 0.3) * 4), Image.NEAREST).save(f'{OUT}/picker-3-corner-tr.png')
    im.crop((0, int(h * 0.7), int(w * 0.3), h)).resize((int(w * 0.3) * 4, int(h * 0.3) * 4), Image.NEAREST).save(f'{OUT}/picker-3-corner-bl.png')

    # put the reader's theme back
    page.keyboard.press('Escape')
    page.evaluate("""() => {
        const hexInput = document.querySelector('[role="dialog"][aria-label$="picker"] input')
        if (hexInput) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
            setter.call(hexInput, '#d68cf0')
            hexInput.dispatchEvent(new Event('input', { bubbles: true }))
        }
        const plum = [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim() === 'Plum')
        plum && plum.click()
    }""")
    page.wait_for_timeout(200)
    print('restored theme   ', page.evaluate("document.documentElement.dataset.t"))
    browser.close()
