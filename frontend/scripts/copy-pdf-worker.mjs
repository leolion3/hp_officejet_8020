import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const src = resolve(root, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs");
const dstDir = resolve(root, "public");
const dst = resolve(dstDir, "pdf.worker.min.js");

if (!existsSync(src)) {
  console.warn("[copy-pdf-worker] pdfjs-dist worker not found at:", src);
  process.exit(0);
}

mkdirSync(dstDir, { recursive: true });
copyFileSync(src, dst);
