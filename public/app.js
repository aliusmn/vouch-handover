import { formatDay, listMornings } from './mornings.js';
import { renderHandover } from './render.js';

const byId = (id) => document.getElementById(id);
const page = {
  hotelName: byId('hotel-name'),
  form: byId('request-form'),
  choice: byId('morning-choice'),
  dateField: byId('date-field'),
  date: byId('morning-date'),
  events: byId('events-input'),
  prose: byId('prose-input'),
  dataMessage: byId('data-message'),
  start: byId('start'),
  loading: byId('loading'),
  loadingMessage: byId('loading-message'),
  elapsed: byId('elapsed'),
  error: byId('error'),
  errorMessage: byId('error-message'),
  retry: byId('retry'),
  handover: byId('handover'),
};

const OTHER_DATE = 'other';

// The hotel, events and free text that the next handover is made from.
let data = null;
// Only the latest request may change the page.
let current = null;

page.form.addEventListener('submit', (event) => {
  event.preventDefault();
  createHandover();
});
page.choice.addEventListener('change', () => {
  if (page.choice.value !== OTHER_DATE) page.date.value = page.choice.value;
  showDateField();
  forgetHandover();
});
page.date.addEventListener('input', forgetHandover);
byId('use-data').addEventListener('click', usePastedData);

loadSample();

async function loadSample() {
  const request = startRequest('Loading the sample data.');
  try {
    const sample = await send('/sample', { signal: request.signal });
    if (request !== current) return;
    finishRequest();
    const { hotel, events, proseText, morningDate } = sample;
    page.events.value = JSON.stringify({ hotel, events }, null, 2);
    page.prose.value = proseText;
    useData({ hotel, events, proseText }, morningDate);
  } catch (error) {
    if (request === current) showError(error, loadSample);
  }
}

function usePastedData() {
  forgetHandover();
  let pasted;
  try {
    pasted = JSON.parse(page.events.value);
  } catch {
    page.dataMessage.textContent = 'The events are not valid JSON.';
    return;
  }
  if (typeof pasted?.hotel !== 'object' || !Array.isArray(pasted.events)) {
    page.dataMessage.textContent = 'The JSON needs a "hotel" and a list of "events".';
    return;
  }
  const { hotel, events } = pasted;
  useData({ hotel, events, proseText: page.prose.value });
  page.dataMessage.textContent = `Now using this data (events: ${events.length}). Choose a morning.`;
}

function useData(newData, morningDate) {
  data = newData;
  page.hotelName.textContent = String(data.hotel?.name ?? '');
  const mornings = listMornings(
    data.events.filter((event) => typeof event?.timestamp === 'string'),
    String(data.hotel?.timezone),
  );
  page.choice.replaceChildren(
    ...mornings.map((morning) => new Option(formatDay(morning), morning)),
    new Option('Another date…', OTHER_DATE),
  );
  page.date.value = morningDate ?? mornings[0] ?? '';
  selectMorning(page.date.value);
  page.start.hidden = false;
}

function selectMorning(date) {
  const isOffered = [...page.choice.options].some(({ value }) => value === date);
  page.choice.value = isOffered ? date : OTHER_DATE;
  showDateField();
}

function showDateField() {
  page.dateField.hidden = page.choice.value !== OTHER_DATE;
}

async function createHandover() {
  if (data === null) return;
  const body = JSON.stringify({ ...data, morningDate: page.date.value });
  const request = startRequest(
    `Creating the handover for ${formatDay(page.date.value)}. This can take about a minute.`,
  );
  try {
    const handover = await send('/handover', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: request.signal,
    });
    if (request !== current) return;
    finishRequest();
    page.handover.replaceChildren(...renderHandover(handover));
    page.handover.hidden = false;
    page.start.hidden = true;
    page.handover.focus();
  } catch (error) {
    if (request === current) showError(error, createHandover);
  }
}

class RequestError extends Error {
  constructor(message, retryAfterSeconds = 0) {
    super(message);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function send(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new RequestError('The server could not be reached. Check the connection.');
  }
  const answer = await response.json().catch(() => null);
  if (response.ok && answer !== null) return answer;
  throw new RequestError(
    answer?.error?.message ?? `The server gave an unexpected answer (status ${response.status}).`,
    Number(response.headers.get('retry-after') ?? 0),
  );
}

// ---- What the page shows. There is always exactly one of: start, loading, error, handover.

function startRequest(message) {
  forgetHandover();
  const request = new AbortController();
  const started = Date.now();
  const showElapsed = () => {
    page.elapsed.textContent = `${Math.floor((Date.now() - started) / 1000)} seconds so far`;
  };
  // Kept apart from the seconds, so that screen readers announce it only once.
  page.loadingMessage.textContent = message;
  showElapsed();
  page.loading.hidden = false;
  page.start.hidden = true;
  request.timer = setInterval(showElapsed, 1000);
  current = request;
  return request;
}

function finishRequest() {
  clearInterval(current?.timer);
  current = null;
  page.loading.hidden = true;
}

// An old handover must never look like the answer to a new question.
function forgetHandover() {
  current?.abort();
  finishRequest();
  clearInterval(page.retry.timer);
  page.error.hidden = true;
  page.handover.hidden = true;
  page.handover.replaceChildren();
  page.start.hidden = data === null;
}

function showError(error, tryAgain) {
  finishRequest();
  page.errorMessage.textContent =
    error instanceof RequestError ? error.message : 'The handover could not be shown.';
  page.error.hidden = false;
  page.start.hidden = true;
  page.retry.onclick = tryAgain;
  waitBeforeRetry(error.retryAfterSeconds ?? 0);
}

function waitBeforeRetry(seconds) {
  const availableAt = Date.now() + seconds * 1000;
  const update = () => {
    const left = Math.ceil((availableAt - Date.now()) / 1000);
    page.retry.disabled = left > 0;
    page.retry.textContent = left > 0 ? `Try again in ${left} s` : 'Try again';
    if (left <= 0) clearInterval(page.retry.timer);
  };
  page.retry.timer = setInterval(update, 1000);
  update();
}
