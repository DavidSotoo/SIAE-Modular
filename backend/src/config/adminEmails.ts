// Lista blanca de correos de la coordinación (ADMIN_EMAILS, separados por
// coma). La usan el login con Google (para asignar el rol) y las
// notificaciones (para avisar a la coordinación). Siempre en minúsculas.

export function obtenerCorreosAdmin(
  valor: string | undefined = process.env.ADMIN_EMAILS,
): string[] {
  return (valor ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);
}
