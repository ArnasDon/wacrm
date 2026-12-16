// Se ejecuta una vez antes del proyecto `db`: si no hay base, la ejecución
// se detiene aquí con una sola explicación en lugar de un error por archivo.
import { loadEnv } from "vite";

import { assertDbReachable } from "./preflight";

export default async function setup() {
  await assertDbReachable(loadEnv("test", process.cwd(), "") as never);
}
