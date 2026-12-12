"""Run against the disposable CI database and local Vite development server."""
import os
from uuid import uuid4
from playwright.sync_api import sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel=os.getenv("FRONTWING_BROWSER_CHANNEL"))
    try:
        page = browser.new_page()
        page.goto("http://127.0.0.1:" + os.getenv("FRONTWING_UI_PORT", "5173") + "/privacy")
        # The reading pages use static HTML; the theme must survive crossing the SPA boundary.
        page.get_by_role("button", name="Dark", exact=True).click()
        page.goto("http://127.0.0.1:" + os.getenv("FRONTWING_UI_PORT", "5173") + "/guides/f1-telemetry/")
        assert page.get_by_role("button", name="Dark", exact=True).get_attribute("aria-pressed") == "true"
        page.get_by_role("button", name="Light", exact=True).click()
        page.get_by_role("link", name="FrontWing home").click()
        assert page.get_by_role("button", name="Light", exact=True).get_attribute("aria-pressed") == "true"
        group_id = page.evaluate("""async email => {
            const api = await import('/src/lib/api.js');
            await api.registerUser(email, crypto.randomUUID(), 'Archive test');
            const group = await api.createGroup('Qualifying');
            await api.renameGroup(group.id, 'Race day');
            return group.id;
        }""", uuid4().hex + "@example.invalid")
        page.reload()
        restored = page.evaluate("""async id => {
            const api = await import('/src/lib/api.js');
            return (await api.fetchGroups()).find(group => group.id === id)?.name;
        }""", group_id)
        assert restored == "Race day", "Archive edit did not survive a browser reload"
        races = []
        for index, name in enumerate(("First", "Second")):
            races.append({"round": index + 1, "name": name, "session_id": "2026_" + name.lower() + "_gp_race"})
        published = races[:1]
        page.route("**/ghost-battle/available-years", lambda route: route.fulfill(json={"years": [2026]}))
        page.route("**/ghost-battle/available-gps?*", lambda route: route.fulfill(json={"gps": list(published)}))
        page.route("**/ghost-battle/drivers-teams?*", lambda route: route.fulfill(json={"teams": [], "drivers": []}))
        page.clock.install()
        page.goto("http://127.0.0.1:" + os.getenv("FRONTWING_UI_PORT", "5173") + "/ghost-battle")
        page.wait_for_function("document.querySelector('#gp-select')?.value === '2026_first_gp_race'")
        published.append(races[1])
        page.clock.fast_forward(300000)
        page.wait_for_function("document.querySelector('#gp-select')?.value === '2026_second_gp_race'")
        page.locator("#gp-select").select_option(races[0]["session_id"])
        page.clock.fast_forward(300000)
        assert page.locator("#gp-select").input_value() == races[0]["session_id"]
    finally:
        browser.close()
