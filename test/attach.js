// Attaches to the window of a running copy of the app.
const { chromium } = require('playwright-core');
module.exports = async (port) => {
  const end = Date.now() + 40000;
  for (;;) {
    try {
      const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const pg = b.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('http://127.0.0.1:'));
      if (pg) return pg;
      await b.close();
    } catch (e) { if (Date.now() > end) throw e; }
    if (Date.now() > end) throw new Error('the window never opened');
    await new Promise((r) => setTimeout(r, 500));
  }
};
