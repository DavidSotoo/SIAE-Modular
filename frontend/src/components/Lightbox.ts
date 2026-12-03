// Visor de fotos a pantalla completa. Usa <dialog> nativo con showModal():
// el navegador ya hace inerte el fondo, atrapa el foco y cierra con Escape.
// Teclado: flechas izquierda/derecha para navegar, Inicio/Fin para ir al
// primero/ultimo. Al cerrar, el foco vuelve a la miniatura que lo abrio.
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';

export interface FotoVisor {
  url: string;
  texto_alt: string;
  credito: string | null;
}

export interface OpcionesLightbox {
  fotos: FotoVisor[];
  /** Si se pasa, el visor muestra "Solicitar retiro" para la foto actual. */
  alSolicitarRetiro?: (indice: number) => void;
}

export class Lightbox {
  private dialog: HTMLDialogElement;
  private indice = 0;
  private disparador: HTMLElement | null = null;

  constructor(private opts: OpcionesLightbox) {
    this.dialog = this.construir();
    document.body.appendChild(this.dialog);
  }

  private construir(): HTMLDialogElement {
    const d = document.createElement('dialog');
    d.className = 'lightbox';
    d.setAttribute('aria-labelledby', 'lightbox-titulo');
    d.innerHTML = `
      <div class="lightbox__barra">
        <h2 class="lightbox__titulo" id="lightbox-titulo">
          Foto <span data-actual></span> de <span data-total></span>
        </h2>
        <div class="lightbox__acciones">
          ${
            this.opts.alSolicitarRetiro
              ? `<button type="button" class="btn btn--ghost btn--sm lightbox__btn" data-retiro>
                   <span class="material-symbols-outlined" aria-hidden="true">flag</span> Solicitar retiro
                 </button>`
              : ''
          }
          <button type="button" class="btn btn--icon lightbox__btn" data-cerrar>
            <span class="material-symbols-outlined" aria-hidden="true">close</span><span class="sr-only">Cerrar visor</span>
          </button>
        </div>
      </div>
      <figure class="lightbox__figura">
        <img class="lightbox__img" alt="" />
        <figcaption class="lightbox__pie"></figcaption>
      </figure>
      <button type="button" class="btn btn--icon lightbox__nav lightbox__nav--prev" data-prev>
        <span class="material-symbols-outlined" aria-hidden="true">chevron_left</span><span class="sr-only">Foto anterior</span>
      </button>
      <button type="button" class="btn btn--icon lightbox__nav lightbox__nav--next" data-next>
        <span class="material-symbols-outlined" aria-hidden="true">chevron_right</span><span class="sr-only">Foto siguiente</span>
      </button>
    `;

    d.querySelector('[data-cerrar]')!.addEventListener('click', () => this.cerrar());
    d.querySelector('[data-prev]')!.addEventListener('click', () => this.mover(-1));
    d.querySelector('[data-next]')!.addEventListener('click', () => this.mover(1));
    d.querySelector('[data-retiro]')?.addEventListener('click', () => {
      const i = this.indice;
      this.cerrar();
      this.opts.alSolicitarRetiro?.(i);
    });
    // Clic en el fondo oscuro (fuera de la foto y los controles) cierra.
    d.addEventListener('click', (e) => {
      if (e.target === d) this.cerrar();
    });
    d.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') this.mover(1);
      else if (e.key === 'ArrowLeft') this.mover(-1);
      else if (e.key === 'Home') this.ir(0);
      else if (e.key === 'End') this.ir(this.opts.fotos.length - 1);
      else return;
      e.preventDefault();
    });
    d.addEventListener('close', () => {
      if (this.disparador && document.contains(this.disparador)) this.disparador.focus();
    });
    return d;
  }

  /** Reemplaza la lista (p. ej. tras retirar una foto). */
  setFotos(fotos: FotoVisor[]): void {
    this.opts.fotos = fotos;
  }

  abrir(indice: number, disparador?: HTMLElement): void {
    if (this.opts.fotos.length === 0) return;
    this.disparador = disparador ?? (document.activeElement as HTMLElement | null);
    this.ir(indice);
    this.dialog.showModal();
    (this.dialog.querySelector('[data-next]') as HTMLButtonElement).focus();
  }

  cerrar(): void {
    if (this.dialog.open) this.dialog.close();
  }

  destruir(): void {
    this.cerrar();
    this.dialog.remove();
  }

  private mover(paso: number): void {
    const n = this.opts.fotos.length;
    this.ir((this.indice + paso + n) % n);
  }

  private ir(indice: number): void {
    const total = this.opts.fotos.length;
    this.indice = Math.min(Math.max(0, indice), total - 1);
    const foto = this.opts.fotos[this.indice];
    const img = this.dialog.querySelector('.lightbox__img') as HTMLImageElement;
    img.src = safeUrl(foto.url) ?? '';
    img.alt = foto.texto_alt;
    const pie = this.dialog.querySelector('.lightbox__pie') as HTMLElement;
    pie.innerHTML =
      escapeHtml(foto.texto_alt) +
      (foto.credito
        ? `<span class="lightbox__credito">Foto: ${escapeHtml(foto.credito)}</span>`
        : '');
    this.dialog.querySelector('[data-actual]')!.textContent = String(this.indice + 1);
    this.dialog.querySelector('[data-total]')!.textContent = String(total);
    const unaSola = total < 2;
    this.dialog.querySelectorAll<HTMLButtonElement>('[data-prev],[data-next]').forEach((b) => {
      b.hidden = unaSola;
    });
  }
}
