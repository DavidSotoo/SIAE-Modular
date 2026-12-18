// Línea informativa en el log (Vercel guarda stdout). Quien llama se encarga
// de que solo lleve ids, tipos y estados: nunca direcciones ni contenidos.
export function registrar(linea: string): void {
  // eslint-disable-next-line no-console
  console.log(linea);
}
