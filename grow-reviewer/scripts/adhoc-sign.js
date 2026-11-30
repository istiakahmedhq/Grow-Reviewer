// After packaging, sign the app ad-hoc (no Apple developer account): without a valid signature an Apple-silicon Mac refuses to open it ("damaged").
// For the universal build the two per-architecture copies (…-temp) must stay untouched so they can be merged; the merged app is signed once.
const { execFileSync } = require("child_process"), path = require("path");
exports.default = async ctx => {
  if (ctx.electronPlatformName !== "darwin" || /-temp$/.test(ctx.appOutDir)) return;
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  console.log("  • ad-hoc signed and verified:", app);
};
