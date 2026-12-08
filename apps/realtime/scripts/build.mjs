// Bundles the realtime server for production. Workspace packages (@dmhr/*) ship TypeScript source, so they are
// bundled in; third-party packages stay external and are installed in the Docker image.
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  logLevel: "info",
  plugins: [
    {
      name: "externalize-third-party",
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) =>
          args.path.startsWith("@dmhr/") ? undefined : { path: args.path, external: true },
        );
      },
    },
  ],
});
