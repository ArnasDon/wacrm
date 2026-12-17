// MOB-009: volver a una lista la deja donde estaba; una visita nueva empieza
// arriba, y quien se mueve por su cuenta manda sobre la restauración.
import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { useScrollMemory } from './use-scroll-memory';

/** jsdom no calcula alturas: el tope de desplazamiento lo da `height`. */
let height = 0;

function Screen({ path }: { path: string }) {
  const ref = useRef<HTMLElement>(null);
  useScrollMemory(ref, path, true);
  return <main ref={(node) => {
    ref.current = node;
    if (!node || Object.hasOwn(node, 'scrollTop')) return;
    let top = 0;
    Object.defineProperty(node, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => { top = Math.min(value, height); },
    });
  }}><p>{path}</p></main>;
}

function setup() {
  height = 2000;
  const view = render(<Screen path="/contacts" />);
  const main = view.container.querySelector('main')!;
  const scroll = (top: number) => { main.scrollTop = top; main.dispatchEvent(new Event('scroll')); };
  const go = (path: string) => view.rerender(<Screen path={path} />);
  const back = (path: string) => { window.dispatchEvent(new PopStateEvent('popstate')); go(path); };
  return { main, scroll, go, back };
}

describe('useScrollMemory', () => {
  it('Atrás recupera la posición y una visita nueva empieza arriba', () => {
    const { main, scroll, go, back } = setup();
    scroll(900);
    go('/notifications');
    expect(main.scrollTop).toBe(0);
    back('/contacts');
    expect(main.scrollTop).toBe(900);
    go('/notifications');
    go('/contacts');
    expect(main.scrollTop).toBe(0);
  });

  it('recupera la posición aunque la pantalla se pinte antes del aviso de Atrás', () => {
    const { main, scroll, go } = setup();
    scroll(900);
    go('/notifications');
    window.history.replaceState(null, '', '/contacts');
    go('/contacts');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(main.scrollTop).toBe(900);
  });

  it('espera a que la lista tenga altura suficiente', async () => {
    const { main, scroll, go, back } = setup();
    scroll(900);
    go('/notifications');
    height = 100;
    back('/contacts');
    expect(main.scrollTop).toBe(100);
    height = 2000;
    await act(async () => { main.append(document.createElement('div')); });
    expect(main.scrollTop).toBe(900);
  });

  it('no se impone a quien ya se está desplazando', async () => {
    const { main, scroll, go, back } = setup();
    scroll(900);
    go('/notifications');
    height = 100;
    back('/contacts');
    main.dispatchEvent(new Event('wheel'));
    height = 2000;
    scroll(40);
    await act(async () => { main.append(document.createElement('div')); });
    expect(main.scrollTop).toBe(40);
  });
});
