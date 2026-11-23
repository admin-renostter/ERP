import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { parseManifest, parseCatalog, validateArtifact, checkCompatibility } from "./lib/extensions/manifest";

const escuro = { // mesmo tema do ERP (css/global.css)
  "--color-bg": "#0D1117", "--color-surface": "#161B22", "--color-surface-elevated": "#21283A",
  "--color-text": "#E6EDF3", "--color-text-muted": "#8B949E", "--color-text-subtle": "#6E7681",
  "--color-border": "#30363D", "--color-border-strong": "#3D4450",
};
const claro = { // versão clara na mesma família de cores, para quem usar o tema claro
  "--color-bg": "#F6F8FA", "--color-surface": "#FFFFFF", "--color-surface-elevated": "#EEF2F6",
  "--color-text": "#0D1117", "--color-text-muted": "#57606A", "--color-text-subtle": "#6E7781",
  "--color-border": "#D0D7DE", "--color-border-strong": "#AFB8C1",
};
const display = {
  title: { "pt-BR": "Tema Renostter", es: "Tema Renostter" },
  summary: { "pt-BR": "As cores do ERP Renostter no CRM: fundo, cartões, textos e bordas.", es: "Los colores del ERP Renostter en el CRM." },
  category: "productivity", icon: "Lightbulb",
};
const manifest = {
  format_version: 1, profile: "declarative", publisher: "renostter", name: "tema-renostter", version: "1.0.0",
  license: "MIT", host_api: { min: 2, max: 2 }, permissions: ["theme.apply"], dependencies: [], data: { mode: "none" },
  display, configuration: { density: "comfortable", show_description: true },
  contributions: { crm_cards: [], theme: { palette: "mist", claro, escuro } },
};
const texto = JSON.stringify(manifest);
if (/['$\\]/.test(texto)) throw new Error("caractere que o nginx não aceita na string");
const bytes = new TextEncoder().encode(texto);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const { sha256: _, ...resto } = {} as any;
const entry = { publisher: "renostter", name: "tema-renostter", version: "1.0.0", license: "MIT", host_api: { min: 2, max: 2 },
  display, permissions: ["theme.apply"], sha256, byte_length: bytes.byteLength, publisher_label: "Renostter", published_at: "2026-11-23" };
const catalog = { format_version: 1, origin: "https://crm.renostter.com", revision: 1, entries: [entry] };
const catBytes = new TextEncoder().encode(JSON.stringify(catalog, null, 2) + "\n");
parseManifest(bytes); parseCatalog(catBytes);
const m = await validateArtifact(bytes, entry as any);
console.log("compatível:", checkCompatibility(m).compatible, "| sha256:", sha256, "| bytes:", bytes.byteLength);
writeFileSync("tema-renostter-1.0.0.json", texto);
writeFileSync("catalogo-renostter.json", catBytes);
