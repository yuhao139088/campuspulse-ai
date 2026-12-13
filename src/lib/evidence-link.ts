export function datasetLink(id: string, version?: number) {
  return "/datasets/" + encodeURIComponent(id) + (version && Number.isSafeInteger(version) && version > 0 ? "?version=" + version : "");
}
export function dataRowLink(path: string, row: number) {
  return path + (path.includes("?") ? "&" : "?") + "row=" + row + "#data-preview";
}
