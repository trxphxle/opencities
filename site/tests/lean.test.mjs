import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { named, need, SAMPLE } from "../scripts/lean.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url)), script = fileURLToPath(new URL("../scripts/lean.mjs", import.meta.url));

test("each check gets the places that it needs, and all of them when shared code or an odd name leaves doubt", () => {
  const city = ["places/th/nan/scene.json", "places/th/nan/place.json", "places/it/rome/buildings/w1.json", "site/src/app/page.tsx"];
  assert.deepEqual(need("places", city), ["it/rome", "th/nan"]);
  assert.deepEqual(need("places", ["docs/a.md"]), []);
  for (const shared of ["packages/opencities/src/check.mjs", "package-lock.json", "examples/links.json", ".github/workflows/check.yml", "site/scripts/check-neighbors.mjs", "site/scripts/lean.mjs"]) assert.equal(need("places", [...city, shared]), null, shared);
  assert.deepEqual(need("build", city), ["it/rome", "th/nan", ...SAMPLE.filter((id) => id !== "it/rome")]);
  assert.deepEqual(need("tests", [...city, "packages/opencities/src/check.mjs"]), ["it/rome", "th/nan"]);
  for (const kind of ["places", "build", "tests"]) for (const odd of ["places/th/Nan/scene.json", "places/th/a\nB=1/scene.json", "places/x$(id)/y/scene.json"]) assert.equal(need(kind, [...city, odd]), null, odd);
});

test("the tests get every place that one of them names, and no other word that looks like one", () => {
  const ids = ["gb/london", "us/new-york", "us/york", "us/new", "fr/paris"];
  assert.deepEqual(named(['read("us/new-york")', "../../places/gb/london/scene.json and bus/york, us/new-yorker", "no/where"], ids), ["gb/london", "us/new-york"]);
});

test("the sample has every kind of file and setting that five places or more have", () => {
  const folders = readdirSync(join(root, "places")).flatMap((c) => (c.startsWith(".") ? [] : readdirSync(join(root, "places", c)).map((n) => `${c}/${n}`))).filter((id) => existsSync(join(root, "places", id, "place.json")));
  // Only the commands that make a place read these.
  // The names come from git too, because a pull request downloads only some of the files.
  const has = {}; for (const f of execFileSync("git", ["ls-files", "-z", "places"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0")) { const [, c, n, k] = f.split("/"); if (k) (has[`${c}/${n}`] ??= new Set()).add(k); }
  const same = /\.md$|^(?:\.DS_Store|completed|unfinished|private|elevation|most|heights|photoSpots)$/, by = {};
  for (const id of folders) for (const k of [...new Set([...(has[id] ?? []), ...readdirSync(join(root, "places", id))]), ...Object.keys(JSON.parse(readFileSync(join(root, "places", id, "place.json"), "utf8")))]) if (!same.test(k)) (by[k] ??= []).push(id);
  const missing = Object.entries(by).filter(([, ids]) => ids.length >= 5 && !ids.some((id) => SAMPLE.includes(id))).map(([k, ids]) => `${k}, as in ${ids[0]}`);
  assert.deepEqual(missing, [], "Add a place with it to SAMPLE in site/scripts/lean.mjs");
});

test("a checkout holds what changed, a little of the rest, and every map that overlaps", () => {
  const at = mkdtempSync(join(tmpdir(), "lean-")), git = (...a) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...a], { cwd: at, encoding: "utf8" }).trim();
  try {
    const put = (file, x) => { mkdirSync(dirname(join(at, file)), { recursive: true }); writeFileSync(join(at, file), JSON.stringify(x)); };
    for (const [id, lat] of [["us/a", 40], ["us/b", 40.02], ["us/c", 50]]) { put(`places/${id}/place.json`, { center: [lat, -75], reach: 2000 }); for (const f of ["scene.json", "facts.json", "border.json", "models/x.json", "houses.json", "buildings/w1.json"]) put(`places/${id}/${f}`, {}); }
    put("site/a.json", {}); git("init", "-q"); git("add", "-A"); git("commit", "-qm", "1");
    put("places/us/a/models/x.json", { changed: 1 }); git("commit", "-qam", "2");
    const env = join(at, ".git/env"), run = (...a) => { writeFileSync(env, ""); execFileSync("node", [script, ...a], { cwd: at, env: { ...process.env, GITHUB_ENV: env } }); return readFileSync(env, "utf8"); }, here = (f) => existsSync(join(at, f));
    assert.equal(run("places", "HEAD^1", "HEAD"), "NEIGHBORS_OF=us/a\n");
    for (const f of ["site/a.json", "places/us/a/models/x.json", "places/us/a/scene.json", "places/us/b/scene.json", "places/us/c/place.json", "places/us/c/border.json", "places/us/c/buildings/w1.json"]) assert.ok(here(f), f);
    for (const f of ["places/us/b/models/x.json", "places/us/b/facts.json", "places/us/c/scene.json"]) assert.ok(!here(f), f);
    assert.equal(run("these", "us/c"), "PREPARE_ONLY=us/c\n");
    assert.ok(here("places/us/c/scene.json") && !here("places/us/a/scene.json"));
    mkdirSync(join(at, "site/tests")); writeFileSync(join(at, "site/tests/b.test.mjs"), 'open("us/b");\n'); git("add", "site/tests"); git("commit", "-qm", "a test");
    assert.equal(run("tests", "HEAD^1", "HEAD"), "", "it only downloads");
    for (const f of ["site/tests/b.test.mjs", "places/us/b/scene.json", "places/us/b/models/x.json", "places/us/c/houses.json", "places/us/c/place.json"]) assert.ok(here(f), f);
    for (const f of ["places/us/a/scene.json", "places/us/c/scene.json"]) assert.ok(!here(f), f);
    put("package.json", {}); git("add", "package.json"); git("commit", "-qm", "3");
    assert.equal(run("places", "HEAD^1", "HEAD"), "");
    assert.ok(here("places/us/b/models/x.json"), "shared code brings everything back");
    assert.throws(() => execFileSync("node", [script, "these", "us/a;id"], { cwd: at, stdio: "ignore" }));
  } finally { rmSync(at, { recursive: true, force: true }); }
});

test("only pull requests and the fast lane get fewer places. Main, the slow lane and a release check them all", () => {
  const read = (f) => readFileSync(join(root, ".github/workflows", f), "utf8"), check = read("check.yml");
  for (const [step] of check.matchAll(/- name: Download the places.*\n.*\n.*lean\.mjs.*/g)) assert.match(step, /if: github\.event_name == 'pull_request'/);
  assert.equal(check.match(/lean\.mjs/g).length, 3);
  for (const line of check.match(/sparse-checkout: .*src.*/g)) assert.match(line, /github\.event_name == 'pull_request' && .* \|\| ''/);
  for (const f of ["auto-merge.yml", "slow-lane.yml", "full-check.yml", "probe.yml", "release.yml"]) assert.ok(!/lean\.mjs|PREPARE_ONLY|NEIGHBORS_OF/.test(read(f)), f);
  const train = read("train.yml"), calls = train.split("\n").filter((l) => /lean\.mjs|sparse-checkout set/.test(l));
  assert.equal(calls.length, 2); for (const l of calls) assert.match(l, /^ *if \[ "\$LANE" = fast \] && \[ "\$PART" != tests \]; then/);
  for (const lane of ["fast", "slow"]) { assert.match(read(`${lane}-lane.yml`), new RegExp(`\nconcurrency: ${lane}-lane\n`)); assert.match(read(`${lane}-lane.yml`), new RegExp(`\n {6}lane: ${lane}\n`)); }
});
