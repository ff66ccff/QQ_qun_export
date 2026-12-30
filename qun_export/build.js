const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const parts = ["header.txt", "src/ua-fix.js", "src/core.js", "src/ui.js", "src/main.js"];
const out = parts
  .map((p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n").trimEnd())
  .join("\n\n") + "\n";

const check = process.argv.includes("--check");
for (const dir of ["dist", ".."]) {
  const dest = path.join(ROOT, dir, "qun_export.user.js");
  if (check) {
    if (!fs.existsSync(dest) || fs.readFileSync(dest, "utf8") !== out) {
      console.error("Missing or stale bundle:", dest, "— run npm run build");
      process.exitCode = 1;
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, out);
    console.log("Built", dest, "(" + Buffer.byteLength(out) + " bytes)");
  }
}
