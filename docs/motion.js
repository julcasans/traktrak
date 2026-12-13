// Motion between states, on the View Transitions API. Where the browser lacks it,
// or the reader asks for less motion, the page just changes.

// A spring that overshoots a little and settles.
const SPRING = 'linear(0, 0.006, 0.025 2.8%, 0.101 6.1%, 0.539 18.9%, 0.721 25.3%, 0.849 31.5%, 0.937 38.1%, '
  + '0.968 41.8%, 0.991 45.7%, 1.006 50.1%, 1.015 55%, 1.017 63.9%, 1.001 85.9%, 1)';
// Only cards on or near the screen move, so a category of hundreds costs the same as one of ten.
const MAX_CARDS = 16;

const animated = () => typeof document.startViewTransition === 'function'
  && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches;

const nearScreen = () => [...document.querySelectorAll('.link')].filter((card) => {
  const box = card.getBoundingClientRect();
  return box.bottom > 0 && box.top < innerHeight + 200;
}).slice(0, MAX_CARDS);

const onScreen = (el) => {
  if (!el?.getClientRects().length) return false;
  const box = el.getBoundingClientRect();
  return box.bottom > 0 && box.top < innerHeight;
};

// Resolves once the page has changed; the animation may still be running.
function run(kind, update, cleanUp) {
  const root = document.documentElement;
  root.dataset.motion = kind;
  const transition = document.startViewTransition(update);
  // A newer change skips this animation. That is not an error.
  transition.ready.catch(() => {});
  transition.finished.catch(() => {}).then(() => cleanUp(transition));
  run.latest = transition;
  return transition.updateCallbackDone;
}

const tidy = (transition) => {
  if (run.latest !== transition) return;
  delete document.documentElement.dataset.motion;
  for (const el of document.querySelectorAll('[style*="view-transition-name"]')) el.style.viewTransitionName = '';
};

// A category's colour leaves its place in the list and grows into the heading.
// Without the list (narrow screens), the old heading turns into the new one.
export function morphCategory(name, update) {
  if (!animated()) return Promise.resolve(update());
  const item = [...document.querySelectorAll('#rail-list .rail-item')]
    .find((el) => el.firstElementChild.textContent === name);
  const oldHeading = document.querySelector('#list h2');
  const source = onScreen(item) ? item : (onScreen(oldHeading) ? oldHeading : null);
  if (source) source.style.viewTransitionName = 'banner';
  const root = document.documentElement.style;
  const colorOf = (el) => getComputedStyle(el).getPropertyValue('background-color');
  const from = source === oldHeading && source ? colorOf(source) : '';

  return run('category', () => {
    if (source) source.style.viewTransitionName = '';
    update();
    const heading = document.querySelector('#list h2');
    if (heading) {
      if (source) heading.style.viewTransitionName = 'banner';
      root.setProperty('--flight-to', colorOf(heading));
      root.setProperty('--flight-from', from || colorOf(heading));
    }
    nearScreen().forEach((card, i) => card.animate(
      [{ opacity: 0, translate: '0 2.5rem', scale: 0.97 }, { opacity: 1, translate: '0 0', scale: 1 }],
      { duration: 620, delay: 90 + i * 45, easing: SPRING, fill: 'backwards' },
    ));
  }, tidy);
}

// After a change to the list: a card that went leaves, and the rest close the gap.
export function morphList(update) {
  if (!animated()) return Promise.resolve(update());
  const name = () => {
    for (const card of nearScreen()) card.style.viewTransitionName = `card-${card.dataset.id}`;
  };
  name();
  return run('list', () => {
    update();
    name();
  }, tidy);
}
