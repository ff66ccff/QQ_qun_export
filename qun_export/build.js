const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const DIST = path.join(ROOT, "dist");
if (!fs.existsSync(DIST)) fs.mkdirSync(DIST, { recursive: true });

const parts = ["header.txt", "src/ua-fix.js", "src/core.js", "src/ui.js", "src/main.js"];
const out = parts
  .map((p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\s+$/, ""))
  .join("\n\n");

const dest = path.join(DIST, "qun_export.user.js");
fs.writeFileSync(dest, out);
console.log("Built", dest, "(" + out.length + " bytes)");
