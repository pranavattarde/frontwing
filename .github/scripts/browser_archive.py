"""Run against the disposable CI database and local Vite development server."""
import os
from uuid import uuid4
from playwright.sync_api import sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel=os.getenv("FRONTWING_BROWSER_CHANNEL"))
    try:
        page = browser.new_page()
        page.goto("http://127.0.0.1:" + os.getenv("FRONTWING_UI_PORT", "5173") + "/privacy")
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
    finally:
        browser.close()
