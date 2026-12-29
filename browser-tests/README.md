# Optional browser integration test

Build the app first with `npm run build`. In a Python 3 environment, run these commands at the project root.

```sh
python -m pip install playwright
python -m playwright install chromium
python browser-tests/guided.py
python browser-tests/flows.py
python browser-tests/scan.py
python browser-tests/app.py
python browser-tests/all.py
```

The guided test checks example cancellation, matching and differing plans, unknown and stale replies, summary downloads, saved plans, narrow screens and mode switching. It uses simulated replies and checks for network requests.

The developer test opens the local file in Chromium, checks both examples and the guided mismatch, saves and reloads a project, checks the change summary, exports a report, checks narrow-screen layout, imports a separate plan and SQL, and verifies that an invalid table causes a setup error. It also checks for HTTP requests from the page.

The browser flow also checks the before-and-after example, downloadable review summary, in-tab history, and joining multiple selected files by name.

The developer flow also checks before-and-after lines in the downloaded report, previews and cancels a guided import, and applies both in-memory and saved plans while keeping SQL and sample fields intact.

The project check test runs a two-table example, checks the result and the saved report, tries broken SQL, checks a narrow screen and checks for HTTP requests.

The app files test builds a made-up project folder in a temporary directory, checks that a planted key is reported without being shown, that dependency folders are skipped, and that no HTTP requests are made.
