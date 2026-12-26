const { chromium } = require("@playwright/test");
(async () => {
  const browser = await chromium.launch(process.argv[2] === "chrome" ? { channel: "chrome" } : {});
  const page = await browser.newPage(); await page.setContent("<h1>ok</h1>");
  console.log(browser.version(), await page.textContent("h1")); await browser.close();
})();
