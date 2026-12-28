import { splitHeadline } from './headline.js';
import { formatDay } from './mornings.js';

// Log text may contain anything, so every text is added with textContent and never as HTML.

const GROUPS = [
  { priority: 'act', title: 'Act now', hint: 'Needs someone this morning' },
  { priority: 'pending', title: 'Pending', hint: 'Still open, after the urgent items' },
  { priority: 'fyi', title: 'For information', hint: 'Good to know' },
];
const STATES = {
  new_tonight: 'New tonight',
  still_open: 'Still open',
  newly_resolved: 'Resolved tonight',
  resolved_earlier: 'Resolved earlier',
};
const FLAGS = {
  reopened: 'Reopened',
  contradiction: 'Contradiction',
  incomplete: 'Incomplete',
  ambiguous_date: 'Unclear date',
  date_unknown: 'No date',
  outcome_unknown: 'Outcome unknown',
  not_confirmed: 'Not confirmed',
  possibly_related: 'Possibly related',
  suspicious_content: 'Suspicious text',
  needs_review: 'Needs review',
};

/** Builds the whole handover as elements. */
export function renderHandover(handover) {
  const earlier = handover.items.filter(({ state }) => state === 'resolved_earlier');
  const current = handover.items.filter(({ state }) => state !== 'resolved_earlier');
  const groups = GROUPS.map((group) => ({
    ...group,
    items: current.filter(({ priority }) => priority === group.priority),
  }));

  return [
    element('h2', {}, formatDay(handover.morningDate)),
    ...renderWarnings(handover.warnings),
    ...(handover.items.length > 0
      ? [renderOverview(groups), ...groups.map((group) => renderGroup(group, handover.sources))]
      : []),
    ...renderCollapsed(
      'Resolved earlier',
      earlier.map((item) => renderItem(item, handover.sources)),
    ),
    ...renderCollapsed(
      'Other text in the log',
      handover.otherText.map(({ text }) => element('blockquote', {}, text)),
    ),
  ];
}

function renderWarnings(warnings) {
  if (warnings.length === 0) return [];
  return [
    element(
      'section',
      { className: 'card warning' },
      element('h3', {}, 'Check the log feed'),
      element('ul', {}, ...warnings.map((warning) => element('li', {}, warning))),
    ),
  ];
}

// The numbers at the top answer "how bad is it?" and lead to each group.
function renderOverview(groups) {
  const navigation = element(
    'nav',
    { className: 'overview' },
    ...groups.map(({ priority, title, items }) =>
      element(
        'a',
        { href: `#group-${priority}`, className: priority },
        element('strong', {}, String(items.length)),
        element('span', {}, title),
      ),
    ),
  );
  navigation.setAttribute('aria-label', 'Overview');
  return navigation;
}

function renderGroup({ priority, title, hint, items }, sources) {
  return element(
    'section',
    { className: `group ${priority}`, id: `group-${priority}` },
    element('h3', {}, title, element('span', { className: 'muted' }, hint)),
    ...(items.length > 0
      ? items.map((item) => renderItem(item, sources))
      : [element('p', { className: 'muted' }, 'No items in this group.')]),
  );
}

function renderItem({ text, action, state, flags, refs, lastUpdated }, sources) {
  const { headline, rest } = splitHeadline(text);
  const updated = lastUpdated === null ? 'Date unknown' : `Last update ${formatDay(lastUpdated)}`;
  return element(
    'article',
    { className: 'card' },
    element(
      'div',
      { className: 'item-meta' },
      element('span', { className: `label ${state}` }, STATES[state] ?? state),
      element('span', { className: 'muted' }, updated),
    ),
    element('h4', {}, headline),
    ...(rest === '' ? [] : [element('p', {}, rest)]),
    ...(action === undefined
      ? []
      : [element('p', { className: 'action' }, element('strong', {}, 'To do'), action)]),
    ...(flags.length > 0
      ? [element('ul', { className: 'flags' }, ...flags.map(renderFlag))]
      : []),
    element(
      'details',
      {},
      element('summary', {}, refs.length === 1 ? 'Show log entry' : `Show ${refs.length} log entries`),
      ...refs.map((ref) => renderSource(ref, sources[ref])),
    ),
  );
}

function renderFlag({ code, message }) {
  return element(
    'li',
    {},
    element('span', { className: 'label flag' }, FLAGS[code] ?? code),
    element('span', {}, message),
  );
}

function renderSource(ref, source) {
  const details = [
    source.room === null ? null : `Room ${source.room}`,
    source.guest,
    source.status === null ? null : `logged as ${source.status}`,
    ref,
  ].filter((detail) => detail !== null);

  return element(
    'figure',
    {},
    element(
      'figcaption',
      {},
      element('strong', {}, source.loggedAt ?? 'Undated'),
      element('span', { className: 'muted' }, details.join(' · ')),
    ),
    element('blockquote', {}, source.text),
  );
}

function renderCollapsed(title, children) {
  if (children.length === 0) return [];
  return [
    element(
      'details',
      { className: 'collapsed' },
      element('summary', {}, `${title} (${children.length})`),
      ...children,
    ),
  ];
}

// Strings become text nodes, which the browser never reads as HTML.
function element(name, properties, ...children) {
  const node = Object.assign(document.createElement(name), properties);
  node.append(...children);
  return node;
}
