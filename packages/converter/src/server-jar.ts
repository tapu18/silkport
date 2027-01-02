import AdmZip from "adm-zip";

/** The files of the server inside a server.jar, which bundles it. */
export function bundledServer(jar: string): AdmZip {
  const inner = new AdmZip(jar).getEntries().find(entry => /^META-INF\/versions\/[^/]+\/[^/]+\.jar$/.test(entry.entryName));
  if (!inner) throw new Error(`no bundled server jar: ${jar}`);
  return new AdmZip(inner.getData());
}
