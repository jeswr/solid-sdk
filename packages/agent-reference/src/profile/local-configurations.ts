// AUTHORED-BY Claude Opus 5.6
import { BASELINE } from "../suites/baseline.js";
import type { Configuration } from "../suites/registry.js";
import {
  CONFIG_AUTHENTICITY_DI,
  CONFIG_ED25519,
  type ConfigurationDefinition,
  configurationById,
} from "./configurations.js";

/** The configurations that a host registers with its gate. */
export interface LocalConfigurations {
  readonly configuration?: Configuration;
  readonly configurations?: Readonly<Record<string, Configuration>>;
}

/** The configuration that the host registered under exactly this wire id. */
export function localConfiguration(
  id: string,
  local: LocalConfigurations | undefined,
): Configuration | undefined {
  const mapped =
    local?.configurations && Object.hasOwn(local.configurations, id)
      ? local.configurations[id]
      : undefined;
  return [mapped, local?.configuration].find((one) => one?.pilotConfiguration === id);
}

/**
 * What a wire id stands for: a listed configuration, or one that the host registered under an id
 * of its own. The latter signs as the listed configuration with the same authenticity suite does.
 * Another way to identify agents or to carry messages has rules of its own, which the listed
 * configurations state, so such a configuration needs a listed id.
 */
export function configurationDefinition(
  id: string | undefined,
  local: LocalConfigurations | undefined,
): ConfigurationDefinition | undefined {
  if (!id) return undefined;
  const listed = configurationById(id);
  if (listed) return listed;
  const own = localConfiguration(id, local);
  if (!own) return undefined;
  const { identity, transport, authenticity } = own.layers;
  if (identity !== BASELINE.layers.identity || transport !== BASELINE.layers.transport)
    return undefined;
  const signed =
    authenticity === BASELINE.layers.authenticity
      ? CONFIG_ED25519
      : authenticity === "data-integrity"
        ? CONFIG_AUTHENTICITY_DI
        : "";
  const definition = configurationById(signed);
  return definition && { ...definition, id, label: own.id };
}
