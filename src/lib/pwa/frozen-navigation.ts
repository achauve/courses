/**
 * How long the page has to receive the message it sends itself. It takes a few
 * milliseconds, more while the page is busy, and a person waits for a screen.
 */
export const MESSAGE_MS = 300;

/**
 * Opens the screen a navigation asks for when React no longer can (ticket
 * #318). Once iOS has ended the network process of the app in the background,
 * the message channels the page had opened are dead, and React renders its
 * transitions through one of them: a tap marks the tab, and no screen ever
 * opens, whatever the network. The requests of the page no longer reach the
 * service worker either (ticket #287).
 *
 * So the page keeps a channel of the same age as that of React, and tries it
 * each time a navigation starts. If nothing comes through, it loads the
 * document of the screen, which comes from the device and is a page in order
 * again.
 *
 * To be called as the page loads. Returns what to call when a navigation
 * starts.
 */
export function watchFrozenNavigations(
  load: (url: string, type: string) => void = loadDocument,
): (url: string, type: string) => void {
  const { port1, port2 } = new MessageChannel();
  let sent = 0;
  let received = 0;
  port1.onmessage = ({ data }: MessageEvent<number>) => {
    received = data;
  };

  return (url, type) => {
    const message = ++sent;
    port2.postMessage(message);
    // A page that was busy all that time has the message still waiting: one
    // more turn lets it through before the channel is judged.
    setTimeout(() => {
      setTimeout(() => {
        // Only the last navigation counts, as for the router.
        if (message === sent && received < message) load(url, type);
      });
    }, MESSAGE_MS);
  };
}

function loadDocument(url: string, type: string): void {
  // Back and forward have already changed the address: the document replaces
  // the screen left on display.
  if (type === "push") window.location.assign(url);
  else window.location.replace(url);
}
