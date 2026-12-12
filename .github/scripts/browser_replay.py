"""Offline Ghost Battle layout and camera regression checks against local Vite."""
import math
import os
from playwright.sync_api import sync_playwright

# The tall aspect ratio reproduces the former SVG overflow. Use two laps of
# the same driver to check that selecting one ghost never moves the other.
SESSION = "2026_camera_test_gp_race"
PORT = os.getenv("FRONTWING_UI_PORT", "5173")


def fixture(lap):
    seconds = 80 + lap
    return {
        "source": "test",
        "xy": [[i * seconds / 240, 130 * math.cos(i * math.pi / 120),
                920 * math.sin(i * math.pi / 120)] for i in range(241)],
        "car": [[i * 16, i * seconds / 240, 170, 80, 0] for i in range(241)],
    }


def verify(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/ghost-battle/drivers-teams?*", lambda r: r.fulfill(json={"drivers": []}))
    page.route("**/sessions/*/briefing", lambda r: r.fulfill(json={
        "id": SESSION, "year": 2026, "name": "Test circuit",
        "drivers": [{"code": "AAA", "team": "Example"}],
    }))
    page.route("**/sessions/*/evidence", lambda r: r.fulfill(json={
        "laps": [{"driver": "AAA", "lap": lap, "car": True, "position": True} for lap in (1, 2)],
    }))
    page.route("**/sessions/*/laps/AAA/*", lambda r: r.fulfill(json=fixture(int(r.request.url[-1]))))
    page.goto(f"http://127.0.0.1:{PORT}/ghost-battle/{SESSION}/laps?a=AAA&la=1&b=AAA&lb=2&m=350")
    stage = page.locator(".replay-stage")
    stage.locator("canvas").wait_for()
    page.get_by_label("Follow driver", exact=True).select_option(label="AAA L2")
    page.get_by_role("button", name="Onboard", exact=True).click()
    assert stage.get_attribute("data-camera") == "onboard"
    page.get_by_role("button", name="Circuit", exact=True).click()
    stage.scroll_into_view_if_needed()

    def render():
        # Demand-rendered WebGL may publish one frame after input.
        page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())) )")
        return stage.screenshot()

    initial = render()
    views = []
    for fraction in (0.21, 0.79):
        box = stage.bounding_box()
        page.mouse.move(box["x"] + fraction * box["width"], box["y"] + box["height"] / 2)
        page.mouse.wheel(0, -1400)
        views.append(render())
        page.get_by_role("button", name="Reset camera").click()
        assert render() == initial, "Reset should restore the fitted camera"
    assert len(set([initial, *views])) == 3, "Zoom must follow the pointer"

    page.get_by_role("button", name="2D", exact=True).click()
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({"width": width, "height": 820})
        assert stage.evaluate("""panel => {
          const rect = panel.getBoundingClientRect();
          const route = panel.querySelector('.replay-plan path').getBoundingClientRect();
          return rect.height <= innerHeight * .65 && route.width > 0 && route.height > 0 &&
            route.left >= rect.left && route.right <= rect.right &&
            route.top >= rect.top && route.bottom <= rect.bottom &&
            document.documentElement.scrollWidth <= innerWidth;
        }"""), f"Track exceeds replay panel at {width}px"
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel=os.getenv("FRONTWING_BROWSER_CHANNEL"), args=["--enable-unsafe-swiftshader"]
        )
        try:
            verify(browser.new_page(reduced_motion="reduce"))
            print("Replay cameras, off-centre zoom, reset and responsive track bounds passed")
        finally:
            browser.close()
