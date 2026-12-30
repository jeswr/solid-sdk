// AUTHORED-BY Claude Opus 5.6
import {
  DatasetWrapper,
  LiteralAs,
  RequiredFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import { ANS, AWP, DCTERMS, OWL, RDFS, SKOS } from "../names.ts";
import { leanEnum, leanFile, leanName, leanString } from "./syntax.ts";

class Layer extends TermWrapper {
  get id() {
    return this.value.slice(this.value.lastIndexOf("/") + 1);
  }
  get label() {
    return RequiredFrom.subjectPredicate(this, `${SKOS}prefLabel`, LiteralAs.string);
  }
}

class Profile extends TermWrapper {
  get id() {
    return RequiredFrom.subjectPredicate(this, `${DCTERMS}identifier`, LiteralAs.string);
  }
  get label() {
    return RequiredFrom.subjectPredicate(this, `${RDFS}label`, LiteralAs.string);
  }
  get layer() {
    return RequiredFrom.subjectPredicate(this, `${ANS}layer`, TermAs.instance(Layer));
  }
}

class ProfileVersion extends TermWrapper {
  get profile() {
    return RequiredFrom.subjectPredicate(this, `${DCTERMS}isVersionOf`, TermAs.instance(Profile));
  }
  get version() {
    return RequiredFrom.subjectPredicate(this, `${OWL}versionInfo`, LiteralAs.string);
  }
}

class NotApplicable extends TermWrapper {
  get layer() {
    return RequiredFrom.subjectPredicate(this, `${ANS}layer`, TermAs.instance(Layer));
  }
}

class Configuration extends TermWrapper {
  get id() {
    return RequiredFrom.subjectPredicate(this, `${DCTERMS}identifier`, LiteralAs.string);
  }
  get selects() {
    return SetFrom.subjectPredicate(
      this,
      `${ANS}selects`,
      TermAs.instance(ProfileVersion),
      TermFrom.instance,
    );
  }
  get notApplicable() {
    return SetFrom.subjectPredicate(
      this,
      `${ANS}notApplicable`,
      TermAs.instance(NotApplicable),
      TermFrom.instance,
    );
  }
}

class Profiles extends DatasetWrapper {
  get layers() {
    return [...this.instancesOf(`${ANS}Layer`, Layer)];
  }
  get profiles() {
    return [...this.instancesOf(`${ANS}LayerProfile`, Profile)];
  }
  get configurations() {
    return [...this.instancesOf(`${AWP}Configuration`, Configuration)];
  }
}

/** Every layer and profile, and what each published configuration selects. */
export function leanConfigurations(data: Store): string {
  const { layers, profiles, configurations } = new Profiles(data, DataFactory);
  const place = new Map(layers.map((layer, index) => [layer.id, index]));
  const order = (a: string, b: string) => (place.get(a) ?? -1) - (place.get(b) ?? -1);
  const sorted = profiles.sort(
    (a, b) => order(a.layer.id, b.layer.id) || a.id.localeCompare(b.id, "en"),
  );
  return leanFile(
    [],
    [
      leanEnum(
        "Layer",
        "The layers of Answerable Core. A configuration selects one profile for each.",
        layers.map((layer) => [layer.id, layer.label]),
      ),
      leanEnum(
        "Profile",
        "The profiles of all layers, those that are only proposed or sketched included.",
        sorted.map((profile) => [profile.id, `${profile.layer.label}: ${profile.label}`]),
      ),
      `/-- The layer that a profile supplies. -/
def Profile.layer : Profile → Layer
${sorted.map((p) => `  | .${leanName(p.id)} => .${leanName(p.layer.id)}`).join("\n")}
`,
      `/-- A published configuration: for each layer the profile it selects, with its version. A layer
without an entry is one that the configuration marks not applicable. -/
structure Configuration where
  id : String
  selects : List (Profile × String)
deriving DecidableEq, Repr
`,
      ...configurations.map((configuration) => {
        const chosen = [...configuration.selects].sort((a, b) =>
          order(a.profile.layer.id, b.profile.layer.id),
        );
        const covered = [
          ...chosen.map(({ profile }) => profile.layer.id),
          ...[...configuration.notApplicable].map(({ layer }) => layer.id),
        ];
        if (new Set(covered).size !== layers.length || covered.length !== layers.length)
          throw new Error(`${configuration.id} does not decide each layer once`);
        const rows = chosen.map(
          ({ profile, version }) => `    (.${leanName(profile.id)}, ${leanString(version)})`,
        );
        return `def ${definition(configuration.id)} : Configuration where
  id := ${leanString(configuration.id)}
  selects := [
${rows.join(",\n")}
  ]
`;
      }),
      `/-- Every published configuration. -/
def Configuration.all : List Configuration := [${configurations
        .map(({ id }) => definition(id))
        .join(", ")}]
`,
    ],
  );
}

/** `public-read/0.1` is `publicRead_0_1`. */
function definition(id: string): string {
  const [name = "", version = ""] = id.split("/");
  return `${leanName(name)}_${version.replaceAll(".", "_")}`;
}
