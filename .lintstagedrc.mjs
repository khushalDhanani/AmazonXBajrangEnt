import path from "node:path";

const packageByPrefix = [
  ["apps/web/", "@amazonxbaj/web"],
  ["apps/worker/", "@amazonxbaj/worker"],
  ["packages/db/", "@amazonxbaj/db"],
  ["packages/shared/", "@amazonxbaj/shared"],
  ["packages/spapi/", "@amazonxbaj/spapi"],
];

function buildEslintCommands(files) {
  const grouped = new Map();

  for (const file of files) {
    const relFromRoot = path.relative(process.cwd(), file).replaceAll("\\", "/");
    const match = packageByPrefix.find(([prefix]) => relFromRoot.startsWith(prefix));
    if (!match) continue;

    const [prefix, pkgName] = match;
    const relFromPkg = relFromRoot.slice(prefix.length);
    const list = grouped.get(pkgName) ?? [];
    list.push(JSON.stringify(relFromPkg));
    grouped.set(pkgName, list);
  }

  return [...grouped.entries()].map(
    ([pkgName, pkgFiles]) =>
      `pnpm --filter ${pkgName} exec eslint --max-warnings=0 ${pkgFiles.join(" ")}`,
  );
}

export default {
  "*.{ts,tsx,js,jsx,mjs,mts}": (files) => [
    ...buildEslintCommands(files),
    `prettier --write ${files.map((file) => JSON.stringify(file)).join(" ")}`,
  ],
  "*.{json,md,yml,yaml,css}": (files) =>
    `prettier --write ${files.map((file) => JSON.stringify(file)).join(" ")}`,
};
