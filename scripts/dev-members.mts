// npm run members:dev: previews the gated pages with live reload, drafts included and no login.
// Edit them in ../allergyguide-private/private-tools/pages; content/members is a throwaway copy

import { spawn } from "node:child_process";
import { cpSync, rmSync, watch } from "node:fs";

const SOURCE = "../allergyguide-private/private-tools/pages";
const COPY = "content/members";

const sync = () => {
	rmSync(COPY, { recursive: true, force: true });
	cpSync(SOURCE, COPY, { recursive: true });
};
sync();

let timer: NodeJS.Timeout;
watch(SOURCE, { recursive: true }, () => {
	clearTimeout(timer);
	timer = setTimeout(sync, 100);
});

const zola = spawn("zola", ["serve", "--drafts"], { stdio: "inherit" });
// Outlive zola so the copy is always removed: a leftover would end up in the next public build
for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => zola.kill(signal));
}
const stop = (code: number | null) => {
	rmSync(COPY, { recursive: true, force: true });
	process.exit(code ?? 0);
};
zola.on("exit", stop);
zola.on("error", (err) => {
	console.error("Could not start zola:", err.message);
	stop(1);
});
