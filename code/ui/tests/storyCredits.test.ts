import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  HACKATHON_SITE,
  isProfileUrl,
  memberInitials,
  memberLinks,
  ORGANISATION_GROUPS,
  SCHOOLS,
  TEAM_MEMBERS,
  type TeamMember,
} from "../src/lib/storyCredits.ts";

const projet = JSON.parse(readFileSync(new URL("../../../projet.json", import.meta.url), "utf8")) as { equipe: string[]; ecoles: string[] };

test("team and schools are exactly the ones of projet.json, in its order", () => {
  assert.deepEqual(
    TEAM_MEMBERS.map((m) => `${m.firstName} ${m.lastName}`),
    projet.equipe,
  );
  assert.deepEqual(
    SCHOOLS.map((s) => s.name),
    projet.ecoles,
  );
});

test("ids are unique and usable as file names (logos, photos)", () => {
  const ids = [...ORGANISATION_GROUPS.flatMap((g) => g.members), ...SCHOOLS, ...TEAM_MEMBERS].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test("organisations keep their real, distinct roles", () => {
  const byGroup = Object.fromEntries(ORGANISATION_GROUPS.map((g) => [g.id, g.members.map((m) => m.name)]));
  assert.deepEqual(byGroup, {
    organisers: ["Code4Sud", "Oreus", "HPE"],
    support: ["AMD", "Bpifrance"],
    challenge: ["iQANTO"],
  });
  for (const o of ORGANISATION_GROUPS.flatMap((g) => g.members)) assert.ok(o.role.length > 0, `${o.name} has a role`);
});

test("organisation and school links are https; iQANTO, whose site is not known, has none", () => {
  for (const o of [...ORGANISATION_GROUPS.flatMap((g) => g.members), ...SCHOOLS]) {
    if (o.href) assert.match(o.href, /^https:\/\/[^/]+\.[a-z]+\//, o.name);
  }
  const iqanto = ORGANISATION_GROUPS.flatMap((g) => g.members).find((o) => o.id === "iqanto");
  assert.equal(iqanto?.href, undefined);
});

test("the hackathon link points to the official site", () => {
  assert.equal(HACKATHON_SITE.href, "https://belugo.code4sud.fr/");
  assert.equal(HACKATHON_SITE.label, "Découvrir le hackathon Code4Sud");
});

test("initials: first name and last name, compound last names included", () => {
  assert.deepEqual(TEAM_MEMBERS.map(memberInitials), ["NA", "MC", "IE", "JL"]);
});

test("only filled, well-formed profile links are shown, each labelled with its owner", () => {
  const m: TeamMember = { id: "x", firstName: "Ada", lastName: "Lovelace", github: "https://github.com/ada", linkedin: "https://www.linkedin.com/in/ada" };
  assert.deepEqual(memberLinks(m), [
    { kind: "github", href: "https://github.com/ada", label: "Profil GitHub de Ada Lovelace" },
    { kind: "linkedin", href: "https://www.linkedin.com/in/ada", label: "Profil LinkedIn de Ada Lovelace" },
  ]);
  assert.deepEqual(memberLinks({ ...m, github: undefined, linkedin: "" }), [], "missing links: no button at all");
  assert.deepEqual(memberLinks({ ...m, github: "https://example.com/ada", linkedin: "http://linkedin.com/in/ada" }), [], "wrong site or not https");
  assert.equal(isProfileUrl("https://github.com/", "github.com"), false, "a bare domain is not a profile");
  assert.equal(isProfileUrl("https://evilgithub.com/ada", "github.com"), false);
});

test("current data: every member's known links are valid, none invented for Jules", () => {
  for (const m of TEAM_MEMBERS) {
    if (m.github) assert.ok(isProfileUrl(m.github, "github.com"), m.github);
    if (m.linkedin) assert.ok(isProfileUrl(m.linkedin, "linkedin.com"), m.linkedin);
  }
  assert.deepEqual(memberLinks(TEAM_MEMBERS[3]), []);
});
