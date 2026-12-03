// Cabecera de las paginas publicas (/eventos), que se ven sin sesion y sin el
// menu lateral. Ofrece volver a la lista de eventos y entrar a la plataforma.

export function renderPublicHeader(container: HTMLElement, conSesion: boolean): void {
  container.className = 'public-header';
  container.innerHTML = `
    <header class="public-header__inner">
      <a href="/eventos" class="public-header__marca">
        <span class="public-header__logo">SIAE</span>
        <span class="public-header__sub">Eventos · CUCEI Informática</span>
      </a>
      <nav class="public-header__nav" aria-label="Navegación pública">
        <a href="/eventos">Eventos</a>
        <a href="/#/" class="btn btn--outlined btn--sm">
          ${conSesion ? 'Ir a mi panel' : 'Iniciar sesión'}
        </a>
      </nav>
    </header>`;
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
