import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import postcss from "postcss";

const root = resolve(import.meta.dir, "../..");
const styles = "apps/web/src";
const tokenPath = `${styles}/app/design/tokens.css`;

function generatedHeader(css: string) {
  const digest = createHash("sha256").update(css).digest("hex");
  return `/* Generated from Open Design tokens.css by design:sync. SHA-256: ${digest} */\n`;
}

async function fromDesign(directory: string) {
  const path = resolve(directory, "tokens.css");
  const sheet = postcss.parse(await Bun.file(path).text(), { from: path });
  if (
    ![":root", '[data-theme="dark"]'].every((selector) =>
      sheet.nodes.some((node) => node.type === "rule" && node.selector === selector),
    )
  ) {
    throw new Error(`Expected Open Design light and dark tokens in ${path}`);
  }
  sheet.walkComments((comment) => {
    comment.remove();
  });

  const formatted = Bun.spawnSync(
    [process.execPath, "--bun", "biome", "format", "--stdin-file-path", tokenPath],
    { cwd: root, stdin: Buffer.from(sheet.toString()), stdout: "pipe", stderr: "pipe" },
  );
  if (!formatted.success) {
    throw new Error(formatted.stderr.toString());
  }
  const css = formatted.stdout.toString().trimStart();
  return generatedHeader(css) + css;
}

async function check(directory?: string) {
  const snapshot = await Bun.file(join(root, tokenPath)).text();
  const firstLine = snapshot.indexOf("\n") + 1;
  if (snapshot.slice(0, firstLine) !== generatedHeader(snapshot.slice(firstLine))) {
    throw new Error(
      "Token snapshot changed. Run design:sync from the Open Design project.",
    );
  }
  if (directory && snapshot !== (await fromDesign(directory))) {
    throw new Error(
      "Open Design tokens have changed. Run design:sync to update the snapshot.",
    );
  }
  const tokens = new Set<string>();

  postcss.parse(snapshot).walkDecls(/^--/, ({ prop }) => {
    tokens.add(prop);
  });

  const errors: string[] = [];
  for (const file of new Bun.Glob(`${styles}/**/*.css`).scanSync({ cwd: root })) {
    if (file === tokenPath) {
      continue;
    }
    const sheet = postcss.parse(await Bun.file(join(root, file)).text(), { from: file });
    const variables = new Set(tokens);

    sheet.walkDecls(/^--/, (declaration) => {
      if (tokens.has(declaration.prop)) {
        errors.push(
          `${file}:${declaration.source?.start?.line}: cannot override ${declaration.prop}`,
        );
      }

      variables.add(declaration.prop);
    });
    sheet.walkDecls((declaration) => {
      const location = `${file}:${declaration.source?.start?.line}`;
      if (
        /\b(?:light-dark|rgba?|hsla?|hwb|oklch|oklab|lch|lab|color)\(/i.test(
          declaration.value,
        )
      ) {
        errors.push(`${location}: use an Open Design color token`);
      }
      for (const [, name] of declaration.value.matchAll(/var\(\s*(--[\w-]+)/g)) {
        if (name && !variables.has(name)) {
          errors.push(`${location}: unknown CSS variable ${name}`);
        }
      }
    });
  }
  if (errors.length) {
    throw new Error(errors.join("\n"));
  }
}

const directory = process.argv[3] || process.env.OPEN_DESIGN_DIR;
if (process.argv[2] === "sync" && directory) {
  await Bun.write(join(root, tokenPath), await fromDesign(directory));
} else if (process.argv[2] === "check") {
  await check(directory);
} else {
  throw new Error(
    "Usage: bun run design:sync <Open Design project directory> or bun run check:design",
  );
}
