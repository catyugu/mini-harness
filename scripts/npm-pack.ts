/** npm 12 returns an object keyed by package name; earlier npm versions return an array. */
export interface PackedArtifact {
  name: string;
  filename: string;
  files: { path: string }[];
}

export function parseNpmPackResult(output: string): PackedArtifact {
  const decoded: unknown = JSON.parse(output);
  let entries: [string | undefined, unknown][] = [];
  if (Array.isArray(decoded)) entries = decoded.map((entry) => [undefined, entry]);
  else if (decoded !== null && typeof decoded === 'object') entries = Object.entries(decoded);
  const [entry] = entries;
  if (entries.length !== 1 || !entry?.[1] || typeof entry[1] !== 'object')
    throw new Error('Unexpected npm pack output: expected one artifact');
  const [packageName, value] = entry;
  const artifact = value as Partial<PackedArtifact>;
  const name = artifact.name ?? packageName;
  if (
    typeof name !== 'string' ||
    !name ||
    typeof artifact.filename !== 'string' ||
    !/^[^/\\]+\.tgz$/.test(artifact.filename) ||
    !Array.isArray(artifact.files) ||
    artifact.files.some((file) => !file || typeof file.path !== 'string')
  )
    throw new Error('Unexpected npm pack output: invalid artifact metadata');
  return { ...artifact, name } as PackedArtifact;
}
