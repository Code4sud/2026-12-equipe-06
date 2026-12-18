/**
 * People and organisations shown in the ClawBot story (hackathon and team slides), in one place so they can be
 * updated without touching the rendering.
 *
 * Sources, nothing else:
 * - roles of the organisations: the official hackathon site (« Qui apporte quoi », belugo.code4sud.fr) and README.md;
 * - names and schools: projet.json;
 * - GitHub accounts: the authors of this repository's commits, as GitHub itself links them;
 * - LinkedIn profiles: given by the team.
 *
 * A link or a picture that is not known stays empty: the card then shows no button for it (never a dead link) and
 * initials instead of the photo. Logos and photos are plain files, picked up by name (see components/story):
 * - logos:  src/assets/story/logos/<organisation id>.(svg|png|webp)
 * - photos: src/assets/story/team/<member id>.(webp|jpg|png), square, 320 × 320 px or more
 * Without a file, the organisation's name is set in type and the member gets their initials.
 */

/** official site of the hackathon, opened in a new tab from the hackathon slide */
export const HACKATHON_SITE = {
  label: "Découvrir le hackathon Code4Sud",
  href: "https://belugo.code4sud.fr/",
} as const;

export interface Organisation {
  /** also the name of its logo file */
  id: string;
  name: string;
  /** what it brings to the hackathon, in the words of the official site */
  role: string;
  /**
   * the official logo file is the brand's white monochrome version (the one its own site serves): it is then shown
   * in the brand's black version on the light logo tile, without editing the file
   */
  whiteMonoLogo?: boolean;
}

/**
 * Organisations by their real role in the hackathon, never as partners of ClawBot itself. Ordered from the
 * organisers to the support, then the owner of the robotics challenge ClawBot answers.
 */
export const ORGANISATION_GROUPS: readonly { id: string; label: string; members: readonly Organisation[] }[] = [
  {
    id: "organisers",
    label: "Organisé par",
    members: [
      { id: "code4sud", name: "Code4Sud", role: "Porte et coordonne l'événement" },
      { id: "oreus", name: "Oreus", role: "Plateforme, SDK et puissance de calcul" },
      { id: "hpe", name: "HPE", role: "Partenaire majeur, mentors" },
    ],
  },
  {
    id: "support",
    label: "Avec le soutien de",
    members: [
      { id: "amd", name: "AMD", role: "Partenaire technologique de HPE", whiteMonoLogo: true },
      { id: "bpifrance", name: "Bpifrance", role: "Financeur public" },
    ],
  },
  {
    id: "challenge",
    label: "Sujet robotique porté par",
    members: [{ id: "iqanto", name: "iQANTO", role: "Fournit son simulateur et des mentors" }],
  },
];

/** schools of the team (projet.json), shown as « students from », with no claim of an official partnership */
export const SCHOOLS: readonly Organisation[] = [
  { id: "epitech", name: "Epitech", role: "École" },
  { id: "simplon-sud", name: "Simplon Sud", role: "École" },
];

export interface TeamMember {
  /** also the name of their photo file */
  id: string;
  firstName: string;
  lastName: string;
  /** full profile URL, only when it is known */
  github?: string;
  linkedin?: string;
}

/** team 06, in the order of projet.json */
export const TEAM_MEMBERS: readonly TeamMember[] = [
  { id: "nicolas-audibert", firstName: "Nicolas", lastName: "Audibert", github: "https://github.com/TTG-Phyros", linkedin: "https://www.linkedin.com/in/nicodibert/" },
  { id: "maxime-coustabeau", firstName: "Maxime", lastName: "Coustabeau", github: "https://github.com/MaximeCstb", linkedin: "https://www.linkedin.com/in/maxime-coustabeau-610959267/" },
  { id: "imane-el-halimi", firstName: "Imane", lastName: "El Halimi", github: "https://github.com/imanelhh", linkedin: "https://www.linkedin.com/in/imane-el-halimi-368498264/" },
  { id: "jules-liegeois", firstName: "Jules", lastName: "Liegeois" },
];

export function fullName(m: TeamMember): string {
  return `${m.firstName} ${m.lastName}`;
}

/** two letters: first name and the first capital of the last name (« El Halimi » gives « IE ») */
export function memberInitials(m: TeamMember): string {
  return (m.firstName[0] + m.lastName[0]).toUpperCase();
}

export type SocialKind = "github" | "linkedin";

/** the member's links that are actually filled in and point to the right network, in a fixed order */
export function memberLinks(m: TeamMember): { kind: SocialKind; href: string; label: string }[] {
  const out: { kind: SocialKind; href: string; label: string }[] = [];
  if (isProfileUrl(m.github, "github.com")) out.push({ kind: "github", href: m.github!, label: `Profil GitHub de ${fullName(m)}` });
  if (isProfileUrl(m.linkedin, "linkedin.com")) out.push({ kind: "linkedin", href: m.linkedin!, label: `Profil LinkedIn de ${fullName(m)}` });
  return out;
}

/** an https URL on the expected site (or one of its subdomains) with a path: anything else is treated as missing */
export function isProfileUrl(url: string | undefined, host: string): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    const okHost = u.hostname === host || u.hostname.endsWith(`.${host}`);
    return u.protocol === "https:" && okHost && u.pathname.replace(/\/+$/, "").length > 1;
  } catch {
    return false;
  }
}
