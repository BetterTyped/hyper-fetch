/*
 * The registry page's table, read from registry/index.json at the repository root, the same file `hyper-fetch add`
 * reads. `node registry/scripts/build-index.mjs` writes it from the manifests, so the page never lists by hand.
 */
import index from "../../../../registry/index.json";

type RegistryIndexEntry = {
  name: string;
  title: string;
  description: string;
  homepage: string;
  version: string;
};

const entries: RegistryIndexEntry[] = index.entries;

export const RegistryEntries = () => {
  return (
    <table>
      <thead>
        <tr>
          <th>API</th>
          <th>Command</th>
          <th>Version</th>
          <th>What it covers</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <tr key={entry.name}>
            <td>
              <a href={entry.homepage} target="_blank" rel="noopener noreferrer">
                {entry.title}
              </a>
            </td>
            <td>
              <code>add {entry.name}</code>
            </td>
            <td>
              <code>{entry.version}</code>
            </td>
            <td>{entry.description}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

/** How many entries the registry has, for the page's text */
export const registryEntryCount = entries.length;
