// The lobby: what players see between joining a game and the game starting. Everyone can look
// at the store (it is drawn behind, whole), the host can change its design and size, and each
// player presses Ready. The game starts when every connected player is ready.
import { MAP_DESIGNS, MAP_SIZES, cardsOn } from '../sim/index.js';
import { LINK } from '../net/session.js';

/** (0.5.02) How long a Kick button waits for its second tap. */
export const KICK_ARM_MS = 4000;
import { h, setText, setClass, safeColor } from './dom.js';
import { createSettings, labelSizes } from './settings.js';

/**
 * @param {Object} session
 * @param {Object} o
 * @param {Object} o.renderer  to show the whole store whenever it changes
 * @param {(name: string) => void} [o.playSound]
 */
const where = () => [h('span', { class: 'wide-only' }, 'on the right'), h('span', { class: 'tall-only' }, 'above')];

export function createLobby(session, { renderer, playSound = () => {} }) {
  const host = session.isHost;
  const pick = () => session.send({ c: 'map', design: designIn.value, size: sizeIn.value });
  const designIn = h('select', { id: 'lobby-design', disabled: !host, onchange: pick },
    Object.entries(MAP_DESIGNS).map(([k, d]) => h('option', { value: k }, d.name)));
  const sizeIn = h('select', { id: 'lobby-size', disabled: !host, onchange: pick },
    Object.entries(MAP_SIZES).map(([k, z]) => h('option', { value: k },
      `${z.name} (${z.w}x${z.h}): ${z.players ? `${z.players} player${z.players > 1 ? 's' : ''}` : 'original'}`)));
  const about = h('p', { class: 'lobby-about' });
  // Length, difficulty, starting cash and cards: the host's to change, everyone's to see.
  const settings = createSettings({
    idPrefix: 'lobby', disabled: !host, value: session.state ? { ...session.state, cardsOn: cardsOn(session.state) } : {},
    onChange: (v) => session.send({ c: 'settings', ...v }),
  });
  let setSig = '';
  const fit = h('p', { class: 'lobby-fit' });
  const list = h('ul', { class: 'lobby-players' });
  const status = h('p', { class: 'lobby-status' });
  const readyBtn = h('button', {
    type: 'button', class: 'btn-big btn-ready',
    onclick: () => {
      const me = session.state.players[session.me];
      playSound('click');
      session.send({ c: 'ready', on: !(me && me.ready) });
    },
  });
  // What the yellow marks on the store are (drawDropMarks in renderer.js).
  const legend = h('ul', { class: 'lobby-legend' }, h('li', null,
    h('i', { style: { background: '#facc15' } }), 'Returns Drop: where the junk comes down into The Back. Your supply lines start there.'));

  const el = h('section', { class: 'panel lobby hidden', 'aria-label': 'Before the game starts' },
    h('h3', null, 'BEFORE WE OPEN'),
    // The store is drawn beside the panel, or above it on a phone held upright (style.css).
    h('p', { class: 'lobby-lead' }, host
      ? ['Pick the store. Everyone can see it ', where(), ' as you change it. The game starts when every player is ready.']
      : ['The host picks the store; you can see it ', where(), '. The game starts when every player is ready.']),
    h('div', { class: 'lobby-pick' },
      h('label', { for: 'lobby-design' }, h('span', null, 'Design'), designIn),
      h('label', { for: 'lobby-size' }, h('span', null, 'Size'), sizeIn)),
    about, fit,
    h('h4', null, 'THE GAME'), settings.el,
    h('h4', null, 'THE BACK'), legend,
    h('h4', null, 'PLAYERS'), list,
    readyBtn, status);

  let shown = false, mapSig = '', listSig = '';
  // (0.5.02) The Kick button that has been tapped once, for KICK_ARM_MS: a second tap sends him home.
  let armed = -1, armTimer = 0;
  const arm = (pid) => {
    clearTimeout(armTimer);
    armed = pid;
    if (pid >= 0) armTimer = setTimeout(() => arm(-1), KICK_ARM_MS);
    listSig = ''; // drawn again on the next frame
  };

  /** Once per frame. Returns true while the lobby is showing. */
  function update(s) {
    const on = s.phase === 'lobby';
    if (on !== shown) {
      shown = on;
      setClass(el, 'hidden', !on);
      // The floor is drawn beside the panel in the lobby and full width afterwards.
      el.dispatchEvent(new CustomEvent('lobbychange', { bubbles: true, detail: { on } }));
    }
    if (!on) return false;

    const ss = `${s.waves},${s.startCash},${s.difficulty},${cardsOn(s)}`;
    if (ss !== setSig) { setSig = ss; settings.set({ waves: s.waves, startCash: s.startCash, difficulty: s.difficulty, cardsOn: cardsOn(s) }); }
    const sig = `${s.map.design},${s.map.size},${s.players.filter((p) => p.on).length}`;
    if (sig !== mapSig) {
      const mapChanged = sig.split(',').slice(0, 2).join() !== mapSig.split(',').slice(0, 2).join();
      mapSig = sig;
      designIn.value = s.map.design;
      sizeIn.value = s.map.size;
      labelSizes(sizeIn, s.map.design);
      const z = MAP_SIZES[s.map.size];
      setText(about, MAP_DESIGNS[s.map.design].desc);
      const here = s.players.filter((p) => p.on).length;
      const suits = z.players || 1;
      setText(fit, here > suits
        ? `This size suits ${suits} player${suits > 1 ? 's' : ''} and there are ${here} of you. It will be crowded.`
        : here < suits ? `This size suits ${suits} players; there ${here > 1 ? 'are' : 'is'} ${here} of you. Plenty of room, and a long way to walk.`
          : `This size suits ${suits} player${suits > 1 ? 's' : ''}: right for you.`);
      setClass(fit, 'warn', here > suits);
      if (mapChanged) { renderer.resize(); renderer.fit(); }
    }

    // (0.5.02) A command the host has not answered for LINK.sendingMs: the Ready button says so, so a
    // press on a slow link is never met with nothing (after LINK.confirmLobbyMs the page joins again).
    const sending = !host && typeof session.pendingMs === 'function' && session.pendingMs() > LINK.sendingMs;
    const ls = JSON.stringify([s.host, session.me, armed, sending, s.players.map((p) => [p.name, p.on, p.ready, p.color])]);
    if (ls !== listSig) {
      listSig = ls;
      list.replaceChildren(...s.players.filter((p) => p.on).map((p) => h('li', { class: p.ready ? 'is-ready' : '' },
        h('span', { class: 'chip', style: { background: safeColor(p.color) } }),
        h('span', { class: 'lp-name' }, p.name, p.id === session.me ? h('em', null, ' (you)') : null, p.id === (s.host | 0) ? h('em', null, ' host') : null),
        h('b', { class: 'lp-state' }, p.ready ? 'READY' : 'not ready'),
        // (0.5.02, the owner: a way for the host to kick players. Two taps, as in a game: the list is
        // drawn again whenever somebody joins or leaves, so a single tap could land on the next row.)
        host && p.id !== session.me ? h('button', {
          type: 'button', class: `lp-kick${armed === p.id ? ' armed' : ''}`,
          title: armed === p.id ? `Tap again to send ${p.name} home.` : `Send ${p.name} home. He can join again with the link.`,
          'aria-label': armed === p.id ? `Really kick ${p.name}` : `Kick ${p.name}`,
          onclick: () => {
            playSound('click');
            if (armed !== p.id) { arm(p.id); return; }
            arm(-1);
            session.kick(p.id);
          },
        }, armed === p.id ? 'Sure? Kick' : 'Kick') : null)));
      const me = s.players[session.me];
      const waiting = s.players.filter((p) => p.on && !p.ready).map((p) => p.name);
      setText(readyBtn, sending ? 'SENDING...' : me && me.ready ? 'NOT READY AFTER ALL' : 'READY');
      setClass(readyBtn, 'is-ready', !!(me && me.ready));
      setText(status, waiting.length ? `Waiting for: ${waiting.join(', ')}` : 'Everyone is ready. Starting...');
    }
    return true;
  }

  /** (0.5.02) The game screen is going: no timer of this panel's may outlive it. */
  function destroy() { clearTimeout(armTimer); }

  return { el, update, destroy };
}
