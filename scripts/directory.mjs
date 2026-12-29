// Preserve array order in the specification, but ignore JSON object key order.
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

export function directory(...sources) {
  const entries = new Map();
  for (const source of sources) {
    if (!Array.isArray(source)) throw new Error("Expected a carrier directory array");
    for (const { slug, name, category } of source) {
      if (![slug, name, category].every(value => typeof value === "string" && value.trim())) {
        throw new Error("Invalid carrier directory entry");
      }
      const entry = { slug, name, category };
      if (entries.has(slug) && JSON.stringify(entries.get(slug)) !== JSON.stringify(entry)) {
        throw new Error("Conflicting carrier directory entries");
      }
      entries.set(slug, entry);
    }
  }
  if (!entries.size) throw new Error("Empty carrier directory");
  return [...entries.keys()].sort().map(key => entries.get(key));
}
