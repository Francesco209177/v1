// Il lucchetto del desk: un solo processo alla volta (desk, prova automatica, dimostrazione) sullo stesso portafoglio.
// Qui si legge soltanto chi lo tiene; lo prende vivo.ts.
import { existsSync, readFileSync } from "node:fs";

/** Quando è partito quel processo, come lo dice il sistema. Vuoto se il processo non c'è; null se non si riesce a chiederlo. */
export function partitoAlle(pid: number): string | null {
  try {
    const ps = Bun.spawnSync(["ps", "-p", String(pid), "-o", "lstart="], { stdout: "pipe", stderr: "ignore" });
    return ps.stdout.toString().trim().replace(/\s+/g, " ");
  } catch {
    return null;
  }
}

/** Il contenuto del lucchetto; vuoto se non c'è o non si legge. I lucchetti vecchi avevano solo il numero del processo. */
function letto(file: string): { pid: number; partito?: string } | null {
  if (!existsSync(file)) return null;
  try {
    const dentro: unknown = JSON.parse(readFileSync(file, "utf8"));
    const v = (typeof dentro === "number" ? { pid: dentro } : (dentro ?? {})) as { pid?: unknown; partito?: unknown };
    const pid = Number(v.pid);
    if (!Number.isInteger(pid) || pid <= 0) return null;
    return { pid, ...(typeof v.partito === "string" ? { partito: v.partito } : {}) };
  } catch {
    return null;
  }
}

/** Il processo esiste? EPERM vuol dire che esiste ma è di un altro utente; ogni altro errore, che non c'è più. */
function esiste(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Il numero del processo che tiene il lucchetto, se è ancora vivo; null se il lucchetto non c'è o è vecchio.
 * Nel lucchetto c'è anche l'ora in cui il processo è partito: dopo un riavvio del computer lo stesso numero può
 * toccare a un programma qualunque, e senza l'ora sembrerebbe ancora acceso.
 */
export function chiTieneIlLucchetto(file: string): number | null {
  const l = letto(file);
  if (!l || !esiste(l.pid)) return null;
  const adesso = l.partito ? partitoAlle(l.pid) : null;
  return adesso === null || adesso === l.partito ? l.pid : null;
}

/** La versione veloce, per chi chiede ogni pochi secondi: guarda solo che il processo esista. */
export function lucchettoVivo(file: string): boolean {
  const l = letto(file);
  return l !== null && esiste(l.pid);
}
