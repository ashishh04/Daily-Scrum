// Builds harness.html: the published page wrapped in a document, with a mock
// window.claude and fictional data loaded first. Used only for local testing
// and for capturing thumb.png; never published.
import { readFileSync, writeFileSync } from "node:fs";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const inject = [
  '<script src="test/fixtures.js"></script>',
  '<script src="test/mock-claude.js"></script>',
  '<script src="app.js"></script>'
].join("\n");
if (!page.includes('<script src="app.js"></script>')) throw new Error("index.html no longer loads app.js");
const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>
${page.replace('<script src="app.js"></script>', inject)}
</body></html>
`;
writeFileSync(new URL("../harness.html", import.meta.url), doc);
console.log("harness.html written");
