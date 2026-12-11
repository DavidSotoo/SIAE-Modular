// Íconos de Material Symbols (fuente con ligaduras: el texto "close" se dibuja
// como una X). Son siempre decorativos: el nombre accesible lo da el texto del
// botón o enlace, o un <span class="sr-only"> en los botones de solo ícono.
// Sin aria-hidden, la ligadura entra en el nombre accesible ("close Cerrar").
//
// Si la fuente no carga (red lenta, bloqueador), la ligadura se vería como
// texto. main.css oculta los íconos hasta que <html> tiene la clase
// "iconos-listos", que pone vigilarFuenteDeIconos() cuando la fuente cargó.

/** Span de ícono decorativo. `nombre` es una constante del código, nunca un dato del usuario. */
export function icono(nombre: string, clases = ''): string {
  const clase = clases ? `material-symbols-outlined ${clases}` : 'material-symbols-outlined';
  return `<span class="${clase}" aria-hidden="true">${nombre}</span>`;
}

const FAMILIA = 'Material Symbols Outlined';
export const CLASE_ICONOS_LISTOS = 'iconos-listos';

function fuenteCargada(): boolean {
  for (const cara of document.fonts) {
    if (cara.family.replace(/["']/g, '') === FAMILIA && cara.status === 'loaded') return true;
  }
  return false;
}

/** Marca <html> con "iconos-listos" en cuanto la fuente de íconos termina de cargar. */
export function vigilarFuenteDeIconos(): void {
  const raiz = document.documentElement;
  if (!('fonts' in document)) {
    raiz.classList.add(CLASE_ICONOS_LISTOS);
    return;
  }
  const revisar = () => {
    if (!fuenteCargada()) return false;
    raiz.classList.add(CLASE_ICONOS_LISTOS);
    document.fonts.removeEventListener('loadingdone', revisar);
    return true;
  };
  if (revisar()) return;
  document.fonts.addEventListener('loadingdone', revisar);
}
