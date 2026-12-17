import { currentPath } from "../router";
import { prefs } from "../store";

export async function cookies() {
  return {
    get: (name: string) => (prefs.get(name) != null ? { name, value: prefs.get(name)! } : undefined),
    set: (name: string, value: string) => prefs.set(name, value),
    delete: (name: string) => prefs.delete(name),
  };
}
export async function headers() {
  return { get: (name: string) => (name.toLowerCase() === "referer" ? currentPath() : null) };
}
