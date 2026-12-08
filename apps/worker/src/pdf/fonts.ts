import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// D23: IBM Plex embedded in PDFs. Fonts are inlined as data URLs so templates load nothing
// from the network (the renderer blocks all requests).
const require = createRequire(import.meta.url);

const faces = [
  {
    family: "IBM Plex Sans Arabic",
    weight: 400,
    file: "@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-400-normal.woff2",
  },
  {
    family: "IBM Plex Sans Arabic",
    weight: 600,
    file: "@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-600-normal.woff2",
  },
  {
    family: "IBM Plex Sans Arabic",
    weight: 700,
    file: "@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-700-normal.woff2",
  },
  {
    family: "IBM Plex Sans",
    weight: 400,
    file: "@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2",
  },
  {
    family: "IBM Plex Sans",
    weight: 600,
    file: "@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2",
  },
  {
    family: "IBM Plex Sans",
    weight: 700,
    file: "@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-700-normal.woff2",
  },
] as const;

let css: string | undefined;

/** @font-face rules for every PDF template. Built once per process. */
export function pdfFontCss(): string {
  css ??= faces
    .map(({ family, weight, file }) => {
      const data = readFileSync(require.resolve(file)).toString("base64");
      return `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;src:url(data:font/woff2;base64,${data}) format("woff2");}`;
    })
    .join("\n");
  return css;
}
