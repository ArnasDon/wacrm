import { act, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Message } from '@/types';
import { useMessageScroll } from './use-message-scroll';

const messages = [{ id: 'm1' }, { id: 'm2' }] as Message[];

function Thread() {
  const { scrollRef, onScroll } = useMessageScroll('c1', messages, true);
  return (
    <div ref={scrollRef} onScroll={onScroll} data-testid="thread">
      <button type="button" className="sr-only">
        Responder
      </button>
      <div data-testid="list">
        {messages.map((m) => (
          <div key={m.id} data-message-id={m.id} />
        ))}
      </div>
    </div>
  );
}

afterEach(() => vi.unstubAllGlobals());

it('sigue en el último mensaje cuando la lista crece después de abrir el chat', () => {
  const observed = new Set<Element>();
  let notify = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe(target: Element) {
        observed.add(target);
      }
      disconnect() {
        observed.clear();
      }
    }
  );
  const view = render(<Thread />);
  const thread = view.getByTestId('thread');
  const list = view.getByTestId('list');
  Object.defineProperty(thread, 'clientHeight', {
    configurable: true,
    value: 500,
  });
  let height = 600;
  Object.defineProperty(thread, 'scrollHeight', {
    configurable: true,
    get: () => height,
  });
  thread.scrollTop = 100;
  act(() => {
    thread.dispatchEvent(new Event('scroll'));
  });

  // Cargan imágenes o la tarjeta del anuncio: crece la lista, no el contenedor.
  height = 2000;
  if (observed.has(list)) act(notify);

  expect(thread.scrollTop).toBe(2000);
});
