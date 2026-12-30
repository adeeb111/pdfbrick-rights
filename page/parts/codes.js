/* The address people read at, as a picture to point a phone at: on a document's page and on Share a PDF, to print and put on a
   table. It holds that address and nothing else, so a lost sheet tells nobody anything. */
import { onlyHere } from '/how.js';
import { qrPicture } from '/qr.js';
import { btn, el, ico } from '/ui.js';

export const readAt = origin => `${origin}/view`;
/** Printed alone, whatever else is on the screen. */
export function printOnly(card) { card.classList.add('sheet'); addEventListener('afterprint', () => card.classList.remove('sheet'), { once: true }); print(); }

export default () => {
  const code = () => {
    const address = readAt(location.origin); let pic; try { pic = qrPicture(address); } catch { return null; /* (an address too long for the picture) */ }
    pic.setAttribute('aria-label', `QR code for ${address}`);
    const card = el('section', { className: 'card' }, el('h2', {}, 'Read it on a phone'), el('p', {}, 'Point the camera here, sign in, then choose the file you were sent.'), pic, el('p', { className: 'key middle' }, address),
      onlyHere() ? el('div', { className: 'line' }, ico('computer'), el('span', { className: 'grow' }, el('b', {}, 'No phone can open this yet'), el('small', {}, 'For now this address works on this computer only.'))) : btn('print', 'Print this', () => printOnly(card)));
    return card;
  };
  return { docCards: code, shareCards: code };
};
