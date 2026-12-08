// Fails when a message key exists in one language but not the other (ARCHITECTURE §14).
import { readFileSync } from "node:fs";
import path from "node:path";
import { locales } from "../src/index";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === "string" ? [`${prefix}${k}`] : flatten(v, `${prefix}${k}.`),
  );
}

const keys = Object.fromEntries(
  locales.map((l) => [
    l,
    new Set(
      flatten(JSON.parse(readFileSync(path.resolve(import.meta.dirname, `../messages/${l}.json`), "utf8")) as Tree),
    ),
  ]),
);

let problems = 0;
for (const a of locales) {
  for (const b of locales) {
    if (a === b) continue;
    for (const k of keys[a] ?? []) {
      if (!keys[b]?.has(k)) {
        console.error(`✖ "${k}" is in ${a}.json but missing from ${b}.json`);
        problems++;
      }
    }
  }
}
if (problems) process.exit(1);
console.log(`✔ ${locales.join(" and ")} catalogues have the same ${keys[locales[0]]?.size} keys.`);
