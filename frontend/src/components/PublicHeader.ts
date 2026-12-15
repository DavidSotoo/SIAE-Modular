// Cabecera de las paginas publicas (/vitrina y /eventos), que se ven sin sesion
// y sin el menu lateral. Ofrece la vitrina, los eventos y entrar a la plataforma.

export function renderPublicHeader(
  container: HTMLElement,
  conSesion: boolean,
  seccion: 'vitrina' | 'eventos' = 'eventos',
): void {
  container.className = 'public-header';
  container.innerHTML = `
    <header class="public-header__inner">
      <a href="/vitrina" class="public-header__marca">
        <span class="public-header__logo">SIAE</span>
        <span class="public-header__sub">Vitrina · CUCEI Informática</span>
      </a>
      <nav class="public-header__nav" aria-label="Navegación pública">
        <a href="/vitrina"${seccion === 'vitrina' ? ' aria-current="page"' : ''}>Proyectos</a>
        <a href="/eventos"${seccion === 'eventos' ? ' aria-current="page"' : ''}>Eventos</a>
        <a href="/#/" class="btn btn--outlined btn--sm">
          ${conSesion ? 'Ir a mi panel' : 'Iniciar sesión'}
        </a>
      </nav>
    </header>`;
}

/** Fija solo el <title> (paginas internas, que no se indexan). */
export function fijarTitulo(titulo: string): void {
  document.title = `${titulo} · SIAE CUCEI`;
}

/** Fija el <title> y la meta description de la pagina actual. */
export function fijarMetadatos(titulo: string, descripcion: string): void {
  document.title = titulo;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'description';
    document.head.appendChild(meta);
  }
  meta.content = descripcion;
}
