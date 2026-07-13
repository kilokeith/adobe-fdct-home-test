// Does Sharp render text with a font you KNOW exists? (sans-serif always resolves)
const sharp = require("sharp");
const svg = Buffer.from(
  `<svg width="400" height="200"><text x="20" y="100" font-family="sans-serif" font-size="48" fill="red">TEST 123</text></svg>`,
);
sharp({ create: { width: 400, height: 200, channels: 4, background: "#fff" } })
  .composite([{ input: svg, top: 0, left: 0 }])
  .png()
  .toFile("font-test.png")
  .then(() =>
    console.log("open font-test.png — if you see red TEST 123, Sharp is fine and your brand font is the problem"),
  );
