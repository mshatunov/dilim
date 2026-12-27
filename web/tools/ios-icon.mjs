// Renders public/icon.svg to the 1024×1024 opaque App Store icon (iOS rounds the corners).
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
const svg = readFileSync("public/icon.svg", "utf8").replace('rx="96" ', "");
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.setContent(`<style>body{margin:0}svg{display:block;width:1024px;height:1024px}</style>${svg}`);
await page.screenshot({ path: "../ios/Dilim/Assets.xcassets/AppIcon.appiconset/icon-1024.png" });
await browser.close();
